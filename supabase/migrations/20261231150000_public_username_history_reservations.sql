alter table public.flamexbot_username_result_history
 drop constraint if exists flamexbot_username_result_history_status_check;
alter table public.flamexbot_username_result_history
 add constraint flamexbot_username_result_history_status_check
 check(status in ('checking','occupied','fragment','suspected_free','unavailable','invalid','error'));
create index if not exists flamexbot_username_result_history_checking_idx
 on public.flamexbot_username_result_history(user_id,created_at)
 where status='checking';