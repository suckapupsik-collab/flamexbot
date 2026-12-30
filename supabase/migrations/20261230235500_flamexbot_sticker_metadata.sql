create table if not exists public.flamexbot_sticker_metadata (
  id uuid primary key default gen_random_uuid(),
  sticker_pack_id uuid not null references public.flamexbot_sticker_packs(id) on delete cascade,
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{5,20}$'),
  sticker_file_unique_id text not null,
  sticker_file_id text not null,
  emoji_list jsonb not null default '[]'::jsonb,
  keywords text[] not null default '{}',
  position integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (sticker_pack_id, sticker_file_unique_id)
);

create index if not exists flamexbot_sticker_metadata_pack_order_idx
  on public.flamexbot_sticker_metadata (sticker_pack_id, position);

alter table public.flamexbot_sticker_metadata enable row level security;
revoke all on public.flamexbot_sticker_metadata from anon, authenticated;
