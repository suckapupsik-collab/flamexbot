alter table public.flamexbot_support_staff
  drop constraint if exists flamexbot_support_staff_role_check;

alter table public.flamexbot_support_staff
  add constraint flamexbot_support_staff_role_check
  check (role in ('owner','support_admin','agent'));

alter table public.flamexbot_support_tickets
  add column if not exists priority text not null default 'normal';

alter table public.flamexbot_support_tickets
  drop constraint if exists flamexbot_support_tickets_priority_check;

alter table public.flamexbot_support_tickets
  add constraint flamexbot_support_tickets_priority_check
  check (priority in ('normal','high','critical'));

create index if not exists flamexbot_support_tickets_priority_idx
  on public.flamexbot_support_tickets(priority,updated_at desc);
