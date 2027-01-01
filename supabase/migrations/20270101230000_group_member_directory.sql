create table if not exists public.flamexbot_group_members (
  group_id uuid not null references public.flamexbot_managed_groups(id) on delete cascade,
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{5,20}$'),
  username text,
  first_name text,
  last_name text,
  message_count integer not null default 1 check (message_count >= 1),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (group_id,telegram_user_id)
);
create index if not exists flamexbot_group_members_search_idx on public.flamexbot_group_members(group_id,last_seen_at desc);
alter table public.flamexbot_group_members enable row level security;
drop policy if exists flamexbot_group_members_owner_read on public.flamexbot_group_members;
create policy flamexbot_group_members_owner_read on public.flamexbot_group_members
for select to authenticated using (exists(select 1 from public.flamexbot_managed_groups g where g.id=group_id and g.owner_profile_id=auth.uid()));
revoke all on public.flamexbot_group_members from anon, authenticated;

create or replace function public.record_flamexbot_group_member(
  p_group_id uuid,p_telegram_user_id text,p_username text,p_first_name text,p_last_name text
)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if p_telegram_user_id !~ '^[0-9]{5,20}$' then raise exception 'invalid telegram user id'; end if;
  insert into public.flamexbot_group_members(group_id,telegram_user_id,username,first_name,last_name,message_count,first_seen_at,last_seen_at)
  values(p_group_id,p_telegram_user_id,p_username,p_first_name,p_last_name,1,now(),now())
  on conflict(group_id,telegram_user_id) do update set
    username=excluded.username,first_name=excluded.first_name,last_name=excluded.last_name,
    message_count=public.flamexbot_group_members.message_count+1,last_seen_at=now();
end;
$$;
revoke all on function public.record_flamexbot_group_member(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.record_flamexbot_group_member(uuid,text,text,text,text) to service_role;
