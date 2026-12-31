-- Safe social directory, protected titles, friend notifications and partial 2026 recap.
create schema if not exists private;
create table if not exists private.flamexbot_security_config(
 setting_key text primary key,
 setting_value text not null,
 updated_at timestamptz not null default now()
);
revoke all on table private.flamexbot_security_config from public,anon,authenticated;

create or replace function private.get_flamexbot_owner_profile_id()
returns uuid language sql stable security definer set search_path=''
as $
 select p.id
 from public.profiles p
 join private.flamexbot_security_config c on c.setting_key='owner_telegram_id'
 where p.telegram_id=c.setting_value
 limit 1
$;
revoke all on function private.get_flamexbot_owner_profile_id() from public,anon,authenticated;

create or replace function private.is_flamexbot_owner(p_profile_id uuid)
returns boolean language sql stable security definer set search_path=''
as $ select p_profile_id is not null and p_profile_id=private.get_flamexbot_owner_profile_id() $;
revoke all on function private.is_flamexbot_owner(uuid) from public,anon,authenticated;

create or replace function private.is_flamexbot_developer_friend(p_profile_id uuid)
returns boolean language sql stable security definer set search_path=''
as $
 select p_profile_id is not null
   and p_profile_id<>private.get_flamexbot_owner_profile_id()
   and exists(
     select 1 from public.friendships f
     where f.user_low=least(p_profile_id,private.get_flamexbot_owner_profile_id())
       and f.user_high=greatest(p_profile_id,private.get_flamexbot_owner_profile_id())
   )
$;
revoke all on function private.is_flamexbot_developer_friend(uuid) from public,anon,authenticated;

alter table public.profiles add column if not exists show_public_profile boolean not null default true;

