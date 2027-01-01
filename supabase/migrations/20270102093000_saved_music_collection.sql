create table if not exists public.flamexbot_saved_music (
  id uuid primary key default gen_random_uuid(),
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{1,20}$'),
  track_id text not null check (length(track_id) between 1 and 80),
  title text not null check (length(title) between 1 and 200),
  artist text not null check (length(artist) between 1 and 160),
  album text not null default '' check (length(album) <= 200),
  track_url text not null default '' check (track_url = '' or track_url like 'https://%'),
  preview_url text not null default '' check (preview_url = '' or preview_url like 'https://%'),
  artwork_url text not null default '' check (artwork_url = '' or artwork_url like 'https://%'),
  source text not null default 'Deezer' check (length(source) <= 40),
  created_at timestamptz not null default now(),
  unique (telegram_user_id, track_id)
);

create index if not exists flamexbot_saved_music_user_created_idx
  on public.flamexbot_saved_music (telegram_user_id, created_at desc);

alter table public.flamexbot_saved_music enable row level security;
