create table if not exists public.flamexbot_sticker_packs (
  id uuid primary key default gen_random_uuid(),
  telegram_user_id text not null unique check (telegram_user_id ~ '^[0-9]{5,20}$'),
  owner_username text,
  owner_display_name text not null,
  sticker_set_name text not null unique,
  expected_title text not null check (char_length(expected_title) between 1 and 64),
  is_active boolean not null default true,
  last_checked_at timestamptz,
  last_repaired_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists flamexbot_sticker_packs_due_idx
  on public.flamexbot_sticker_packs (last_checked_at)
  where is_active = true;

alter table public.flamexbot_sticker_packs enable row level security;
revoke all on public.flamexbot_sticker_packs from public, anon, authenticated;
grant all on public.flamexbot_sticker_packs to service_role;
