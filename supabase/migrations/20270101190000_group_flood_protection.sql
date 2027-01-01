create table if not exists public.flamexbot_group_flood_windows (
  group_id uuid not null references public.flamexbot_managed_groups(id) on delete cascade,
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{5,20}$'),
  window_started_at timestamptz not null default now(),
  message_count integer not null default 1 check (message_count >= 0),
  last_message_hash text,
  repeated_count integer not null default 0 check (repeated_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (group_id,telegram_user_id)
);
create index if not exists flamexbot_group_flood_updated_idx on public.flamexbot_group_flood_windows(updated_at);
alter table public.flamexbot_group_flood_windows enable row level security;
revoke all on public.flamexbot_group_flood_windows from anon, authenticated;

create or replace function public.record_flamexbot_group_message(
  p_group_id uuid,
  p_telegram_user_id text,
  p_message_hash text,
  p_window_seconds integer default 10
)
returns table(message_count integer,repeated_count integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
begin
  if p_telegram_user_id !~ '^[0-9]{5,20}$' or p_window_seconds < 2 or p_window_seconds > 60 then
    raise exception 'invalid group flood input';
  end if;
  return query
  insert into public.flamexbot_group_flood_windows as current_window
    (group_id,telegram_user_id,window_started_at,message_count,last_message_hash,repeated_count,updated_at)
  values
    (p_group_id,p_telegram_user_id,v_now,1,p_message_hash,0,v_now)
  on conflict (group_id,telegram_user_id) do update set
    window_started_at = case
      when current_window.window_started_at < v_now - make_interval(secs => p_window_seconds) then v_now
      else current_window.window_started_at end,
    message_count = case
      when current_window.window_started_at < v_now - make_interval(secs => p_window_seconds) then 1
      else current_window.message_count + 1 end,
    repeated_count = case
      when current_window.window_started_at < v_now - make_interval(secs => p_window_seconds) then 0
      when current_window.last_message_hash = excluded.last_message_hash then current_window.repeated_count + 1
      else 0 end,
    last_message_hash = excluded.last_message_hash,
    updated_at = v_now
  returning current_window.message_count,current_window.repeated_count;
end;
$$;
revoke all on function public.record_flamexbot_group_message(uuid,text,text,integer) from public, anon, authenticated;
grant execute on function public.record_flamexbot_group_message(uuid,text,text,integer) to service_role;
