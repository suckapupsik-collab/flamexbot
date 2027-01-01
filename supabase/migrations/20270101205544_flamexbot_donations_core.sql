-- FLAMEXBOT voluntary Telegram Stars donations and supporter titles.
create table if not exists public.flamexbot_donations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  telegram_user_id text not null,
  invoice_payload text not null unique,
  stars_amount integer not null check (stars_amount between 1 and 10000),
  currency text not null default 'XTR' check (currency = 'XTR'),
  status text not null default 'pending' check (status in ('pending','paid','refunded')),
  telegram_payment_charge_id text unique,
  provider_payment_charge_id text,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  refunded_at timestamptz,
  constraint flamexbot_donations_charge_status_check
    check ((status = 'pending' and telegram_payment_charge_id is null and paid_at is null)
      or (status in ('paid','refunded') and telegram_payment_charge_id is not null and paid_at is not null))
);
create index if not exists flamexbot_donations_user_paid_idx
  on public.flamexbot_donations(user_id, paid_at desc) where status = 'paid';
create index if not exists flamexbot_donations_pending_idx
  on public.flamexbot_donations(created_at) where status = 'pending';

create table if not exists public.flamexbot_donation_titles (
  id text primary key, title text not null,
  threshold_stars integer not null unique check (threshold_stars > 0),
  sort_order integer not null unique
);
insert into public.flamexbot_donation_titles(id,title,threshold_stars,sort_order) values
 ('supporter_10','Друг FLAMEXBOT',10,10),
 ('supporter_100','Покровитель FLAMEXBOT',100,20),
 ('supporter_500','Меценат FLAMEXBOT',500,30),
 ('supporter_1000','Почётный меценат',1000,40),
 ('supporter_1500','Легенда FLAMEXBOT',1500,50)
on conflict (id) do update set title=excluded.title,threshold_stars=excluded.threshold_stars,sort_order=excluded.sort_order;

create table if not exists public.flamexbot_user_donation_titles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  title_id text not null references public.flamexbot_donation_titles(id),
  unlocked_at timestamptz not null default now(),
  total_stars_at_unlock integer not null check (total_stars_at_unlock > 0),
  primary key(user_id,title_id)
);
create table if not exists public.flamexbot_donation_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  allow_public_name boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.flamexbot_donations enable row level security;
alter table public.flamexbot_user_donation_titles enable row level security;
alter table public.flamexbot_donation_preferences enable row level security;
alter table public.flamexbot_donation_titles enable row level security;

drop policy if exists "Users view own donations" on public.flamexbot_donations;
create policy "Users view own donations" on public.flamexbot_donations
  for select to authenticated using (user_id = (select auth.uid()) and is_flamexbot_user_active());
drop policy if exists "Users view own donation titles" on public.flamexbot_user_donation_titles;
create policy "Users view own donation titles" on public.flamexbot_user_donation_titles
  for select to authenticated using (user_id = (select auth.uid()) and is_flamexbot_user_active());
drop policy if exists "Users manage own donation privacy" on public.flamexbot_donation_preferences;
create policy "Users read own donation privacy" on public.flamexbot_donation_preferences
  for select to authenticated using (user_id = (select auth.uid()) and is_flamexbot_user_active());
create policy "Users insert own donation privacy" on public.flamexbot_donation_preferences
  for insert to authenticated with check (user_id = (select auth.uid()) and is_flamexbot_user_active());
create policy "Users update own donation privacy" on public.flamexbot_donation_preferences
  for update to authenticated using (user_id = (select auth.uid()) and is_flamexbot_user_active())
  with check (user_id = (select auth.uid()) and is_flamexbot_user_active());
create policy "Donation title catalog is readable" on public.flamexbot_donation_titles
  for select to authenticated using (true);

revoke all on public.flamexbot_donations from anon, authenticated;
revoke all on public.flamexbot_user_donation_titles from anon, authenticated;
revoke all on public.flamexbot_donation_titles from anon, authenticated;
grant select on public.flamexbot_donations, public.flamexbot_user_donation_titles, public.flamexbot_donation_titles to authenticated;
revoke all on public.flamexbot_donation_preferences from anon, authenticated;
grant select, insert, update on public.flamexbot_donation_preferences to authenticated;

