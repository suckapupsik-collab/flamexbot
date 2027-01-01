create or replace function public.get_flamexbot_public_donors()
returns table(display_name text, avatar_url text, total_stars integer)
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_flamexbot_user_active() then raise exception 'Authentication required'; end if;
  return query
    select coalesce(nullif(btrim(p.display_name),''),p.username,'Пользователь')::text,
      coalesce(p.avatar_url,p.telegram_photo_url)::text,
      sum(d.stars_amount)::integer
    from public.flamexbot_donation_preferences pref
    join public.profiles p on p.id=pref.user_id
    join public.flamexbot_donations d on d.user_id=p.id and d.status='paid'
    where pref.allow_public_name=true and p.show_public_profile=true and p.is_banned=false
    group by p.id,p.display_name,p.username,p.avatar_url,p.telegram_photo_url
    order by sum(d.stars_amount) desc, max(d.paid_at) desc
    limit 20;
end;
$$;
revoke all on function public.get_flamexbot_public_donors() from public, anon;
grant execute on function public.get_flamexbot_public_donors() to authenticated;
