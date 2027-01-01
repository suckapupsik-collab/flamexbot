drop policy if exists flamexbot_group_automation_owner_read on public.flamexbot_group_automation_rules;
create policy flamexbot_group_automation_owner_read on public.flamexbot_group_automation_rules as permissive for select to authenticated using (exists (select 1 from public.flamexbot_managed_groups g where g.id = flamexbot_group_automation_rules.group_id and g.owner_profile_id = (select auth.uid())));

drop policy if exists flamexbot_group_events_owner_read on public.flamexbot_group_events;
create policy flamexbot_group_events_owner_read on public.flamexbot_group_events as permissive for select to authenticated using (exists (select 1 from public.flamexbot_managed_groups g where g.id = flamexbot_group_events.group_id and g.owner_profile_id = (select auth.uid())));

drop policy if exists flamexbot_group_members_owner_read on public.flamexbot_group_members;
create policy flamexbot_group_members_owner_read on public.flamexbot_group_members as permissive for select to authenticated using (exists (select 1 from public.flamexbot_managed_groups g where g.id = flamexbot_group_members.group_id and g.owner_profile_id = (select auth.uid())));

drop policy if exists flamexbot_group_restrictions_owner_read on public.flamexbot_group_restrictions;
create policy flamexbot_group_restrictions_owner_read on public.flamexbot_group_restrictions as permissive for select to authenticated using (exists (select 1 from public.flamexbot_managed_groups g where g.id = flamexbot_group_restrictions.group_id and g.owner_profile_id = (select auth.uid())));

drop policy if exists flamexbot_group_settings_owner_read on public.flamexbot_group_settings;
create policy flamexbot_group_settings_owner_read on public.flamexbot_group_settings as permissive for select to authenticated using (exists (select 1 from public.flamexbot_managed_groups g where g.id = flamexbot_group_settings.group_id and g.owner_profile_id = (select auth.uid())));

drop policy if exists flamexbot_group_warnings_owner_read on public.flamexbot_group_warnings;
create policy flamexbot_group_warnings_owner_read on public.flamexbot_group_warnings as permissive for select to authenticated using (exists (select 1 from public.flamexbot_managed_groups g where g.id = flamexbot_group_warnings.group_id and g.owner_profile_id = (select auth.uid())));

drop policy if exists flamexbot_managed_groups_owner_read on public.flamexbot_managed_groups;
create policy flamexbot_managed_groups_owner_read on public.flamexbot_managed_groups as permissive for select to authenticated using (owner_profile_id = (select auth.uid()));

drop policy if exists flamexbot_personal_auto_reply_rules_owner_read on public.flamexbot_personal_auto_reply_rules;
create policy flamexbot_personal_auto_reply_rules_owner_read on public.flamexbot_personal_auto_reply_rules as permissive for select to authenticated using (profile_id = (select auth.uid()));

drop policy if exists flamexbot_personal_automation_events_owner_read on public.flamexbot_personal_automation_events;
create policy flamexbot_personal_automation_events_owner_read on public.flamexbot_personal_automation_events as permissive for select to authenticated using (profile_id = (select auth.uid()));

drop policy if exists flamexbot_personal_quick_replies_owner_read on public.flamexbot_personal_quick_replies;
create policy flamexbot_personal_quick_replies_owner_read on public.flamexbot_personal_quick_replies as permissive for select to authenticated using (profile_id = (select auth.uid()));

drop policy if exists flamexbot_season_events_founder_insert on public.flamexbot_season_events;
create policy flamexbot_season_events_founder_insert on public.flamexbot_season_events as permissive for insert to authenticated with check (public.flamexbot_is_current_user_owner() and created_by = (select auth.uid()));

drop policy if exists flamexbot_support_audit_staff_read on public.flamexbot_support_audit;
create policy flamexbot_support_audit_staff_read on public.flamexbot_support_audit as permissive for select to authenticated using (exists (select 1 from public.flamexbot_support_staff s where s.profile_id = (select auth.uid()) and s.is_active));

drop policy if exists flamexbot_support_messages_ticket_read on public.flamexbot_support_messages;
create policy flamexbot_support_messages_ticket_read on public.flamexbot_support_messages as permissive for select to authenticated using (((not is_internal) and exists (select 1 from public.flamexbot_support_tickets t where t.id = flamexbot_support_messages.ticket_id and t.profile_id = (select auth.uid()))) or exists (select 1 from public.flamexbot_support_staff s where s.profile_id = (select auth.uid()) and s.is_active));

drop policy if exists flamexbot_support_staff_self_read on public.flamexbot_support_staff;
create policy flamexbot_support_staff_self_read on public.flamexbot_support_staff as permissive for select to authenticated using (profile_id = (select auth.uid()));

drop policy if exists flamexbot_support_tickets_owner_or_staff_read on public.flamexbot_support_tickets;
create policy flamexbot_support_tickets_owner_or_staff_read on public.flamexbot_support_tickets as permissive for select to authenticated using ((profile_id = (select auth.uid())) or exists (select 1 from public.flamexbot_support_staff s where s.profile_id = (select auth.uid()) and s.is_active));

