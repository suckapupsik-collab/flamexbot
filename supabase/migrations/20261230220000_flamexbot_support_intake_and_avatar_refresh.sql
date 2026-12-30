alter table public.flamexbot_support_chats
  add column if not exists subject text not null default 'Обращение в техподдержку',
  add column if not exists category text not null default 'other',
  add column if not exists priority text not null default 'normal';

alter table public.flamexbot_business_chats
  add column if not exists avatar_refreshed_at timestamptz;

alter table public.flamexbot_bot_inbox_chats
  add column if not exists photo_url text,
  add column if not exists avatar_refreshed_at timestamptz;

create index if not exists flamexbot_business_chats_avatar_refresh_idx
  on public.flamexbot_business_chats (profile_id, avatar_refreshed_at);

create index if not exists flamexbot_bot_inbox_chats_avatar_refresh_idx
  on public.flamexbot_bot_inbox_chats (avatar_refreshed_at);
