-- Wheel prize selection must use cryptographic randomness and free-spin requests must be replay-safe.
create table if not exists public.flamexbot_wheel_spin_requests (
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key(user_id,request_id)
);
alter table public.flamexbot_wheel_spin_requests enable row level security;
revoke all on table public.flamexbot_wheel_spin_requests from public,anon,authenticated;
grant select,insert,update,delete on table public.flamexbot_wheel_spin_requests to service_role;

create or replace function public.draw_flamexbot_wheel_prize(p_user_id uuid,p_random_value numeric default null)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare
  v_now timestamptz:=statement_timestamp();v_plan text;v_expires_at timestamptz;v_boost numeric:=1;
  v_total numeric;v_roll numeric;v_random_bytes bytea;v_random_value numeric;
  v_type text;v_code text;v_label text;v_days integer;v_amount bigint;v_current_expires timestamptz;v_prize record;
begin
  if p_random_value is not null then raise exception 'Caller-supplied random values are not supported';end if;
  if not exists(select 1 from public.profiles p where p.id=p_user_id and p.is_banned=false) then
    raise exception 'Wheel account is unavailable';
  end if;
  select s.plan,s.expires_at into v_plan,v_expires_at from public.user_subscriptions s where s.user_id=p_user_id;
  if v_plan='premium' and (v_expires_at is null or v_expires_at>v_now) then v_boost:=1.10;end if;
  select sum(c.weight*case when c.prize_type like 'premium_%' then v_boost else 1 end)
  into v_total from public.flamexbot_wheel_prize_config c where c.is_active and c.weight>0;
  if coalesce(v_total,0)<=0 then raise exception 'Wheel has no active prizes';end if;

  -- Uniform [0,1) value from four pgcrypto bytes, without modulo bias.
  v_random_bytes:=extensions.gen_random_bytes(4);
  v_random_value:=(
      get_byte(v_random_bytes,0)::numeric*16777216
    + get_byte(v_random_bytes,1)::numeric*65536
    + get_byte(v_random_bytes,2)::numeric*256
    + get_byte(v_random_bytes,3)::numeric
  )/4294967296::numeric;
  v_roll:=v_random_value*v_total;

  for v_prize in
    select c.prize_code,c.prize_type,c.prize_label,
      c.weight*case when c.prize_type like 'premium_%' then v_boost else 1 end as effective_weight
    from public.flamexbot_wheel_prize_config c where c.is_active and c.weight>0 order by c.prize_code
  loop
    if v_roll<v_prize.effective_weight then
      v_code:=v_prize.prize_code;v_type:=v_prize.prize_type;v_label:=v_prize.prize_label;exit;
    end if;
    v_roll:=v_roll-v_prize.effective_weight;
  end loop;
  if v_code is null then raise exception 'Could not select wheel prize';end if;

  if v_type='free_spin' then
    update public.profiles set wheel_free_spins=wheel_free_spins+1,updated_at=v_now where id=p_user_id;
  elsif v_type='addon' then
    update public.profiles
    set command_protection_expires_at=greatest(coalesce(command_protection_expires_at,v_now),v_now)+interval '5 days',updated_at=v_now
    where id=p_user_id;
    insert into public.flamexbot_addon_entitlements(user_id,addon_code,expires_at,source)
    values(p_user_id,'command_protection',v_now+interval '5 days','wheel');
  elsif v_type like 'coins_%' then
    v_amount:=case v_type when 'coins_10' then 10 when 'coins_50' then 50 when 'coins_100' then 100 when 'coins_250' then 250 else null end;
    if v_amount is null then raise exception 'Unsupported wheel coin prize: %',v_type;end if;
    perform public.credit_flamexbot_wallet_service(p_user_id,v_amount,'Награда колеса фортуны','wheel',
      gen_random_uuid()::text,jsonb_build_object('prize_type',v_type,'prize_code',v_code));
  else
    v_days:=case v_type when 'premium_7d' then 7 when 'premium_30d' then 30 when 'premium_90d' then 90 else null end;
    if v_days is null then raise exception 'Unsupported wheel premium prize: %',v_type;end if;
    select s.expires_at into v_current_expires from public.user_subscriptions s where s.user_id=p_user_id for update;
    if found and v_current_expires is null then
      update public.profiles set wheel_free_spins=wheel_free_spins+1,updated_at=v_now where id=p_user_id;
      v_type:='free_spin';v_code:='wheel_spin_1';v_label:='Бесплатная прокрутка (бессрочный Premium уже активен)';
    else
      insert into public.user_subscriptions(user_id,plan,starts_at,expires_at,granted_by,updated_at)
      values(p_user_id,'premium',v_now,v_now+make_interval(days=>v_days),null,v_now)
      on conflict(user_id) do update set plan='premium',
        starts_at=case when public.user_subscriptions.expires_at>v_now then public.user_subscriptions.starts_at else v_now end,
        expires_at=greatest(coalesce(public.user_subscriptions.expires_at,v_now),v_now)+make_interval(days=>v_days),
        granted_by=null,updated_at=v_now;
    end if;
  end if;
  return jsonb_build_object('applied',true,'prize_type',v_type,'prize_code',v_code,'prize_label',v_label);
end;
$function$;
revoke all on function public.draw_flamexbot_wheel_prize(uuid,numeric) from public,anon,authenticated;
grant execute on function public.draw_flamexbot_wheel_prize(uuid,numeric) to service_role;

drop function if exists public.redeem_flamexbot_free_wheel_spin(uuid);
create or replace function public.redeem_flamexbot_free_wheel_spin(p_user_id uuid,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_prize jsonb;v_notification_id uuid;v_result jsonb;v_profile_id uuid;
begin
  if p_request_id is null then raise exception 'Wheel request id is required';end if;
  if auth.uid() is not null and auth.uid()<>p_user_id then raise exception 'Cannot redeem another user''s wheel spin';end if;

  -- Lock the profile before replay lookup and balance debit to serialize concurrent requests.
  select p.id into v_profile_id from public.profiles p where p.id=p_user_id and p.is_banned=false for update;
  if not found then raise exception 'Wheel account is unavailable';end if;

  select r.result into v_result from public.flamexbot_wheel_spin_requests r
  where r.user_id=p_user_id and r.request_id=p_request_id;
  if found then return v_result||jsonb_build_object('applied',false,'idempotent_replay',true);end if;

  update public.profiles set wheel_free_spins=wheel_free_spins-1,updated_at=statement_timestamp()
  where id=p_user_id and wheel_free_spins>0 and is_banned=false;
  if not found then raise exception 'No free spins available';end if;

  v_prize:=public.draw_flamexbot_wheel_prize(p_user_id,null);
  insert into public.notifications(user_id,type,title,body,data)
  values(p_user_id,'wheel_prize','Награда колеса фортуны',
    'Выпала награда: '||coalesce(v_prize->>'prize_label','Награда начислена')||'.',
    jsonb_build_object('prize_type',v_prize->>'prize_type','prize_code',v_prize->>'prize_code'))
  returning id into v_notification_id;

  v_result:=v_prize||jsonb_build_object('applied',true,'notification_id',v_notification_id,'idempotent_replay',false);
  insert into public.flamexbot_wheel_spin_requests(user_id,request_id,result)values(p_user_id,p_request_id,v_result);
  return v_result;
end;
$function$;
revoke all on function public.redeem_flamexbot_free_wheel_spin(uuid,uuid) from public,anon;
grant execute on function public.redeem_flamexbot_free_wheel_spin(uuid,uuid) to authenticated,service_role;
