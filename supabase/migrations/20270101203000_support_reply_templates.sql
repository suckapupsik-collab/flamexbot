create table if not exists public.flamexbot_support_reply_templates (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 80),
  content text not null check (char_length(content) between 1 and 10000),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists flamexbot_support_reply_templates_active_idx
  on public.flamexbot_support_reply_templates (is_active, updated_at desc);
alter table public.flamexbot_support_reply_templates enable row level security;
revoke all on public.flamexbot_support_reply_templates from anon, authenticated;
grant all on public.flamexbot_support_reply_templates to service_role;
