alter table public.flamexbot_group_sticker_workspaces
  add column if not exists pack_operation_token uuid,
  add column if not exists pack_operation_until timestamptz;

create or replace function public.try_acquire_flamexbot_group_pack_lock(
  p_workspace_id uuid,
  p_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.flamexbot_group_sticker_workspaces
  set pack_operation_token = p_token,
      pack_operation_until = now() + interval '90 seconds'
  where id = p_workspace_id
    and (pack_operation_until is null or pack_operation_until <= now());
  return found;
end;
$$;

create or replace function public.release_flamexbot_group_pack_lock(
  p_workspace_id uuid,
  p_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.flamexbot_group_sticker_workspaces
  set pack_operation_token = null,
      pack_operation_until = null
  where id = p_workspace_id
    and pack_operation_token = p_token;
  return found;
end;
$$;

revoke all on function public.try_acquire_flamexbot_group_pack_lock(uuid,uuid) from public, anon, authenticated;
revoke all on function public.release_flamexbot_group_pack_lock(uuid,uuid) from public, anon, authenticated;
grant execute on function public.try_acquire_flamexbot_group_pack_lock(uuid,uuid) to service_role;
grant execute on function public.release_flamexbot_group_pack_lock(uuid,uuid) to service_role;
