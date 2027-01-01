create table if not exists public.flamexbot_support_categories (
  slug text primary key check (slug ~ '^[a-z0-9_]{2,32}$'),
  title text not null check (char_length(title) between 2 and 60),
  description text not null default '' check (char_length(description) <= 160),
  is_active boolean not null default true,
  sort_order integer not null default 100 check (sort_order between 0 and 10000),
  updated_at timestamptz not null default now()
);
insert into public.flamexbot_support_categories (slug,title,sort_order) values
  ('account','Аккаунт и профиль',10),
  ('business','Telegram Business',20),
  ('groups','Управление группами',30),
  ('payments','Оплата и подписка',40),
  ('bug','Ошибка или неисправность',50),
  ('other','Другое',100)
on conflict (slug) do nothing;
create index if not exists flamexbot_support_categories_active_idx
  on public.flamexbot_support_categories (is_active,sort_order);
alter table public.flamexbot_support_categories enable row level security;
revoke all on public.flamexbot_support_categories from anon, authenticated;
grant all on public.flamexbot_support_categories to service_role;
