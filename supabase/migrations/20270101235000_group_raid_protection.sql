create table if not exists public.flamexbot_group_raid_windows (
  group_id uuid primary key references public.flamexbot_managed_groups(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  join_count integer not null default 0 check (join_count >= 0),
  updated_at timestamptz not null default now()
);
alter table public.flamexbot_group_raid_windows enable row level security;
revoke all on public.flamexbot_group_raid_windows from anon, authenticated;

create or replace function public.record_flamexbot_group_join_batch(
  p_group_id uuid,p_message_id bigint,p_join_count integer,p_window_seconds integer default 20
)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_event_id bigint;
  v_count integer;
  v_now timestamptz := clock_timestamp();
begin
  if p_message_id is null or p_join_count < 1 or p_join_count > 100 or p_window_seconds < 2 or p_window_seconds > 120 then
    raise exception 'invalid raid protection input';
  end if;
  insert into public.flamexbot_group_events(group_id,event_type,telegram_message_id,details,created_at)
  values(p_group_id,'member_join_batch',p_message_id,jsonb_build_object('join_count',p_join_count),v_now)
  on conflict do nothing
  returning id into v_event_id;
  if v_event_id is null then return 0; end if;

  insert into public.flamexbot_group_raid_windows(group_id,window_started_at,join_count,updated_at)
  values(p_group_id,v_now,p_join_count,v_now)
  on conflict(group_id) do update set
    window_started_at=case
      when public.flamexbot_group_raid_windows.window_started_at < v_now - make_interval(secs=>p_window_seconds) then v_now
      else public.flamexbot_group_raid_windows.window_started_at end,
    join_count=case
      when public.flamexbot_group_raid_windows.window_started_at < v_now - make_interval(secs=>p_window_seconds) then p_join_count
      else public.flamexbot_group_raid_windows.join_count+p_join_count end,
    updated_at=v_now
  returning join_count into v_count;

  update public.flamexbot_group_events
  set details=jsonb_build_object('join_count',p_join_count,'window_join_count',v_count)
  where id=v_event_id;
  return v_count;
end;
$$;
revoke all on function public.record_flamexbot_group_join_batch(uuid,bigint,integer,integer) from public,anon,authenticated;
grant execute on function public.record_flamexbot_group_join_batch(uuid,bigint,integer,integer) to service_role;
