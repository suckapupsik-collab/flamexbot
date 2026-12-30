-- Per-user server-side rate limit for MTProto username checks.
create table if not exists public.flamexbot_username_check_buckets (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  window_started_at timestamptz not null default statement_timestamp(),
  request_count integer not null default 0 check (request_count >= 0)
);

alter table public.flamexbot_username_check_buckets enable row level security;
revoke all on public.flamexbot_username_check_buckets from public, anon, authenticated;
grant select, insert, update, delete on public.flamexbot_username_check_buckets to service_role;

create or replace function public.claim_flamexbot_username_check_slot(
  p_user_id uuid,
  p_limit integer default 10
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
  v_now timestamptz := statement_timestamp();
  v_limit integer := greatest(1, least(coalesce(p_limit, 10), 10));
begin
  perform pg_advisory_xact_lock(hashtext(p_user_id::text));

  insert into public.flamexbot_username_check_buckets(user_id, window_started_at, request_count)
  values (p_user_id, v_now, 1)
  on conflict (user_id) do update
    set window_started_at = case
          when public.flamexbot_username_check_buckets.window_started_at <= v_now - interval '1 minute'
            then v_now
          else public.flamexbot_username_check_buckets.window_started_at
        end,
        request_count = case
          when public.flamexbot_username_check_buckets.window_started_at <= v_now - interval '1 minute'
            then 1
          else public.flamexbot_username_check_buckets.request_count + 1
        end
  returning request_count into v_count;

  return v_count <= v_limit;
end;
$$;

revoke all on function public.claim_flamexbot_username_check_slot(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_flamexbot_username_check_slot(uuid, integer) to service_role;
