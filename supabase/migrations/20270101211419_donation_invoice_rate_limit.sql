create table if not exists public.flamexbot_donation_invoice_limits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0 check (request_count between 0 and 6)
);
alter table public.flamexbot_donation_invoice_limits enable row level security;
revoke all on public.flamexbot_donation_invoice_limits from public, anon, authenticated;
grant all on public.flamexbot_donation_invoice_limits to service_role;
create or replace function public.consume_flamexbot_donation_invoice_limit(p_user_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_count integer;
begin
  if p_user_id is null then raise exception 'User ID is required'; end if;
  insert into public.flamexbot_donation_invoice_limits(user_id,window_started_at,request_count)
  values (p_user_id,now(),1)
  on conflict(user_id) do update set
    window_started_at = case
      when public.flamexbot_donation_invoice_limits.window_started_at <= now() - interval '10 minutes' then now()
      else public.flamexbot_donation_invoice_limits.window_started_at end,
    request_count = case
      when public.flamexbot_donation_invoice_limits.window_started_at <= now() - interval '10 minutes' then 1
      else least(public.flamexbot_donation_invoice_limits.request_count + 1,6) end
  returning request_count into v_count;
  return v_count <= 5;
end;
$$;
revoke all on function public.consume_flamexbot_donation_invoice_limit(uuid) from public, anon, authenticated;
grant execute on function public.consume_flamexbot_donation_invoice_limit(uuid) to service_role;
