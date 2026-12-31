-- Move existing production SQL authorization checks to the private owner configuration.
create or replace function public.flamexbot_is_current_user_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select private.is_flamexbot_owner(auth.uid());
$function$;
revoke all on function public.flamexbot_is_current_user_owner() from public,anon;
grant execute on function public.flamexbot_is_current_user_owner() to authenticated,service_role;

do $migration$
declare
  v_owner_telegram text;
  v_owner_profile uuid;
  v_function record;
  v_definition text;
  v_pattern text;
begin
  select setting_value into v_owner_telegram
  from private.flamexbot_security_config
  where setting_key='owner_telegram_id';
  v_owner_profile:=private.get_flamexbot_owner_profile_id();
  if v_owner_telegram is null or v_owner_profile is null then
    raise exception 'FLAMEXBOT private owner configuration is not provisioned';
  end if;

  for v_function in
    select p.oid,n.nspname,p.proname,pg_get_functiondef(p.oid) as definition
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private')
      and p.prokind='f'
      and (
        pg_get_functiondef(p.oid) like '%'||v_owner_telegram||'%'
        or pg_get_functiondef(p.oid) like '%'||v_owner_profile::text||'%'
      )
  loop
    v_definition:=v_function.definition;

    -- Replace negative coalesce checks first so their meaning remains boolean.
    v_pattern:=$re$coalesce\(\s*([A-Za-z_][A-Za-z_0-9]*)\.telegram_id\s*,\s*''\s*\)\s*<>\s*$re$||quote_literal(v_owner_telegram)||$re$(::text)?$re$;
    v_definition:=regexp_replace(
      v_definition,v_pattern,
      'not private.is_flamexbot_owner(\1.id)','gi'
    );

    -- Any aliased profile.telegram_id equality becomes the protected boolean helper.
    v_pattern:=$re$([A-Za-z_][A-Za-z_0-9]*)\.telegram_id\s*=\s*$re$||quote_literal(v_owner_telegram)||$re$(::text)?$re$;
    v_definition:=regexp_replace(
      v_definition,v_pattern,
      'private.is_flamexbot_owner(\1.id)','gi'
    );

    -- Direct UUID comparisons/initializers resolve through the server-private owner lookup.
    v_definition:=replace(v_definition,quote_literal(v_owner_profile::text)||'::uuid','private.get_flamexbot_owner_profile_id()');
    v_definition:=replace(v_definition,quote_literal(v_owner_profile::text),'private.get_flamexbot_owner_profile_id()');

    -- Trigger function reads protected config from its definer context, not the profile editor.
    if v_function.nspname='private' and v_function.proname='guard_profile_moderation_fields' then
      v_definition:=replace(v_definition,
        E'LANGUAGE plpgsql\n SET search_path TO',
        E'LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO');
    end if;

    -- This helper is called from RLS and user-scoped functions; it must execute with its owner privileges.
    if v_function.nspname='public' and v_function.proname='is_flamexbot_admin' then
      v_definition:=replace(v_definition,
        E'LANGUAGE sql\n STABLE\n SET search_path TO',
        E'LANGUAGE sql\n STABLE\n SECURITY DEFINER\n SET search_path TO');
    end if;

    execute v_definition;
  end loop;
end
$migration$;

drop policy if exists flamexbot_season_events_read on public.flamexbot_season_events;
create policy flamexbot_season_events_read
on public.flamexbot_season_events
for select to authenticated
using (is_active or public.flamexbot_is_current_user_owner());

drop policy if exists flamexbot_season_events_founder_insert on public.flamexbot_season_events;
create policy flamexbot_season_events_founder_insert
on public.flamexbot_season_events
for insert to authenticated
with check (public.flamexbot_is_current_user_owner() and created_by=auth.uid());

drop policy if exists flamexbot_season_events_founder_update on public.flamexbot_season_events;
create policy flamexbot_season_events_founder_update
on public.flamexbot_season_events
for update to authenticated
using (public.flamexbot_is_current_user_owner())
with check (public.flamexbot_is_current_user_owner());

drop policy if exists flamexbot_season_events_founder_delete on public.flamexbot_season_events;
create policy flamexbot_season_events_founder_delete
on public.flamexbot_season_events
for delete to authenticated
using (public.flamexbot_is_current_user_owner());

-- Fail the migration instead of silently leaving an owner identifier in an active SQL function.
do $verify$
begin
  if exists(
    select 1
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.prokind='f'
      and (
        pg_get_functiondef(p.oid) like '%'||(select setting_value from private.flamexbot_security_config where setting_key='owner_telegram_id')||'%'
        or pg_get_functiondef(p.oid) like '%'||private.get_flamexbot_owner_profile_id()::text||'%'
      )
  ) then
    raise exception 'One or more SQL functions still contain the protected owner identifier';
  end if;
end
$verify$;
