update public.flamexbot_username_checks set status='suspected_free' where status='free';
update public.flamexbot_username_result_history set status='suspected_free' where status='free';
update public.flamexbot_username_watches set status='suspected_free' where status='free';

alter table public.flamexbot_username_checks drop constraint if exists flamexbot_username_checks_status_check;
alter table public.flamexbot_username_checks add constraint flamexbot_username_checks_status_check
 check(status in ('occupied','fragment','suspected_free','unavailable','invalid','error'));
alter table public.flamexbot_username_result_history drop constraint if exists flamexbot_username_result_history_status_check;
alter table public.flamexbot_username_result_history add constraint flamexbot_username_result_history_status_check
 check(status in ('occupied','fragment','suspected_free','unavailable','invalid','error'));
alter table public.flamexbot_username_watches drop constraint if exists flamexbot_username_watches_status_check;
alter table public.flamexbot_username_watches add constraint flamexbot_username_watches_status_check
 check(status in ('pending_setup','unknown','occupied','fragment','suspected_free','unavailable','invalid','error'));
alter table public.flamexbot_username_checks alter column confirmed set default false;

create schema if not exists private;
create table if not exists private.flamexbot_security_config(
 setting_key text primary key,setting_value text not null,updated_at timestamptz not null default now()
);
revoke all on table private.flamexbot_security_config from public,anon,authenticated;
-- Owner Telegram identity is provisioned out-of-band in this private table; do not seed it from a public migration.

create or replace function private.get_flamexbot_owner_profile_id()
returns uuid language sql stable security definer set search_path=''
as $$
 select p.id from public.profiles p
 join private.flamexbot_security_config c on c.setting_key='owner_telegram_id'
 where p.telegram_id=c.setting_value limit 1
$$;
revoke all on function private.get_flamexbot_owner_profile_id() from public,anon,authenticated;
create or replace function private.is_flamexbot_owner(p_profile_id uuid)
returns boolean language sql stable security definer set search_path=''
as $$ select p_profile_id is not null and p_profile_id=private.get_flamexbot_owner_profile_id() $$;
revoke all on function private.is_flamexbot_owner(uuid) from public,anon,authenticated;
create or replace function private.is_flamexbot_developer_friend(p_profile_id uuid)
returns boolean language sql stable security definer set search_path=''
as $$
 select p_profile_id is not null and p_profile_id<>private.get_flamexbot_owner_profile_id()
 and exists(select 1 from public.friendships f
   where f.user_low=least(p_profile_id,private.get_flamexbot_owner_profile_id())
     and f.user_high=greatest(p_profile_id,private.get_flamexbot_owner_profile_id()))
$$;
revoke all on function private.is_flamexbot_developer_friend(uuid) from public,anon,authenticated;

alter table public.profiles
 add column if not exists telegram_photo_file_unique_id text,
 add column if not exists telegram_photo_storage_path text,
 add column if not exists telegram_photo_refreshed_at timestamptz;

create or replace function public.flamexbot_public_profiles_by_ids(p_profile_ids uuid[])
returns table(id uuid,username text,display_name text,avatar_url text,telegram_username text,created_at timestamptz,show_subscription boolean,show_role boolean,show_badges boolean,show_activity boolean,badge_codes text[],title_codes text[])
language plpgsql stable security definer set search_path=''
as $$
declare v_uid uuid:=auth.uid();
begin
 if v_uid is null or not public.is_flamexbot_user_active() then raise exception 'Authentication required'; end if;
 if coalesce(cardinality(p_profile_ids),0)>100 then raise exception 'Too many profiles requested'; end if;
 return query select p.id,p.username,p.display_name,coalesce(p.avatar_url,p.telegram_photo_url),p.telegram_username,p.created_at,
 p.show_subscription,p.show_role,p.show_badges,p.show_activity,
 coalesce((select array_agg(b.badge_code order by b.created_at) from public.profile_badges b
   where b.user_id=p.id and b.badge_code not in ('founder','developer','premium')),'{}'::text[]),
 array_remove(array[
  case when private.is_flamexbot_owner(p.id) then 'developer' end,
  case when private.is_flamexbot_developer_friend(p.id) then 'developer_friend' end,
  case when exists(select 1 from public.user_subscriptions s where s.user_id=p.id and s.plan in ('premium','pro','founder')
    and s.starts_at<=now() and (s.expires_at is null or s.expires_at>now())) then 'premium' end
 ],null)
 from public.profiles p
 where p.id=any(coalesce(p_profile_ids,'{}'::uuid[])) and p.is_banned=false
 and (p.show_public_profile=true or p.id=v_uid
  or exists(select 1 from public.friendships f where (f.user_low=v_uid and f.user_high=p.id) or (f.user_high=v_uid and f.user_low=p.id))
  or exists(select 1 from public.friend_requests r where r.status='pending' and
   ((r.sender_id=v_uid and r.receiver_id=p.id) or (r.receiver_id=v_uid and r.sender_id=p.id))));
