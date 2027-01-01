alter table public.flamexbot_steam_accounts
  add column if not exists total_playtime_minutes bigint not null default 0
    check (total_playtime_minutes >= 0),
  add column if not exists game_achievements jsonb not null default '[]'::jsonb
    check (jsonb_typeof(game_achievements) = 'array'),
  add column if not exists sync_error text;

create index if not exists flamexbot_steam_accounts_last_synced_idx
  on public.flamexbot_steam_accounts(last_synced_at)
  where last_synced_at is not null;
