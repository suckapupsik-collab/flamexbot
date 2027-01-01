alter table public.flamexbot_support_intake_sessions
  add column if not exists submission_id uuid not null default gen_random_uuid();
alter table public.flamexbot_support_tickets
  add column if not exists intake_submission_id uuid;
create unique index if not exists flamexbot_support_ticket_submission_once
  on public.flamexbot_support_tickets(intake_submission_id)
  where intake_submission_id is not null;
alter table public.flamexbot_support_messages
  add column if not exists intake_submission_id uuid;
create unique index if not exists flamexbot_support_message_submission_once
  on public.flamexbot_support_messages(intake_submission_id)
  where intake_submission_id is not null;
create unique index if not exists flamexbot_support_user_message_once
  on public.flamexbot_support_messages(ticket_id,author_telegram_id,telegram_message_id)
  where author_role='user' and telegram_message_id is not null;