end;
$$;
revoke all on function public.flamexbot_public_profiles_by_ids(uuid[]) from public,anon;
grant execute on function public.flamexbot_public_profiles_by_ids(uuid[]) to authenticated;

create or replace function public.list_flamexbot_public_profiles(p_query text default null,p_limit integer default 24,p_offset integer default 0)
returns table(id uuid,username text,display_name text,avatar_url text,telegram_username text,created_at timestamptz,badge_codes text[],title_codes text[],total_count bigint)
language plpgsql stable security definer set search_path=''
as $$
declare v_uid uuid:=auth.uid();v_query text:=lower(regexp_replace(trim(coalesce(p_query,'')),'^@',''));
begin
 if v_uid is null or not public.is_flamexbot_user_active() then raise exception 'Authentication required'; end if;
 if length(v_query)>64 then raise exception 'Search query is too long'; end if;
 return query with rows as (
  select p.id,p.username,p.display_name,coalesce(p.avatar_url,p.telegram_photo_url) avatar_url,p.telegram_username,p.created_at,
   coalesce((select array_agg(b.badge_code order by b.created_at) from public.profile_badges b
    where b.user_id=p.id and b.badge_code not in ('founder','developer','premium')),'{}'::text[]) badge_codes,
   array_remove(array[
    case when private.is_flamexbot_owner(p.id) then 'developer' end,
    case when private.is_flamexbot_developer_friend(p.id) then 'developer_friend' end,
    case when exists(select 1 from public.user_subscriptions s where s.user_id=p.id and s.plan in ('premium','pro','founder')
     and s.starts_at<=now() and (s.expires_at is null or s.expires_at>now())) then 'premium' end
   ],null) title_codes
  from public.profiles p where p.is_banned=false and p.show_public_profile=true
   and (v_query='' or p.username ilike '%'||v_query||'%' or p.display_name ilike '%'||v_query||'%' or coalesce(p.telegram_username,'') ilike '%'||v_query||'%')
 )
 select r.id,r.username,r.display_name,r.avatar_url,r.telegram_username,r.created_at,r.badge_codes,r.title_codes,count(*) over()
 from rows r order by case when v_query<>'' and lower(r.username)=v_query then 0 when v_query<>'' and lower(coalesce(r.telegram_username,''))=v_query then 1 else 2 end,
 r.created_at desc,r.id
 limit greatest(1,least(coalesce(p_limit,24),50)) offset greatest(0,coalesce(p_offset,0));
end;
$$;
revoke all on function public.list_flamexbot_public_profiles(text,integer,integer) from public,anon;
grant execute on function public.list_flamexbot_public_profiles(text,integer,integer) to authenticated;

create or replace function public.search_flamexbot_profiles(p_query text,p_limit integer default 15)
returns table(id uuid,username text,display_name text,avatar_url text,telegram_username text,telegram_linked boolean,badge_codes text[])
language plpgsql stable security definer set search_path=''
as $$
declare v_uid uuid:=auth.uid();v_query text:=lower(regexp_replace(trim(coalesce(p_query,'')),'^@',''));
begin
 if v_uid is null or not public.is_flamexbot_user_active() then raise exception 'Account is not active'; end if;
 if length(v_query)<2 then return; end if;
 return query select p.id,p.username,p.display_name,coalesce(p.avatar_url,p.telegram_photo_url),p.telegram_username,(p.telegram_id is not null),
  coalesce(array_agg(b.badge_code) filter(where b.badge_code is not null and b.badge_code not in ('founder','developer','premium')),'{}'::text[])
 from public.profiles p left join public.profile_badges b on b.user_id=p.id
 where p.id<>v_uid and p.is_banned=false and p.telegram_id is not null and p.show_public_profile=true
 and (strpos(lower(coalesce(p.username,'')),v_query)>0 or strpos(lower(coalesce(p.display_name,'')),v_query)>0 or strpos(lower(coalesce(p.telegram_username,'')),v_query)>0)
 group by p.id order by case when lower(p.username)=v_query then 0 when lower(coalesce(p.telegram_username,''))=v_query then 1 else 2 end,p.created_at desc
 limit greatest(1,least(coalesce(p_limit,15),30));
end;
$$;
revoke all on function public.search_flamexbot_profiles(text,integer) from public,anon;
grant execute on function public.search_flamexbot_profiles(text,integer) to authenticated;


create or replace function public.flamexbot_owner_identity_for_service_role()
returns table(telegram_id text,profile_id uuid)
language sql stable security definer set search_path=''
as $$
 select p.telegram_id::text,p.id
 from public.profiles p
 join private.flamexbot_security_config c on c.setting_key='owner_telegram_id'
 where p.telegram_id=c.setting_value
 limit 1
$$;
revoke all on function public.flamexbot_owner_identity_for_service_role() from public,anon,authenticated;
grant execute on function public.flamexbot_owner_identity_for_service_role() to service_role;
