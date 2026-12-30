-- Username Finder: candidate generation, favourites and pending monitoring.
-- No candidate is ever marked free without a verified MTProto user-session response.

create table if not exists public.flamexbot_username_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  filters jsonb not null default '{}'::jsonb,
  generated_count integer not null default 0 check (generated_count >= 0),
  status text not null default 'generated' check (status in ('generated','paused','completed')),
  created_at timestamptz not null default now()
);

create table if not exists public.flamexbot_username_favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
  quality_score integer not null default 0 check (quality_score between 0 and 100),
  category text not null default 'candidate',
  created_at timestamptz not null default now(),
  unique(user_id, username)
);

create table if not exists public.flamexbot_username_watches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
  status text not null default 'pending_setup'
    check (status in ('pending_setup','unknown','free','occupied','fragment','unavailable','invalid','error')),
  is_enabled boolean not null default false,
  notify_when_available boolean not null default true,
  last_checked_at timestamptz,
  last_changed_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, username)
);

create table if not exists public.flamexbot_username_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
  status text not null check (status in ('free','occupied','fragment','unavailable','invalid','error')),
  error_code text,
  checked_at timestamptz not null default now()
);

create index if not exists flamexbot_username_searches_user_created_idx
  on public.flamexbot_username_searches(user_id, created_at desc);
create index if not exists flamexbot_username_favorites_user_idx
  on public.flamexbot_username_favorites(user_id, created_at desc);
create index if not exists flamexbot_username_watches_user_idx
  on public.flamexbot_username_watches(user_id, is_enabled, updated_at desc);
create index if not exists flamexbot_username_checks_user_date_idx
  on public.flamexbot_username_checks(user_id, username, checked_at desc);

alter table public.flamexbot_username_searches enable row level security;
alter table public.flamexbot_username_favorites enable row level security;
alter table public.flamexbot_username_watches enable row level security;
alter table public.flamexbot_username_checks enable row level security;

drop policy if exists flamexbot_username_searches_select_own on public.flamexbot_username_searches;
drop policy if exists flamexbot_username_searches_insert_own on public.flamexbot_username_searches;
create policy flamexbot_username_searches_select_own on public.flamexbot_username_searches
  for select to authenticated using (user_id = auth.uid());
create policy flamexbot_username_searches_insert_own on public.flamexbot_username_searches
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists flamexbot_username_favorites_select_own on public.flamexbot_username_favorites;
drop policy if exists flamexbot_username_favorites_insert_own on public.flamexbot_username_favorites;
drop policy if exists flamexbot_username_favorites_delete_own on public.flamexbot_username_favorites;
create policy flamexbot_username_favorites_select_own on public.flamexbot_username_favorites
  for select to authenticated using (user_id = auth.uid());
create policy flamexbot_username_favorites_insert_own on public.flamexbot_username_favorites
  for insert to authenticated with check (user_id = auth.uid());
create policy flamexbot_username_favorites_delete_own on public.flamexbot_username_favorites
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists flamexbot_username_watches_select_own on public.flamexbot_username_watches;
drop policy if exists flamexbot_username_watches_insert_pending on public.flamexbot_username_watches;
drop policy if exists flamexbot_username_watches_update_pending on public.flamexbot_username_watches;
drop policy if exists flamexbot_username_watches_delete_own on public.flamexbot_username_watches;
create policy flamexbot_username_watches_select_own on public.flamexbot_username_watches
  for select to authenticated using (user_id = auth.uid());
create policy flamexbot_username_watches_insert_pending on public.flamexbot_username_watches
  for insert to authenticated with check (
    user_id = auth.uid() and is_enabled = false and status = 'pending_setup'
  );
create policy flamexbot_username_watches_update_pending on public.flamexbot_username_watches
  for update to authenticated using (user_id = auth.uid())
  with check (user_id = auth.uid() and is_enabled = false and status = 'pending_setup');
create policy flamexbot_username_watches_delete_own on public.flamexbot_username_watches
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists flamexbot_username_checks_select_own on public.flamexbot_username_checks;
create policy flamexbot_username_checks_select_own on public.flamexbot_username_checks
  for select to authenticated using (user_id = auth.uid());

revoke all on public.flamexbot_username_searches from public, anon;
revoke all on public.flamexbot_username_favorites from public, anon;
revoke all on public.flamexbot_username_watches from public, anon;
revoke all on public.flamexbot_username_checks from public, anon;
grant select, insert on public.flamexbot_username_searches to authenticated;
grant select, insert, delete on public.flamexbot_username_favorites to authenticated;
grant select, insert, update, delete on public.flamexbot_username_watches to authenticated;
grant select on public.flamexbot_username_checks to authenticated;
grant all on public.flamexbot_username_searches to service_role;
grant all on public.flamexbot_username_favorites to service_role;
grant all on public.flamexbot_username_watches to service_role;
grant all on public.flamexbot_username_checks to service_role;

create or replace function public.enforce_flamexbot_username_watch_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_count integer;
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext(new.user_id::text));
    select count(*) into current_count
    from public.flamexbot_username_watches
    where user_id = new.user_id;
    if current_count >= 10 then
      raise exception 'USERNAME_WATCH_LIMIT_REACHED'
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_flamexbot_username_watch_limit() from public, anon, authenticated;
drop trigger if exists flamexbot_username_watch_limit on public.flamexbot_username_watches;
create trigger flamexbot_username_watch_limit
before insert on public.flamexbot_username_watches
for each row execute function public.enforce_flamexbot_username_watch_limit();
