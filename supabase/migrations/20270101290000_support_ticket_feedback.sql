alter table public.flamexbot_support_tickets
  add column if not exists rating smallint,
  add column if not exists rating_comment text;

alter table public.flamexbot_support_tickets
  drop constraint if exists flamexbot_support_tickets_rating_check;

alter table public.flamexbot_support_tickets
  add constraint flamexbot_support_tickets_rating_check
  check (rating is null or rating between 1 and 5);

alter table public.flamexbot_support_tickets
  drop constraint if exists flamexbot_support_tickets_rating_comment_check;

alter table public.flamexbot_support_tickets
  add constraint flamexbot_support_tickets_rating_comment_check
  check (rating_comment is null or char_length(rating_comment) <= 500);
