create table if not exists public.flamexbot_group_sticker_workspaces (
  id uuid primary key default gen_random_uuid(),
  chat_instance text not null unique check (char_length(chat_instance) between 1 and 128),
  chat_type text not null check (chat_type in ('group','supergroup')),
  title text not null default 'Групповой стикер-пак' check (char_length(title) between 1 and 80),
  created_by_profile_id uuid not null references public.profiles(id) on delete restrict,
  created_by_telegram_id text not null check (created_by_telegram_id ~ '^[0-9]{5,20}$'),
  owner_profile_id uuid references public.profiles(id) on delete set null,
  owner_telegram_id text check (owner_telegram_id is null or owner_telegram_id ~ '^[0-9]{5,20}$'),
  sticker_set_name text unique,
  expected_title text check (expected_title is null or char_length(expected_title) between 1 and 64),
  pack_status text not null default 'none' check (pack_status in ('none','creating','active','error')),
  members_can_add boolean not null default true,
  members_can_delete boolean not null default false,
  members_can_invite boolean not null default true,
  revision bigint not null default 1,
  last_activity_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists flamexbot_group_sticker_workspaces_activity_idx
  on public.flamexbot_group_sticker_workspaces (last_activity_at desc);

create table if not exists public.flamexbot_group_sticker_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.flamexbot_group_sticker_workspaces(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{5,20}$'),
  role text not null default 'participant' check (role in ('creator','owner','editor','participant')),
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (workspace_id, telegram_user_id),
  unique (workspace_id, profile_id)
);

create index if not exists flamexbot_group_sticker_members_profile_idx
  on public.flamexbot_group_sticker_members (profile_id, last_seen_at desc);

create table if not exists public.flamexbot_group_sticker_history (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.flamexbot_group_sticker_workspaces(id) on delete cascade,
  actor_profile_id uuid references public.profiles(id) on delete set null,
  actor_telegram_user_id text not null check (actor_telegram_user_id ~ '^[0-9]{5,20}$'),
  action text not null check (action in ('workspace_created','pack_created','sticker_added','sticker_removed','sticker_moved','settings_changed','role_changed')),
  sticker_file_unique_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists flamexbot_group_sticker_history_workspace_idx
  on public.flamexbot_group_sticker_history (workspace_id, created_at desc);

create table if not exists public.flamexbot_group_sticker_files (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.flamexbot_group_sticker_workspaces(id) on delete cascade,
  added_by_profile_id uuid references public.profiles(id) on delete set null,
  added_by_telegram_user_id text not null check (added_by_telegram_user_id ~ '^[0-9]{5,20}$'),
  file_sha256 text not null check (file_sha256 ~ '^[a-f0-9]{64}$'),
  sticker_file_id text not null,
  sticker_file_unique_id text not null,
  emoji_list jsonb not null default '["✨"]'::jsonb,
  keywords text[] not null default '{}',
  position integer not null default 0,
  created_at timestamptz not null default now(),
  unique (workspace_id, file_sha256),
  unique (workspace_id, sticker_file_unique_id)
);

create index if not exists flamexbot_group_sticker_files_position_idx
  on public.flamexbot_group_sticker_files (workspace_id, position);

alter table public.flamexbot_group_sticker_workspaces enable row level security;
alter table public.flamexbot_group_sticker_members enable row level security;
alter table public.flamexbot_group_sticker_history enable row level security;
alter table public.flamexbot_group_sticker_files enable row level security;
revoke all on public.flamexbot_group_sticker_workspaces from public, anon, authenticated;
revoke all on public.flamexbot_group_sticker_members from public, anon, authenticated;
revoke all on public.flamexbot_group_sticker_history from public, anon, authenticated;
revoke all on public.flamexbot_group_sticker_files from public, anon, authenticated;
grant all on public.flamexbot_group_sticker_workspaces to service_role;
grant all on public.flamexbot_group_sticker_members to service_role;
grant all on public.flamexbot_group_sticker_history to service_role;
grant all on public.flamexbot_group_sticker_files to service_role;

create or replace function public.flamexbot_new_year_event_status()
returns jsonb
language sql
stable
set search_path = public
as $$
  with event_window as (
    select
      timestamp '2026-12-31 00:00:00' at time zone 'Europe/Amsterdam' as starts_at,
      timestamp '2027-01-04 00:00:00' at time zone 'Europe/Amsterdam' as ends_at,
      statement_timestamp() as server_now
  )
  select jsonb_build_object(
    'id', 'new-year-2027',
    'title', 'New Year 2027',
    'timezone', 'Europe/Amsterdam',
    'starts_at', starts_at,
    'ends_at', ends_at,
    'server_now', server_now,
    'active', server_now >= starts_at and server_now < ends_at
  )
  from event_window;
$$;

revoke all on function public.flamexbot_new_year_event_status() from public;
grant execute on function public.flamexbot_new_year_event_status() to anon, authenticated, service_role;

create or replace function public.reserve_flamexbot_group_sticker_pack(
  p_workspace_id uuid,
  p_sticker_set_name text,
  p_owner_profile_id uuid,
  p_owner_telegram_id text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_sticker_set_name !~ '^[a-z0-9_]{1,48}_by_flamexgame$'
     or p_owner_telegram_id !~ '^[0-9]{5,20}$' then
    raise exception 'Invalid sticker pack reservation';
  end if;
  update public.flamexbot_group_sticker_workspaces
  set sticker_set_name = p_sticker_set_name,
      owner_profile_id = p_owner_profile_id,
      owner_telegram_id = p_owner_telegram_id,
      pack_status = 'creating',
      last_error = null,
      updated_at = now()
  where id = p_workspace_id
    and sticker_set_name is null
    and pack_status in ('none','error');
  return found;
end;
$$;

revoke all on function public.reserve_flamexbot_group_sticker_pack(uuid,text,uuid,text) from public, anon, authenticated;
grant execute on function public.reserve_flamexbot_group_sticker_pack(uuid,text,uuid,text) to service_role;
