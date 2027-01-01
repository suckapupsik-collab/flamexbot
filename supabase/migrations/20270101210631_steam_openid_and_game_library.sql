create table if not exists public.flamexbot_steam_link_sessions (
  state uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  consumed_at timestamptz
);
create index if not exists flamexbot_steam_link_sessions_expiry_idx
  on public.flamexbot_steam_link_sessions(expires_at);
create table if not exists public.flamexbot_steam_accounts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  steam_id text not null unique check (steam_id ~ '^[0-9]{17}$'),
  persona_name text, avatar_url text, profile_url text,
  visibility_state text not null default 'unknown' check (visibility_state in ('public','private','unknown')),
  game_count integer not null default 0 check (game_count >= 0),
  owned_games jsonb not null default '[]'::jsonb check (jsonb_typeof(owned_games) = 'array'),
  linked_at timestamptz not null default now(), last_synced_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.flamexbot_steam_link_sessions enable row level security;
alter table public.flamexbot_steam_accounts enable row level security;
revoke all on public.flamexbot_steam_link_sessions from public, anon, authenticated;
revoke insert, update, delete on public.flamexbot_steam_accounts from anon, authenticated;
grant select on public.flamexbot_steam_accounts to authenticated;
drop policy if exists "Users view own Steam account" on public.flamexbot_steam_accounts;
create policy "Users view own Steam account" on public.flamexbot_steam_accounts
  for select to authenticated using (user_id = (select auth.uid()) and is_flamexbot_user_active());
create or replace function public.consume_flamexbot_steam_link_session(p_state uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_user_id uuid;
begin
  update public.flamexbot_steam_link_sessions set consumed_at=now()
    where state=p_state and consumed_at is null and expires_at > now()
    returning user_id into v_user_id;
  return v_user_id;
end;
$$;
revoke all on function public.consume_flamexbot_steam_link_session(uuid) from public, anon, authenticated;
grant execute on function public.consume_flamexbot_steam_link_session(uuid) to service_role;
