revoke all on public.flamexbot_donations from anon, authenticated;
revoke all on public.flamexbot_donation_titles from anon, authenticated;
revoke all on public.flamexbot_user_donation_titles from anon, authenticated;
revoke all on public.flamexbot_donation_preferences from anon, authenticated;
grant select on public.flamexbot_donations, public.flamexbot_donation_titles, public.flamexbot_user_donation_titles to authenticated;
grant select, insert, update on public.flamexbot_donation_preferences to authenticated;
revoke all on public.flamexbot_steam_accounts from anon, authenticated;
grant select on public.flamexbot_steam_accounts to authenticated;
revoke all on public.flamexbot_steam_link_sessions from anon, authenticated;
