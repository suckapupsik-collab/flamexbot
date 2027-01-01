create table if not exists public.flamexbot_group_raid_members (
  group_id uuid not null references public.flamexbot_managed_groups(id) on delete cascade,
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{5,20}$'),
  joined_at timestamptz not null default now(),
  restricted_until timestamptz,
  primary key (group_id, telegram_user_id)
);
create index if not exists flamexbot_group_raid_members_recent_idx
  on public.flamexbot_group_raid_members(group_id, joined_at desc);
alter table public.flamexbot_group_raid_members enable row level security;
revoke all on public.flamexbot_group_raid_members from anon, authenticated;
grant select, insert, update, delete on public.flamexbot_group_raid_members to service_role;
