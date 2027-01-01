alter table public.flamexbot_group_automation_rules
  add column if not exists name text,
  add column if not exists trigger_type text not null default 'keyword',
  add column if not exists keywords text[] not null default '{}',
  add column if not exists reply_text text not null default '',
  add column if not exists schedule_enabled boolean not null default false,
  add column if not exists active_start time,
  add column if not exists active_end time,
  add column if not exists cooldown_seconds integer not null default 60,
  add column if not exists priority integer not null default 100;
update public.flamexbot_group_automation_rules
set name = coalesce(nullif(name,''), 'Автоматизация'),
    trigger_type = case when trigger_type in ('any','keyword') then trigger_type else 'keyword' end,
    reply_text = coalesce(reply_text, '')
where name is null or name = '' or reply_text is null;
alter table public.flamexbot_group_automation_rules
  alter column name set not null;
create index if not exists flamexbot_group_automation_rules_enabled_idx
  on public.flamexbot_group_automation_rules(group_id, enabled, priority);
create table if not exists public.flamexbot_group_automation_events (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.flamexbot_managed_groups(id) on delete cascade,
  rule_id uuid not null references public.flamexbot_group_automation_rules(id) on delete cascade,
  telegram_chat_id text not null,
  telegram_message_id bigint not null,
  telegram_user_id text not null,
  status text not null default 'processing' check (status in ('processing','sent','failed')),
  error_message text,
  created_at timestamptz not null default now(),
  unique(rule_id, telegram_chat_id, telegram_message_id)
);
create index if not exists flamexbot_group_automation_events_cooldown_idx
  on public.flamexbot_group_automation_events(rule_id, telegram_chat_id, created_at desc);
alter table public.flamexbot_group_automation_rules enable row level security;
alter table public.flamexbot_group_automation_events enable row level security;
revoke all on public.flamexbot_group_automation_rules, public.flamexbot_group_automation_events from anon, authenticated;
grant select, insert, update, delete on public.flamexbot_group_automation_rules, public.flamexbot_group_automation_events to service_role;
