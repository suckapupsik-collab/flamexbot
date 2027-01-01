alter table public.flamexbot_personal_auto_reply_rules
  add column if not exists target_telegram_ids text[] not null default '{}'::text[];

alter table public.flamexbot_personal_auto_reply_rules
  drop constraint if exists flamexbot_personal_auto_reply_rules_trigger_type_check;

alter table public.flamexbot_personal_auto_reply_rules
  add constraint flamexbot_personal_auto_reply_rules_trigger_type_check
  check (trigger_type in ('any','keyword','phrase','user','absence'));

alter table public.flamexbot_personal_auto_reply_rules
  drop constraint if exists flamexbot_personal_auto_reply_rules_target_telegram_ids_check;

alter table public.flamexbot_personal_auto_reply_rules
  add constraint flamexbot_personal_auto_reply_rules_target_telegram_ids_check
  check (trigger_type <> 'user' or cardinality(target_telegram_ids) > 0);
