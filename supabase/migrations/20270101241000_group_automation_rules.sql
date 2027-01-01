create table if not exists public.flamexbot_group_automation_rules (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.flamexbot_managed_groups(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  trigger_type text not null default 'keyword' check (trigger_type in ('any','keyword')),
  keywords text[] not null default '{}',
  reply_text text not null check (char_length(reply_text) between 1 and 4000),
  schedule_enabled boolean not null default false,
  active_start time,
  active_end time,
  cooldown_seconds integer not null default 60 check (cooldown_seconds between 0 and 86400),
  priority integer not null default 100 check (priority between 0 and 1000),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (trigger_type <> 'keyword' or cardinality(keywords) > 0),
  check (not schedule_enabled or (active_start is not null and active_end is not null))
);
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
