-- Queue only FLAMEXBOT-authored automation replies for delayed cleanup.
-- Telegram limits message deletion to messages younger than 48 hours.
create table if not exists public.flamexbot_group_message_cleanup (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.flamexbot_managed_groups(id) on delete cascade,
  telegram_chat_id text not null,
  telegram_message_id bigint not null,
  delete_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','deleted','failed')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (telegram_chat_id, telegram_message_id)
);
create index if not exists flamexbot_group_message_cleanup_due_idx
  on public.flamexbot_group_message_cleanup (next_attempt_at, delete_at)
  where status = 'pending';
alter table public.flamexbot_group_message_cleanup enable row level security;
revoke all on public.flamexbot_group_message_cleanup from anon, authenticated;
grant all on public.flamexbot_group_message_cleanup to service_role;
