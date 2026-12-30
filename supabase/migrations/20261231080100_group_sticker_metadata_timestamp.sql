alter table public.flamexbot_group_sticker_files
  add column if not exists updated_at timestamptz not null default now();

create index if not exists flamexbot_group_sticker_history_actor_idx
  on public.flamexbot_group_sticker_history (workspace_id, actor_telegram_user_id, created_at desc);
