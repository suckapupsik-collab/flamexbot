create or replace function public.flamexbot_owner_identity_for_service_role()
returns table(telegram_id text,profile_id uuid)
language sql stable security definer set search_path=''
as $$
 select p.telegram_id::text,p.id
 from public.profiles p
 join private.flamexbot_security_config c on c.setting_key='owner_telegram_id'
 where p.telegram_id=c.setting_value
 limit 1
$$;
revoke all on function public.flamexbot_owner_identity_for_service_role() from public,anon,authenticated;
grant execute on function public.flamexbot_owner_identity_for_service_role() to service_role;
