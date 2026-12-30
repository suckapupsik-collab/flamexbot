create table if not exists public.flamexbot_telegram_update_metrics (
  telegram_update_id bigint primary key,
  update_type text not null,
  command text,
  duration_ms integer not null check (duration_ms >= 0),
  outcome text not null check (outcome in ('success','error','timeout')),
  created_at timestamptz not null default now()
);

create index if not exists flamexbot_telegram_update_metrics_created_idx
  on public.flamexbot_telegram_update_metrics (created_at desc);

create index if not exists flamexbot_telegram_update_metrics_command_idx
  on public.flamexbot_telegram_update_metrics (command, created_at desc)
  where command is not null;

alter table public.flamexbot_telegram_update_metrics enable row level security;
revoke all on public.flamexbot_telegram_update_metrics from public, anon, authenticated;
grant all on public.flamexbot_telegram_update_metrics to service_role;

create or replace view public.flamexbot_telegram_command_metrics_24h
with (security_invoker = true)
as
select
  coalesce(command, '(update)') as command,
  count(*)::bigint as total_updates,
  round(avg(duration_ms))::integer as average_ms,
  round((percentile_cont(0.50) within group (order by duration_ms))::numeric)::integer as p50_ms,
  round((percentile_cont(0.95) within group (order by duration_ms))::numeric)::integer as p95_ms,
  count(*) filter (where outcome <> 'success')::bigint as errors,
  count(*) filter (where outcome = 'timeout')::bigint as timeouts
from public.flamexbot_telegram_update_metrics
where created_at >= now() - interval '24 hours'
group by coalesce(command, '(update)');

revoke all on public.flamexbot_telegram_command_metrics_24h from public, anon, authenticated;
grant select on public.flamexbot_telegram_command_metrics_24h to service_role;
