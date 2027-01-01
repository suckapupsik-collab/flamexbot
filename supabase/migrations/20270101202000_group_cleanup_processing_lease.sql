alter table public.flamexbot_group_message_cleanup
  drop constraint if exists flamexbot_group_message_cleanup_status_check;
alter table public.flamexbot_group_message_cleanup
  add constraint flamexbot_group_message_cleanup_status_check
  check (status in ('pending','processing','deleted','failed'));
alter table public.flamexbot_group_message_cleanup
  add column if not exists updated_at timestamptz not null default now();
