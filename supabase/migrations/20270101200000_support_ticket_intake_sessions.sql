create table if not exists public.flamexbot_support_intake_sessions (
  telegram_user_id text primary key check (telegram_user_id ~ '^[0-9]{5,20}$'),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  step text not null check (step in ('category','subject','description','attachment','confirm','reply_ticket')),
  category text,
  subject text,
  description text,
  attachments jsonb not null default '[]'::jsonb,
  reply_ticket_id uuid references public.flamexbot_support_tickets(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '1 hour')
);
create index if not exists flamexbot_support_intake_expiry_idx on public.flamexbot_support_intake_sessions(expires_at);
alter table public.flamexbot_support_intake_sessions enable row level security;
revoke all on public.flamexbot_support_intake_sessions from anon, authenticated;
