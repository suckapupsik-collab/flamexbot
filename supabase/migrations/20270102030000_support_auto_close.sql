create index if not exists flamexbot_support_resolved_idle_idx
  on public.flamexbot_support_tickets(updated_at)
  where status = 'resolved';

create or replace function public.auto_close_flamexbot_resolved_tickets(p_idle interval default interval '7 days')
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_closed_count integer := 0;
begin
  if p_idle < interval '1 day' or p_idle > interval '30 days' then
    raise exception 'p_idle must be between 1 and 30 days';
  end if;

  with closed_tickets as (
    update public.flamexbot_support_tickets
       set status = 'closed',
           closed_at = now(),
           updated_at = now()
     where status = 'resolved'
       and updated_at <= now() - p_idle
     returning id, ticket_number
  )
  insert into public.flamexbot_support_audit(ticket_id, actor_profile_id, action, details)
  select id, null, 'auto_closed',
         jsonb_build_object(
           'reason', 'resolved_inactive',
           'idle_days', extract(epoch from p_idle) / 86400
         )
    from closed_tickets;

  get diagnostics v_closed_count = row_count;
  return v_closed_count;
end;
$$;

revoke all on function public.auto_close_flamexbot_resolved_tickets(interval) from public, anon, authenticated;

do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job where jobname = 'flamexbot-support-auto-close'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'flamexbot-support-auto-close',
    '17 3 * * *',
    'select public.auto_close_flamexbot_resolved_tickets(interval ''7 days'');'
  );
end;
$$;
