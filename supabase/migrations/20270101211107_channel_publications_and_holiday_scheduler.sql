create table if not exists public.flamexbot_channel_publications (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles(id),
  post_type text not null default 'manual' check (post_type in ('manual','holiday')),
  channel_username text not null default '@flamexbot1' check (channel_username = '@flamexbot1'),
  message_text text not null check (char_length(btrim(message_text)) between 1 and 4096),
  status text not null default 'queued' check (status in ('queued','scheduled','publishing','published','failed','cancelled')),
  scheduled_at timestamptz not null default now(),
  published_at timestamptz,
  telegram_message_id bigint,
  attempts integer not null default 0 check (attempts between 0 and 100),
  claim_token uuid,
  claimed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists flamexbot_channel_publications_due_idx
  on public.flamexbot_channel_publications(status,scheduled_at) where status in ('queued','scheduled');
alter table public.flamexbot_channel_publications enable row level security;
revoke all on public.flamexbot_channel_publications from anon, authenticated;
grant select on public.flamexbot_channel_publications to authenticated;
drop policy if exists "Owner views channel publications" on public.flamexbot_channel_publications;
create policy "Owner views channel publications" on public.flamexbot_channel_publications
  for select to authenticated using (flamexbot_is_current_user_owner());

create or replace function public.admin_create_flamexbot_channel_publication(
  p_post_type text, p_message_text text, p_scheduled_at timestamptz default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_schedule timestamptz := coalesce(p_scheduled_at,now());
  v_type text := coalesce(nullif(btrim(p_post_type),''),'manual');
  v_message text := btrim(coalesce(p_message_text,''));
begin
  if auth.uid() is null or not public.flamexbot_is_current_user_owner() then raise exception 'Owner access required'; end if;
  if v_type not in ('manual','holiday') then raise exception 'Invalid post type'; end if;
  if char_length(v_message) < 1 or char_length(v_message) > 4096 then raise exception 'Message must contain 1 to 4096 characters'; end if;
  if v_schedule < now() - interval '60 seconds' or v_schedule > now() + interval '365 days' then raise exception 'Scheduled time is outside the allowed range'; end if;
  insert into public.flamexbot_channel_publications(created_by,post_type,message_text,status,scheduled_at)
  values(auth.uid(),v_type,v_message,case when v_schedule > now() then 'scheduled' else 'queued' end,v_schedule)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.admin_create_flamexbot_channel_publication(text,text,timestamptz) from public, anon;
grant execute on function public.admin_create_flamexbot_channel_publication(text,text,timestamptz) to authenticated;

create or replace function public.admin_list_flamexbot_channel_publications()
returns setof public.flamexbot_channel_publications
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.flamexbot_is_current_user_owner() then raise exception 'Owner access required'; end if;
  return query select * from public.flamexbot_channel_publications order by coalesce(scheduled_at,created_at) desc limit 100;
end;
$$;
revoke all on function public.admin_list_flamexbot_channel_publications() from public, anon;
grant execute on function public.admin_list_flamexbot_channel_publications() to authenticated;

create or replace function public.admin_cancel_flamexbot_channel_publication(p_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_count integer;
begin
  if auth.uid() is null or not public.flamexbot_is_current_user_owner() then raise exception 'Owner access required'; end if;
  update public.flamexbot_channel_publications set status='cancelled',updated_at=now()
    where id=p_id and status in ('queued','scheduled','failed');
  get diagnostics v_count = row_count;
  return v_count=1;
end;
$$;
revoke all on function public.admin_cancel_flamexbot_channel_publication(uuid) from public, anon;
grant execute on function public.admin_cancel_flamexbot_channel_publication(uuid) to authenticated;

create or replace function public.admin_retry_flamexbot_channel_publication(p_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_count integer;
begin
  if auth.uid() is null or not public.flamexbot_is_current_user_owner() then raise exception 'Owner access required'; end if;
  update public.flamexbot_channel_publications set status='queued',scheduled_at=now(),
    attempts=0,claim_token=null,claimed_at=null,last_error=null,updated_at=now()
    where id=p_id and status='failed';
  get diagnostics v_count = row_count;
  return v_count=1;
end;
$$;
revoke all on function public.admin_retry_flamexbot_channel_publication(uuid) from public, anon;
grant execute on function public.admin_retry_flamexbot_channel_publication(uuid) to authenticated;
