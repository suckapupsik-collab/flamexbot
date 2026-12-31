-- One result per Username Finder request, with history that excludes previously checked candidates.
alter table public.flamexbot_username_searches
  add column if not exists selected_username text,
  add column if not exists result_status text,
  add column if not exists methods jsonb not null default '[]'::jsonb,
  add column if not exists error_code text,
  add column if not exists attempt_count integer not null default 0 check (attempt_count between 0 and 5);

create table if not exists public.flamexbot_username_result_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  search_id uuid references public.flamexbot_username_searches(id) on delete set null,
  username text not null check (username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
  status text not null check (status in ('free','occupied','fragment','unavailable','invalid','error')),
  quality_score integer not null default 0 check (quality_score between 0 and 100),
  methods jsonb not null default '[]'::jsonb,
  error_code text,
  checked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(user_id,username)
);
create index if not exists flamexbot_username_result_history_user_recent_idx
  on public.flamexbot_username_result_history(user_id,created_at desc);
alter table public.flamexbot_username_result_history enable row level security;
drop policy if exists flamexbot_username_result_history_select_own on public.flamexbot_username_result_history;
create policy flamexbot_username_result_history_select_own
  on public.flamexbot_username_result_history for select to authenticated using (user_id=auth.uid());
revoke all on public.flamexbot_username_result_history from public,anon,authenticated;
grant select on public.flamexbot_username_result_history to authenticated;
grant all on public.flamexbot_username_result_history to service_role;
grant all on public.flamexbot_username_searches to service_role;

create table if not exists public.flamexbot_username_check_buckets (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  window_started_at timestamptz not null default statement_timestamp(),
  request_count integer not null default 0 check(request_count>=0)
);
alter table public.flamexbot_username_check_buckets enable row level security;
revoke all on public.flamexbot_username_check_buckets from public,anon,authenticated;
grant select,insert,update,delete on public.flamexbot_username_check_buckets to service_role;

create or replace function public.claim_flamexbot_username_check_slot(p_limit integer default 10)
returns boolean language plpgsql security definer set search_path=''
as $$
declare v_uid uuid:=auth.uid();v_count integer;v_now timestamptz:=statement_timestamp();v_limit integer:=greatest(1,least(coalesce(p_limit,10),10));
begin
 if v_uid is null or not public.is_flamexbot_user_active() then raise exception 'Active FLAMEXBOT account required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_uid::text,0));
 insert into public.flamexbot_username_check_buckets(user_id,window_started_at,request_count)
 values(v_uid,v_now,1)
 on conflict(user_id) do update set
 window_started_at=case when public.flamexbot_username_check_buckets.window_started_at<=v_now-interval '1 minute' then v_now else public.flamexbot_username_check_buckets.window_started_at end,
 request_count=case when public.flamexbot_username_check_buckets.window_started_at<=v_now-interval '1 minute' then 1 else public.flamexbot_username_check_buckets.request_count+1 end
 returning request_count into v_count;
 return v_count<=v_limit;
end;
$$;
revoke all on function public.claim_flamexbot_username_check_slot(integer) from public,anon;
grant execute on function public.claim_flamexbot_username_check_slot(integer) to authenticated;
