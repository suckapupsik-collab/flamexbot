create or replace function public.flamexbot_group_stats(p_group_id uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'observed_members', (select count(*) from public.flamexbot_group_members where group_id=p_group_id),
    'total_messages', (select coalesce(sum(message_count),0) from public.flamexbot_group_members where group_id=p_group_id),
    'active_members_7d', (select count(*) from public.flamexbot_group_members where group_id=p_group_id and last_seen_at >= now()-interval '7 days'),
    'new_members_7d', (select count(*) from public.flamexbot_group_members where group_id=p_group_id and first_seen_at >= now()-interval '7 days'),
    'events_7d', (select count(*) from public.flamexbot_group_events where group_id=p_group_id and created_at >= now()-interval '7 days'),
    'warnings_7d', (select count(*) from public.flamexbot_group_warnings where group_id=p_group_id and created_at >= now()-interval '7 days'),
    'bans_7d', (select count(*) from public.flamexbot_group_restrictions where group_id=p_group_id and restriction_type='ban' and created_at >= now()-interval '7 days'),
    'mutes_7d', (select count(*) from public.flamexbot_group_restrictions where group_id=p_group_id and restriction_type='mute' and created_at >= now()-interval '7 days'),
    'active_restrictions', (select count(*) from public.flamexbot_group_restrictions where group_id=p_group_id and revoked_at is null and (ends_at is null or ends_at>now())),
    'event_breakdown_7d', coalesce((
      select jsonb_object_agg(event_type,total)
      from (select event_type,count(*) as total from public.flamexbot_group_events
        where group_id=p_group_id and created_at>=now()-interval '7 days'
        group by event_type) e
    ),'{}'::jsonb)
  );
$$;
revoke all on function public.flamexbot_group_stats(uuid) from public, anon, authenticated;
grant execute on function public.flamexbot_group_stats(uuid) to service_role;
