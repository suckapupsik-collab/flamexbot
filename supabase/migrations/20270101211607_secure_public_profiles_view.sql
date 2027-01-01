create table if not exists public.flamexbot_public_profiles (
  id uuid primary key references public.profiles(id) on delete cascade,
  username text, display_name text, avatar_url text, bio text,
  telegram_photo_url text, telegram_username text,
  created_at timestamptz not null,
  show_subscription boolean not null default true,
  show_role boolean not null default true,
  show_badges boolean not null default true,
  show_activity boolean not null default true,
  show_profile_time boolean not null default true,
  is_public boolean not null default true,
  updated_at timestamptz not null default now()
);
create index if not exists flamexbot_public_profiles_visible_idx
  on public.flamexbot_public_profiles(is_public,created_at desc) where is_public=true;
alter table public.flamexbot_public_profiles enable row level security;
revoke all on public.flamexbot_public_profiles from public, anon, authenticated;
grant select on public.flamexbot_public_profiles to anon, authenticated;
drop policy if exists "Public can read visible public profiles" on public.flamexbot_public_profiles;
create policy "Public can read visible public profiles" on public.flamexbot_public_profiles
  for select to anon, authenticated using (is_public=true);

create or replace function private.sync_flamexbot_public_profile()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  insert into public.flamexbot_public_profiles(
    id,username,display_name,avatar_url,bio,telegram_photo_url,telegram_username,created_at,
    show_subscription,show_role,show_badges,show_activity,show_profile_time,is_public,updated_at
  ) values (
    new.id,new.username,new.display_name,new.avatar_url,new.bio,new.telegram_photo_url,new.telegram_username,new.created_at,
    coalesce(new.show_subscription,true),coalesce(new.show_role,true),coalesce(new.show_badges,true),
    coalesce(new.show_activity,true),coalesce(new.show_profile_time,true),
    coalesce(new.show_public_profile,true) and not coalesce(new.is_banned,false),now()
  )
  on conflict(id) do update set
    username=excluded.username,display_name=excluded.display_name,avatar_url=excluded.avatar_url,
    bio=excluded.bio,telegram_photo_url=excluded.telegram_photo_url,telegram_username=excluded.telegram_username,
    created_at=excluded.created_at,show_subscription=excluded.show_subscription,show_role=excluded.show_role,
    show_badges=excluded.show_badges,show_activity=excluded.show_activity,
    show_profile_time=excluded.show_profile_time,is_public=excluded.is_public,updated_at=now();
  return new;
end;
$$;
revoke all on function private.sync_flamexbot_public_profile() from public, anon, authenticated;
drop trigger if exists sync_flamexbot_public_profile on public.profiles;
create trigger sync_flamexbot_public_profile after insert or update on public.profiles
  for each row execute function private.sync_flamexbot_public_profile();

insert into public.flamexbot_public_profiles(
  id,username,display_name,avatar_url,bio,telegram_photo_url,telegram_username,created_at,
  show_subscription,show_role,show_badges,show_activity,show_profile_time,is_public,updated_at
)
select id,username,display_name,avatar_url,bio,telegram_photo_url,telegram_username,created_at,
  coalesce(show_subscription,true),coalesce(show_role,true),coalesce(show_badges,true),
  coalesce(show_activity,true),coalesce(show_profile_time,true),
  coalesce(show_public_profile,true) and not coalesce(is_banned,false),now()
from public.profiles
on conflict(id) do update set
  username=excluded.username,display_name=excluded.display_name,avatar_url=excluded.avatar_url,
  bio=excluded.bio,telegram_photo_url=excluded.telegram_photo_url,telegram_username=excluded.telegram_username,
  created_at=excluded.created_at,show_subscription=excluded.show_subscription,show_role=excluded.show_role,
  show_badges=excluded.show_badges,show_activity=excluded.show_activity,
  show_profile_time=excluded.show_profile_time,is_public=excluded.is_public,updated_at=now();

create or replace view public.profiles_public with (security_invoker = true) as
select id,username,display_name,avatar_url,bio,telegram_photo_url,telegram_username,created_at,
  show_subscription,show_role,show_badges,show_activity,show_profile_time
from public.flamexbot_public_profiles where is_public=true;
grant select on public.profiles_public to anon, authenticated;
