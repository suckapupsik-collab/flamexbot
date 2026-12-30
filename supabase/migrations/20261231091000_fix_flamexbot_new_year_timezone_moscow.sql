-- Align the New Year 2027 event to Moscow civil time.
-- Half-open interval keeps 2027-01-03 23:59:59 MSK included and ends at 2027-01-04 00:00:00 MSK.

create or replace function public.flamexbot_new_year_event_status()
returns jsonb
language sql
stable
set search_path = public
as $$
  with event_window as (
    select
      timestamp '2026-12-31 00:00:00' at time zone 'Europe/Moscow' as starts_at,
      timestamp '2027-01-04 00:00:00' at time zone 'Europe/Moscow' as ends_at,
      statement_timestamp() as server_now
  )
  select jsonb_build_object(
    'id', 'new-year-2027',
    'title', 'New Year 2027',
    'timezone', 'Europe/Moscow',
    'starts_at', starts_at,
    'ends_at', ends_at,
    'server_now', server_now,
    'active', server_now >= starts_at and server_now < ends_at
  )
  from event_window;
$$;

revoke all on function public.flamexbot_new_year_event_status() from public;
grant execute on function public.flamexbot_new_year_event_status() to anon, authenticated, service_role;