create or replace function public.flamexbot_public_profiles_by_ids(p_profile_ids uuid[])
returns table(id uuid,username text,display_name text,avatar_url text,telegram_username text,created_at timestamptz,show_subscription boolean,show_role boolean,show_badges boolean,show_activity boolean,badge_codes text[],title_codes text[])
language plpgsql stable security definer set search_path=''
as $$
declare v_uid uuid:=auth.uid();
begin
 if v_uid is null or not public.is_flamexbot_user_active() then raise exception 'Authentication required'; end if;
 if coalesce(cardinality(p_profile_ids),0)>100 then raise exception 'Too many profiles requested'; end if;
 return query
 select p.id,p.username,p.display_name,coalesce(p.avatar_url,p.telegram_photo_url),p.telegram_username,p.created_at,
 p.show_subscription,p.show_role,p.show_badges,p.show_activity,
 coalesce((select array_agg(b.badge_code order by b.created_at) from public.profile_badges b where b.user_id=p.id),'{}'::text[]),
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
declare v_uid uuid:=auth.uid(); v_query text:=lower(regexp_replace(trim(coalesce(p_query,'')),'^@',''));
begin
 if v_uid is null or not public.is_flamexbot_user_active() then raise exception 'Authentication required'; end if;
 if length(v_query)>64 then raise exception 'Search query is too long'; end if;
 return query
 with rows as (
  select p.id,p.username,p.display_name,coalesce(p.avatar_url,p.telegram_photo_url) avatar_url,p.telegram_username,p.created_at,
   coalesce((select array_agg(b.badge_code order by b.created_at) from public.profile_badges b where b.user_id=p.id),'{}'::text[]) badge_codes,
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
  coalesce(array_agg(b.badge_code) filter(where b.badge_code is not null),'{}'::text[])
 from public.profiles p left join public.profile_badges b on b.user_id=p.id
 where p.id<>v_uid and p.is_banned=false and p.telegram_id is not null and p.show_public_profile=true
 and (strpos(lower(coalesce(p.username,'')),v_query)>0 or strpos(lower(coalesce(p.display_name,'')),v_query)>0 or strpos(lower(coalesce(p.telegram_username,'')),v_query)>0)
 group by p.id order by case when lower(p.username)=v_query then 0 when lower(coalesce(p.telegram_username,''))=v_query then 1 else 2 end,p.created_at desc
 limit greatest(1,least(coalesce(p_limit,15),30));
end;
$$;
revoke all on function public.search_flamexbot_profiles(text,integer) from public,anon;
grant execute on function public.search_flamexbot_profiles(text,integer) to authenticated;

create or replace function private.notify_flamexbot_friend_request()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_sender text;
begin
 select coalesce(nullif(p.display_name,''),nullif(p.telegram_username,''),nullif(p.username,''),'Пользователь')
 into v_sender from public.profiles p where p.id=new.sender_id;
 insert into public.notifications(user_id,type,title,body,data)
 values(new.receiver_id,'friend_request','Новая заявка в друзья',v_sender||' отправил(а) тебе заявку в друзья.',
  jsonb_build_object('friend_request_id',new.id,'sender_profile_id',new.sender_id));
 return new;
end;$$;
drop trigger if exists flamexbot_friend_request_notification on public.friend_requests;
create trigger flamexbot_friend_request_notification after insert on public.friend_requests
for each row when(new.status='pending') execute function private.notify_flamexbot_friend_request();

create or replace function private.notify_flamexbot_friend_request_response()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_receiver text;v_title text;v_body text;
begin
 if old.status<>'pending' or new.status not in ('accepted','rejected') then return new; end if;
 select coalesce(nullif(p.display_name,''),nullif(p.telegram_username,''),nullif(p.username,''),'Пользователь')
 into v_receiver from public.profiles p where p.id=new.receiver_id;
 v_title:=case when new.status='accepted' then 'Заявка принята' else 'Заявка отклонена' end;
 v_body:=case when new.status='accepted' then v_receiver||' принял(а) твою заявку. Теперь вы друзья.' else v_receiver||' отклонил(а) твою заявку.' end;
 insert into public.notifications(user_id,type,title,body,data) values(new.sender_id,'friend_request_response',v_title,v_body,
  jsonb_build_object('friend_request_id',new.id,'friend_profile_id',new.receiver_id,'status',new.status));
 if new.status='accepted' then
  insert into public.notifications(user_id,type,title,body,data) values(new.receiver_id,'friend_added','Вы теперь друзья',
   'Заявка принята. Дружба с пользователем подтверждена.',jsonb_build_object('friend_request_id',new.id,'friend_profile_id',new.sender_id,'status','accepted'));
 end if;
 return new;
end;$$;
drop trigger if exists flamexbot_friend_request_response_notification on public.friend_requests;
create trigger flamexbot_friend_request_response_notification after update of status on public.friend_requests
for each row execute function private.notify_flamexbot_friend_request_response();

create or replace function public.remove_flamexbot_friend(p_friend_id uuid)
returns boolean language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=auth.uid();v_low uuid;v_high uuid;
begin
 if v_uid is null or not public.is_flamexbot_user_active() then raise exception 'Account is not active'; end if;
 if p_friend_id is null or p_friend_id=v_uid then raise exception 'Invalid friend'; end if;
 v_low:=least(v_uid,p_friend_id);v_high:=greatest(v_uid,p_friend_id);
 perform pg_advisory_xact_lock(hashtextextended(v_low::text||':'||v_high::text,0));
 delete from public.friendships where user_low=v_low and user_high=v_high;
 if not found then raise exception 'Вы не состоите в друзьях'; end if;
 delete from public.streaks where user_low=v_low and user_high=v_high;
 insert into public.notifications(user_id,type,title,body,data) values
 (v_uid,'friend_removed','Друг удалён','Пользователь удалён из списка друзей.',jsonb_build_object('friend_profile_id',p_friend_id)),
 (p_friend_id,'friend_removed','Связь друзей удалена','Пользователь удалил тебя из списка друзей.',jsonb_build_object('friend_profile_id',v_uid));
 return true;
end;$$;
revoke all on function public.remove_flamexbot_friend(uuid) from public,anon;
grant execute on function public.remove_flamexbot_friend(uuid) to authenticated;

create or replace function public.get_flamexbot_2026_recap()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare
 v_uid uuid:=auth.uid();
 v_start timestamptz:=timestamp '2026-01-01 00:00:00' at time zone 'Europe/Moscow';
 v_end timestamptz:=timestamp '2027-01-01 00:00:00' at time zone 'Europe/Moscow';
 v_sent bigint:=0;v_received bigint:=0;v_active bigint:=0;v_tasks bigint:=0;v_achievements bigint:=0;
 v_spins bigint:=0;v_friends bigint:=0;v_stickers bigint:=0;v_streak integer:=0;v_coverage timestamptz;v_months jsonb:='[]'::jsonb;
begin
 if v_uid is null or not public.is_flamexbot_user_active() then raise exception 'Authentication required'; end if;
 select count(*) into v_sent from public.flamexbot_business_messages m join public.flamexbot_business_chats c on c.id=m.business_chat_id
 where c.profile_id=v_uid and m.direction='outbound' and m.created_at>=v_start and m.created_at<v_end;
 select count(*) into v_received from public.flamexbot_business_messages m join public.flamexbot_business_chats c on c.id=m.business_chat_id
 where c.profile_id=v_uid and m.direction='inbound' and m.created_at>=v_start and m.created_at<v_end;
 select count(distinct (m.created_at at time zone 'Europe/Moscow')::date) into v_active
 from public.flamexbot_business_messages m join public.flamexbot_business_chats c on c.id=m.business_chat_id
 where c.profile_id=v_uid and m.direction='outbound' and m.created_at>=v_start and m.created_at<v_end;
 select count(*) into v_tasks from public.flamexbot_daily_task_claims t where t.user_id=v_uid
 and (t.task_date::timestamp at time zone 'Europe/Moscow')>=v_start and (t.task_date::timestamp at time zone 'Europe/Moscow')<v_end;
 select count(*) into v_achievements from public.user_achievements a where a.user_id=v_uid and a.earned_at>=v_start and a.earned_at<v_end;
 select count(*) into v_spins from public.flamexbot_wheel_spin_requests r where r.user_id=v_uid and r.created_at>=v_start and r.created_at<v_end;
 select count(*) into v_friends from public.flamexbot_activity a where a.user_id=v_uid and a.event_type='friend_added' and a.created_at>=v_start and a.created_at<v_end;
 select count(*) into v_stickers from public.flamexbot_group_sticker_files f where f.added_by_profile_id=v_uid and f.created_at>=v_start and f.created_at<v_end;
 select coalesce(max(s.best_days),0) into v_streak from public.streaks s where s.user_low=v_uid or s.user_high=v_uid;
 select min(m.created_at) into v_coverage from public.flamexbot_business_messages m join public.flamexbot_business_chats c on c.id=m.business_chat_id
 where c.profile_id=v_uid and m.direction='outbound' and m.created_at<v_end;
 select coalesce(jsonb_agg(jsonb_build_object('month',mth,'sent',cnt) order by mth),'[]'::jsonb) into v_months
 from (select date_trunc('month',m.created_at at time zone 'Europe/Moscow') mth,count(*) cnt
  from public.flamexbot_business_messages m join public.flamexbot_business_chats c on c.id=m.business_chat_id
  where c.profile_id=v_uid and m.direction='outbound' and m.created_at>=v_start and m.created_at<v_end group by 1) q;
 return jsonb_build_object('period_start','2026-01-01','period_end','2026-12-31','timezone','Europe/Moscow',
  'coverage_start',v_coverage,'history_complete',false,'messages_sent',v_sent,'messages_received',v_received,
  'active_days',v_active,'daily_tasks_completed',v_tasks,'achievements_earned',v_achievements,'wheel_spins',v_spins,
  'friends_added',v_friends,'group_stickers_added',v_stickers,'best_streak_days',v_streak,'messages_by_month',v_months,
  'commands_used',null,'personal_stickers_created',null,'quotes_created',null,
  'notes',jsonb_build_array('Статистика сообщений основана только на сохранённых Telegram Business-событиях FLAMEXBOT.',
   'История проекта не покрывает весь 2026 год; значения нельзя считать полной годовой статистикой.',
   'Команды, личные стикеры и цитаты не подсчитываются без персональных журналов соответствующих событий.'));
end;$$;
revoke all on function public.get_flamexbot_2026_recap() from public,anon;
grant execute on function public.get_flamexbot_2026_recap() to authenticated;
