create table if not exists public.flamexbot_quote_requests (
  guest_query_id text primary key check (char_length(guest_query_id) between 1 and 256),
  update_id bigint unique,
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{5,20}$'),
  source_chat_id text,
  source_message_id bigint,
  status text not null default 'processing'
    check (status in ('processing', 'published', 'error')),
  sticker_set_name text,
  sticker_file_id text,
  result_message_id bigint,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists flamexbot_quote_requests_user_created_idx
  on public.flamexbot_quote_requests (telegram_user_id, created_at desc);

create table if not exists public.flamexbot_quote_pack_locks (
  telegram_user_id text primary key check (telegram_user_id ~ '^[0-9]{5,20}$'),
  lock_token uuid not null,
  locked_until timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table public.flamexbot_quote_requests enable row level security;
alter table public.flamexbot_quote_pack_locks enable row level security;
revoke all on public.flamexbot_quote_requests from public, anon, authenticated;
revoke all on public.flamexbot_quote_pack_locks from public, anon, authenticated;
grant all on public.flamexbot_quote_requests to service_role;
grant all on public.flamexbot_quote_pack_locks to service_role;

create or replace function public.try_acquire_flamexbot_quote_pack_lock(
  p_telegram_user_id text,
  p_lock_token uuid,
  p_ttl_seconds integer default 45
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_telegram_user_id !~ '^[0-9]{5,20}$' then
    raise exception 'Invalid Telegram user id';
  end if;
  if p_ttl_seconds < 10 or p_ttl_seconds > 120 then
    raise exception 'Invalid lock TTL';
  end if;

  insert into public.flamexbot_quote_pack_locks (
    telegram_user_id, lock_token, locked_until, updated_at
  )
  values (
    p_telegram_user_id, p_lock_token,
    clock_timestamp() + make_interval(secs => p_ttl_seconds),
    clock_timestamp()
  )
  on conflict (telegram_user_id) do update
    set lock_token = excluded.lock_token,
        locked_until = excluded.locked_until,
        updated_at = excluded.updated_at
    where public.flamexbot_quote_pack_locks.locked_until <= clock_timestamp()
       or public.flamexbot_quote_pack_locks.lock_token = p_lock_token;

  return found;
end;
$$;

create or replace function public.release_flamexbot_quote_pack_lock(
  p_telegram_user_id text,
  p_lock_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  released boolean;
begin
  delete from public.flamexbot_quote_pack_locks
   where telegram_user_id = p_telegram_user_id
     and lock_token = p_lock_token;
  released := found;
  return released;
end;
$$;

revoke all on function public.try_acquire_flamexbot_quote_pack_lock(text, uuid, integer) from public, anon, authenticated;
revoke all on function public.release_flamexbot_quote_pack_lock(text, uuid) from public, anon, authenticated;
grant execute on function public.try_acquire_flamexbot_quote_pack_lock(text, uuid, integer) to service_role;
grant execute on function public.release_flamexbot_quote_pack_lock(text, uuid) to service_role;
