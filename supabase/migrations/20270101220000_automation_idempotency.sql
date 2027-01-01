create unique index if not exists flamexbot_personal_auto_reply_message_once
on public.flamexbot_personal_automation_events(profile_id,rule_id,telegram_chat_id,message_id)
where message_id is not null and status in ('sent','skipped');
alter table public.flamexbot_group_events add column if not exists telegram_message_id bigint;
create unique index if not exists flamexbot_group_event_message_once
on public.flamexbot_group_events(group_id,telegram_message_id)
where telegram_message_id is not null;