create or replace function public.apply_flamexbot_donation(
  p_invoice_payload text, p_telegram_user_id text, p_telegram_payment_charge_id text,
  p_provider_payment_charge_id text, p_currency text, p_total_amount integer
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_order public.flamexbot_donations%rowtype;
  v_total integer;
  v_new_titles text[];
  v_current_title text;
begin
  if coalesce(p_invoice_payload,'') = '' or coalesce(p_telegram_user_id,'') = ''
     or coalesce(p_telegram_payment_charge_id,'') = '' or p_currency <> 'XTR'
     or p_total_amount is null or p_total_amount < 1 or p_total_amount > 10000 then
    raise exception 'Donation payment payload is invalid';
  end if;
  select * into v_order from public.flamexbot_donations
    where invoice_payload = p_invoice_payload for update;
  if not found then raise exception 'Donation invoice was not found'; end if;
  if v_order.telegram_user_id <> p_telegram_user_id
     or v_order.currency <> p_currency or v_order.stars_amount <> p_total_amount then
    raise exception 'Donation payment does not match invoice';
  end if;
  if v_order.status = 'paid' then
    if v_order.telegram_payment_charge_id = p_telegram_payment_charge_id then
      select coalesce(sum(stars_amount),0)::integer into v_total
        from public.flamexbot_donations where user_id=v_order.user_id and status='paid';
      select array_agg(title_id order by threshold_stars) into v_new_titles
        from public.flamexbot_user_donation_titles udt
        join public.flamexbot_donation_titles dt on dt.id=udt.title_id
        where udt.user_id=v_order.user_id;
      select dt.title into v_current_title from public.flamexbot_donation_titles dt
        where dt.threshold_stars <= v_total order by dt.threshold_stars desc limit 1;
      return jsonb_build_object('applied',false,'total_stars',v_total,
        'unlocked_titles',coalesce(v_new_titles,'{}'::text[]),'current_title',v_current_title);
    end if;
    raise exception 'Donation order already paid with another charge';
  end if;
  if v_order.status <> 'pending' then raise exception 'Donation invoice is not payable'; end if;
  if exists(select 1 from public.flamexbot_donations where telegram_payment_charge_id=p_telegram_payment_charge_id) then
    raise exception 'Telegram payment charge was already used';
  end if;
  if exists(select 1 from public.profiles where id=v_order.user_id
      and (telegram_id <> p_telegram_user_id or is_banned)) then
    raise exception 'Donation account is unavailable';
  end if;
  update public.flamexbot_donations set status='paid',
    telegram_payment_charge_id=p_telegram_payment_charge_id,
    provider_payment_charge_id=nullif(p_provider_payment_charge_id,''),
    paid_at=now() where id=v_order.id;
  select coalesce(sum(stars_amount),0)::integer into v_total
    from public.flamexbot_donations where user_id=v_order.user_id and status='paid';
  with inserted as (
    insert into public.flamexbot_user_donation_titles(user_id,title_id,total_stars_at_unlock)
    select v_order.user_id, dt.id, v_total from public.flamexbot_donation_titles dt
    where dt.threshold_stars <= v_total on conflict(user_id,title_id) do nothing returning title_id
  )
  select coalesce(array_agg(title_id),'{}'::text[]) into v_new_titles from inserted;
  select dt.title into v_current_title from public.flamexbot_donation_titles dt
    where dt.threshold_stars <= v_total order by dt.threshold_stars desc limit 1;
  insert into public.notifications(user_id,type,title,body,data)
  values (v_order.user_id,'donation_received','Спасибо за поддержку FLAMEXBOT!',
    'Твоё пожертвование на ' || v_order.stars_amount || ' ⭐ успешно зачислено. Всего поддержано: ' || v_total || ' ⭐.',
    jsonb_build_object('donation_id',v_order.id,'stars_amount',v_order.stars_amount,
      'total_stars',v_total,'unlocked_titles',to_jsonb(v_new_titles),'current_title',v_current_title));
  return jsonb_build_object('applied',true,'donation_id',v_order.id,'stars_amount',v_order.stars_amount,
    'total_stars',v_total,'unlocked_titles',v_new_titles,'current_title',v_current_title);
end;
$$;
revoke all on function public.apply_flamexbot_donation(text,text,text,text,text,integer) from public, anon, authenticated;
grant execute on function public.apply_flamexbot_donation(text,text,text,text,text,integer) to service_role;

create or replace function public.get_flamexbot_donation_summary()
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_total integer;
  v_titles jsonb;
  v_current text;
begin
  if v_user_id is null or not public.is_flamexbot_user_active() then
    raise exception 'Authentication required';
  end if;
  select coalesce(sum(stars_amount),0)::integer into v_total
    from public.flamexbot_donations where user_id=v_user_id and status='paid';
  select coalesce(jsonb_agg(jsonb_build_object('id',dt.id,'title',dt.title,
    'threshold_stars',dt.threshold_stars,'unlocked',udt.title_id is not null,'unlocked_at',udt.unlocked_at)
    order by dt.threshold_stars),'[]'::jsonb) into v_titles
    from public.flamexbot_donation_titles dt
    left join public.flamexbot_user_donation_titles udt
      on udt.title_id=dt.id and udt.user_id=v_user_id;
  select title into v_current from public.flamexbot_donation_titles
    where threshold_stars<=v_total order by threshold_stars desc limit 1;
  return jsonb_build_object('total_stars',v_total,'current_title',v_current,'titles',v_titles);
end;
$$;
revoke all on function public.get_flamexbot_donation_summary() from public, anon;
grant execute on function public.get_flamexbot_donation_summary() to authenticated;
