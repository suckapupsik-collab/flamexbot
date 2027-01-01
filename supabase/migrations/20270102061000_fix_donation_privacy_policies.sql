-- Split donation privacy policies by operation to avoid duplicate permissive SELECT policies.
drop policy if exists "Users manage own donation privacy" on public.flamexbot_donation_preferences;
drop policy if exists "Users update own donation privacy" on public.flamexbot_donation_preferences;
drop policy if exists "Users read own donation privacy" on public.flamexbot_donation_preferences;
drop policy if exists "Users insert own donation privacy" on public.flamexbot_donation_preferences;
create policy "Users read own donation privacy" on public.flamexbot_donation_preferences
  for select to authenticated using (user_id = (select auth.uid()) and is_flamexbot_user_active());
create policy "Users insert own donation privacy" on public.flamexbot_donation_preferences
  for insert to authenticated with check (user_id = (select auth.uid()) and is_flamexbot_user_active());
create policy "Users update own donation privacy" on public.flamexbot_donation_preferences
  for update to authenticated using (user_id = (select auth.uid()) and is_flamexbot_user_active())
  with check (user_id = (select auth.uid()) and is_flamexbot_user_active());