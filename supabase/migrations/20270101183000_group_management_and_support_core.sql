-- Group management foundation. All Telegram mutations are server-owned.
create table if not exists public.flamexbot_managed_groups (
  id uuid primary key default gen_random_uuid(),
  telegram_chat_id text not null unique check (telegram_chat_id ~ '^-?[0-9]{5,20}$'),
  chat_type text not null check (chat_type in ('group','supergroup')),
  title text not null,
  username text,
  owner_profile_id uuid not null references public.profiles(id) on delete cascade,
  connected_by_telegram_id text not null check (connected_by_telegram_id ~ '^[0-9]{5,20}$'),
  bot_status text not null default 'unknown' check (bot_status in ('unknown','member','administrator','left','kicked')),
  bot_permissions jsonb not null default '{}'::jsonb,
  member_count integer check (member_count is null or member_count >= 0),
  moderation_enabled boolean not null default false,
  last_event_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists flamexbot_managed_groups_owner_idx on public.flamexbot_managed_groups(owner_profile_id,updated_at desc);
alter table public.flamexbot_managed_groups enable row level security;
drop policy if exists flamexbot_managed_groups_owner_read on public.flamexbot_managed_groups;
create policy flamexbot_managed_groups_owner_read on public.flamexbot_managed_groups
for select to authenticated using (owner_profile_id = auth.uid());

create table if not exists public.flamexbot_group_settings (
  group_id uuid primary key references public.flamexbot_managed_groups(id) on delete cascade,
  moderation jsonb not null default jsonb_build_object(
    'enabled', false, 'links', false, 'invites', false, 'bad_words', false,
    'anti_flood', false, 'anti_spam', false, 'forwards', false,
    'new_members_restricted', false, 'warnings_before_mute', 3,
    'warnings_before_ban', 4, 'warning_expiry_hours', 168,
    'admin_exempt', true
  ),
  welcome jsonb not null default jsonb_build_object('enabled', false, 'text', 'Добро пожаловать, {name}!'),
  goodbye jsonb not null default jsonb_build_object('enabled', false, 'text', ''),
  rules_text text not null default '',
  raid_protection jsonb not null default jsonb_build_object('enabled', false, 'join_threshold', 8, 'window_seconds', 20),
  updated_at timestamptz not null default now()
);
alter table public.flamexbot_group_settings enable row level security;
drop policy if exists flamexbot_group_settings_owner_read on public.flamexbot_group_settings;
create policy flamexbot_group_settings_owner_read on public.flamexbot_group_settings
for select to authenticated using (exists (
  select 1 from public.flamexbot_managed_groups g
  where g.id = group_id and g.owner_profile_id = auth.uid()
));

create table if not exists public.flamexbot_group_events (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.flamexbot_managed_groups(id) on delete cascade,
  event_type text not null,
  actor_telegram_id text,
  target_telegram_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists flamexbot_group_events_group_created_idx on public.flamexbot_group_events(group_id,created_at desc);
alter table public.flamexbot_group_events enable row level security;
drop policy if exists flamexbot_group_events_owner_read on public.flamexbot_group_events;
create policy flamexbot_group_events_owner_read on public.flamexbot_group_events
for select to authenticated using (exists (
  select 1 from public.flamexbot_managed_groups g
  where g.id = group_id and g.owner_profile_id = auth.uid()
));

create table if not exists public.flamexbot_group_warnings (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.flamexbot_managed_groups(id) on delete cascade,
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{5,20}$'),
  reason text not null,
  actor_telegram_id text,
  created_at timestamptz not null default now(),
  expires_at timestamptz
);
create index if not exists flamexbot_group_warnings_active_idx on public.flamexbot_group_warnings(group_id,telegram_user_id,expires_at);
alter table public.flamexbot_group_warnings enable row level security;
drop policy if exists flamexbot_group_warnings_owner_read on public.flamexbot_group_warnings;
create policy flamexbot_group_warnings_owner_read on public.flamexbot_group_warnings
for select to authenticated using (exists (
  select 1 from public.flamexbot_managed_groups g
  where g.id = group_id and g.owner_profile_id = auth.uid()
));

create table if not exists public.flamexbot_group_restrictions (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.flamexbot_managed_groups(id) on delete cascade,
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{5,20}$'),
  restriction_type text not null check (restriction_type in ('mute','ban')),
  reason text not null default '',
  actor_telegram_id text,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  revoked_at timestamptz,
  telegram_applied boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists flamexbot_group_restrictions_active_idx on public.flamexbot_group_restrictions(group_id,restriction_type,ends_at) where revoked_at is null;
alter table public.flamexbot_group_restrictions enable row level security;
drop policy if exists flamexbot_group_restrictions_owner_read on public.flamexbot_group_restrictions;
create policy flamexbot_group_restrictions_owner_read on public.flamexbot_group_restrictions
for select to authenticated using (exists (
  select 1 from public.flamexbot_managed_groups g
  where g.id = group_id and g.owner_profile_id = auth.uid()
));

create table if not exists public.flamexbot_group_automation_rules (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.flamexbot_managed_groups(id) on delete cascade,
  rule_type text not null check (rule_type in ('welcome','goodbye','rules','scheduled_cleanup','keyword_reply','auto_warn','raid_protection')),
  enabled boolean not null default false,
  config jsonb not null default '{}'::jsonb,
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists flamexbot_group_automation_due_idx on public.flamexbot_group_automation_rules(next_run_at) where enabled and next_run_at is not null;
alter table public.flamexbot_group_automation_rules enable row level security;
drop policy if exists flamexbot_group_automation_owner_read on public.flamexbot_group_automation_rules;
create policy flamexbot_group_automation_owner_read on public.flamexbot_group_automation_rules
for select to authenticated using (exists (
  select 1 from public.flamexbot_managed_groups g
  where g.id = group_id and g.owner_profile_id = auth.uid()
));

-- Ticket records are created from the Telegram bot. Staff permissions are never inferred from client UI.
create table if not exists public.flamexbot_support_staff (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner','agent')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.flamexbot_support_staff enable row level security;
drop policy if exists flamexbot_support_staff_self_read on public.flamexbot_support_staff;
create policy flamexbot_support_staff_self_read on public.flamexbot_support_staff
for select to authenticated using (profile_id = auth.uid());

create table if not exists public.flamexbot_support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_number bigint generated always as identity unique,
  profile_id uuid references public.profiles(id) on delete set null,
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{5,20}$'),
  telegram_username text,
  display_name text not null default 'Пользователь',
  category text not null,
  subject text not null check (char_length(subject) between 3 and 160),
  description text not null check (char_length(description) between 5 and 10000),
  status text not null default 'open' check (status in ('open','in_progress','waiting_user','resolved','closed')),
  assigned_to uuid references public.flamexbot_support_staff(profile_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists flamexbot_support_tickets_status_idx on public.flamexbot_support_tickets(status,updated_at desc);
create index if not exists flamexbot_support_tickets_profile_idx on public.flamexbot_support_tickets(profile_id,created_at desc);
create index if not exists flamexbot_support_tickets_telegram_idx on public.flamexbot_support_tickets(telegram_user_id,created_at desc);
alter table public.flamexbot_support_tickets enable row level security;
drop policy if exists flamexbot_support_tickets_owner_or_staff_read on public.flamexbot_support_tickets;
create policy flamexbot_support_tickets_owner_or_staff_read on public.flamexbot_support_tickets
for select to authenticated using (
  profile_id = auth.uid()
  or exists(select 1 from public.flamexbot_support_staff s where s.profile_id = auth.uid() and s.is_active)
);

create table if not exists public.flamexbot_support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.flamexbot_support_tickets(id) on delete cascade,
  author_profile_id uuid references public.profiles(id) on delete set null,
  author_telegram_id text,
  author_role text not null check (author_role in ('user','agent','owner','system','internal')),
  message_text text not null default '',
  attachments jsonb not null default '[]'::jsonb,
  telegram_message_id bigint,
  is_internal boolean not null default false,
  created_at timestamptz not null default now(),
  check (char_length(message_text) <= 10000)
);
create index if not exists flamexbot_support_messages_ticket_created_idx on public.flamexbot_support_messages(ticket_id,created_at);
alter table public.flamexbot_support_messages enable row level security;
drop policy if exists flamexbot_support_messages_ticket_read on public.flamexbot_support_messages;
create policy flamexbot_support_messages_ticket_read on public.flamexbot_support_messages
for select to authenticated using (
  (not is_internal and exists(
    select 1 from public.flamexbot_support_tickets t
    where t.id = ticket_id and t.profile_id = auth.uid()
  ))
  or exists(select 1 from public.flamexbot_support_staff s where s.profile_id = auth.uid() and s.is_active)
);

create table if not exists public.flamexbot_support_audit (
  id bigint generated always as identity primary key,
  ticket_id uuid references public.flamexbot_support_tickets(id) on delete set null,
  actor_profile_id uuid references public.flamexbot_support_staff(profile_id) on delete set null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists flamexbot_support_audit_ticket_idx on public.flamexbot_support_audit(ticket_id,created_at desc);
alter table public.flamexbot_support_audit enable row level security;
drop policy if exists flamexbot_support_audit_staff_read on public.flamexbot_support_audit;
create policy flamexbot_support_audit_staff_read on public.flamexbot_support_audit
for select to authenticated using (exists(select 1 from public.flamexbot_support_staff s where s.profile_id = auth.uid() and s.is_active));

-- No direct client writes: all group Telegram calls and ticket state transitions go through authenticated server handlers.
revoke insert, update, delete on public.flamexbot_managed_groups, public.flamexbot_group_settings, public.flamexbot_group_events, public.flamexbot_group_warnings, public.flamexbot_group_restrictions, public.flamexbot_group_automation_rules from anon, authenticated;
revoke insert, update, delete on public.flamexbot_support_staff, public.flamexbot_support_tickets, public.flamexbot_support_messages, public.flamexbot_support_audit from anon, authenticated;
