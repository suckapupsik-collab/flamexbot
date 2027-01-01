create table if not exists public.flamexbot_personal_quick_replies (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  category text not null default 'Общее' check (char_length(category) between 2 and 40),
  content text not null check (char_length(content) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists flamexbot_personal_quick_replies_owner_name_idx
  on public.flamexbot_personal_quick_replies(profile_id, lower(name));
create index if not exists flamexbot_personal_quick_replies_owner_category_idx
  on public.flamexbot_personal_quick_replies(profile_id, category, name);

alter table public.flamexbot_personal_quick_replies enable row level security;
drop policy if exists flamexbot_personal_quick_replies_owner_read on public.flamexbot_personal_quick_replies;
create policy flamexbot_personal_quick_replies_owner_read on public.flamexbot_personal_quick_replies
  for select to authenticated using (profile_id = auth.uid());
revoke insert, update, delete on public.flamexbot_personal_quick_replies from anon, authenticated;
