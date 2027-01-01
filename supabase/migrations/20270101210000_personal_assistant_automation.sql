create table if not exists public.flamexbot_personal_auto_reply_rules (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  enabled boolean not null default true,
  trigger_type text not null default 'keyword' check (trigger_type in ('any','keyword')),
  keywords text[] not null default '{}'::text[],
  reply_text text not null check (char_length(reply_text) between 1 and 2000),
  schedule_enabled boolean not null default false,
  active_start time,
  active_end time,
  cooldown_seconds integer not null default 3600 check (cooldown_seconds between 0 and 86400),
  max_replies_per_chat integer not null default 1 check (max_replies_per_chat between 1 and 20),
  delay_seconds integer not null default 0 check (delay_seconds between 0 and 30),
  excluded_telegram_ids text[] not null default '{}'::text[],
  priority integer not null default 100 check (priority between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not schedule_enabled or (active_start is not null and active_end is not null)),
  check (trigger_type <> 'keyword' or cardinality(keywords) > 0)
);
create index if not exists flamexbot_personal_auto_reply_rules_profile_idx on public.flamexbot_personal_auto_reply_rules(profile_id,enabled,priority);
alter table public.flamexbot_personal_auto_reply_rules enable row level security;
drop policy if exists flamexbot_personal_auto_reply_rules_owner_read on public.flamexbot_personal_auto_reply_rules;
create policy flamexbot_personal_auto_reply_rules_owner_read on public.flamexbot_personal_auto_reply_rules
for select to authenticated using (profile_id = auth.uid());
revoke insert, update, delete on public.flamexbot_personal_auto_reply_rules from anon, authenticated;

create table if not exists public.flamexbot_personal_automation_events (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  rule_id uuid references public.flamexbot_personal_auto_reply_rules(id) on delete set null,
  telegram_chat_id text not null,
  telegram_user_id text,
  message_id bigint,
  trigger_type text not null,
  status text not null check (status in ('sent','skipped','failed')),
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists flamexbot_personal_automation_events_cooldown_idx on public.flamexbot_personal_automation_events(profile_id,rule_id,telegram_chat_id,created_at desc);
alter table public.flamexbot_personal_automation_events enable row level security;
drop policy if exists flamexbot_personal_automation_events_owner_read on public.flamexbot_personal_automation_events;
create policy flamexbot_personal_automation_events_owner_read on public.flamexbot_personal_automation_events
for select to authenticated using (profile_id = auth.uid());
revoke insert, update, delete on public.flamexbot_personal_automation_events from anon, authenticated;
