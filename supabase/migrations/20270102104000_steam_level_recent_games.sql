alter table public.flamexbot_steam_accounts
  add column if not exists steam_level integer
    check (steam_level is null or steam_level >= 0),
  add column if not exists recent_games jsonb not null default '[]'::jsonb
    check (jsonb_typeof(recent_games) = 'array');
