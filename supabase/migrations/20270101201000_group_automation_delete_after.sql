alter table public.flamexbot_group_automation_rules
  add column if not exists delete_after_seconds integer not null default 0
  check (delete_after_seconds between 0 and 172800);
