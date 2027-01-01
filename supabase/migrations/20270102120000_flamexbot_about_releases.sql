create table if not exists public.flamexbot_releases (
  id uuid primary key default gen_random_uuid(),
  version text not null unique check (version ~ '^v?[0-9]+\.[0-9]+\.[0-9]+([+-][A-Za-z0-9.-]+)?$'),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  summary text not null check (char_length(btrim(summary)) between 1 and 1000),
  new_features jsonb not null default '[]'::jsonb check (jsonb_typeof(new_features)='array'),
  fixes jsonb not null default '[]'::jsonb check (jsonb_typeof(fixes)='array'),
  improvements jsonb not null default '[]'::jsonb check (jsonb_typeof(improvements)='array'),
  security_changes jsonb not null default '[]'::jsonb check (jsonb_typeof(security_changes)='array'),
  design_changes jsonb not null default '[]'::jsonb check (jsonb_typeof(design_changes)='array'),
  release_notes text not null check (char_length(btrim(release_notes)) between 1 and 4096),
  publication_status text not null default 'draft' check (publication_status in ('draft','publishing','published','failed')),
  published_at timestamptz, telegram_message_id bigint, telegram_url text, publication_error text,
  auto_publish boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists flamexbot_releases_public_idx on public.flamexbot_releases(published_at desc) where publication_status='published';
alter table public.flamexbot_releases enable row level security;
revoke all on public.flamexbot_releases from anon, authenticated;
grant select on public.flamexbot_releases to anon, authenticated;
drop policy if exists "Public can read published FLAMEXBOT releases" on public.flamexbot_releases;
create policy "Public can read published FLAMEXBOT releases" on public.flamexbot_releases for select to anon,authenticated using (publication_status='published');

create or replace function public.admin_create_flamexbot_release(
 p_version text,p_title text,p_summary text,p_new_features jsonb default '[]'::jsonb,
 p_fixes jsonb default '[]'::jsonb,p_improvements jsonb default '[]'::jsonb,
 p_security_changes jsonb default '[]'::jsonb,p_design_changes jsonb default '[]'::jsonb,
 p_release_notes text default '',p_auto_publish boolean default false
) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid;
begin
 if auth.uid() is null or not public.flamexbot_is_current_user_owner() then raise exception 'Owner access required'; end if;
 if p_version !~ '^v?[0-9]+\.[0-9]+\.[0-9]+([+-][A-Za-z0-9.-]+)?$' then raise exception 'Invalid release version'; end if;
 insert into public.flamexbot_releases(version,title,summary,new_features,fixes,improvements,security_changes,design_changes,release_notes,auto_publish,created_by)
 values(btrim(p_version),btrim(p_title),btrim(p_summary),coalesce(p_new_features,'[]'),coalesce(p_fixes,'[]'),coalesce(p_improvements,'[]'),coalesce(p_security_changes,'[]'),coalesce(p_design_changes,'[]'),btrim(p_release_notes),coalesce(p_auto_publish,false),auth.uid())
 returning id into v_id;
 return v_id;
end $$;
revoke all on function public.admin_create_flamexbot_release(text,text,text,jsonb,jsonb,jsonb,jsonb,jsonb,text,boolean) from public,anon;
grant execute on function public.admin_create_flamexbot_release(text,text,text,jsonb,jsonb,jsonb,jsonb,jsonb,text,boolean) to authenticated;

create or replace function public.admin_list_flamexbot_releases()
returns setof public.flamexbot_releases language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.uid() is null or not public.flamexbot_is_current_user_owner() then raise exception 'Owner access required'; end if;
 return query select * from public.flamexbot_releases order by created_at desc limit 100;
end $$;
revoke all on function public.admin_list_flamexbot_releases() from public,anon;
grant execute on function public.admin_list_flamexbot_releases() to authenticated;

create or replace function public.get_flamexbot_public_releases()
returns setof public.flamexbot_releases language sql stable security definer set search_path=public,pg_temp as $$
 select * from public.flamexbot_releases where publication_status='published' order by published_at desc limit 50
$$;
revoke all on function public.get_flamexbot_public_releases() from public;
grant execute on function public.get_flamexbot_public_releases() to anon,authenticated;

create or replace function public.admin_claim_flamexbot_release(p_id uuid)
returns setof public.flamexbot_releases language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.uid() is null or not public.flamexbot_is_current_user_owner() then raise exception 'Owner access required'; end if;
 return query update public.flamexbot_releases set publication_status='publishing',publication_error=null,updated_at=now()
 where id=p_id and publication_status in ('draft','failed') returning *;
end $$;
revoke all on function public.admin_claim_flamexbot_release(uuid) from public,anon;
grant execute on function public.admin_claim_flamexbot_release(uuid) to authenticated;

create or replace function public.admin_finish_flamexbot_release(
 p_id uuid,p_success boolean,p_message_id bigint default null,p_telegram_url text default null,p_error text default null
) returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare v_count integer;
begin
 if auth.uid() is null or not public.flamexbot_is_current_user_owner() then raise exception 'Owner access required'; end if;
 update public.flamexbot_releases set publication_status=case when p_success then 'published' else 'failed' end,
 published_at=case when p_success then now() else null end,telegram_message_id=case when p_success then p_message_id else null end,
 telegram_url=case when p_success then p_telegram_url else null end,publication_error=case when p_success then null else left(coalesce(p_error,'Telegram publication failed'),500) end,updated_at=now()
 where id=p_id and publication_status='publishing';
 get diagnostics v_count=row_count;
 return v_count=1;
end $$;
revoke all on function public.admin_finish_flamexbot_release(uuid,boolean,bigint,text,text) from public,anon;
grant execute on function public.admin_finish_flamexbot_release(uuid,boolean,bigint,text,text) to authenticated;

create or replace function public.get_flamexbot_owner_public_card()
returns table(display_name text,username text,avatar_url text)
language sql stable security definer set search_path=public,private,pg_temp as $$
 select coalesce(p.display_name,p.username,'Разработчик'),p.telegram_username,coalesce(p.telegram_photo_url,p.avatar_url)
 from public.profiles p join private.flamexbot_security_config c on c.setting_key='owner_telegram_id'
 where p.telegram_id=c.setting_value limit 1
$$;
revoke all on function public.get_flamexbot_owner_public_card() from public;
grant execute on function public.get_flamexbot_owner_public_card() to anon,authenticated;
