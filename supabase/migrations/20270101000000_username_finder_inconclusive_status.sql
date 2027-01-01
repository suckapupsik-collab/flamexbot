-- Preserve inconclusive public evidence as a first-class, non-availability state.
ALTER TABLE public.flamexbot_username_result_history
  DROP CONSTRAINT IF EXISTS flamexbot_username_result_history_status_check;
ALTER TABLE public.flamexbot_username_result_history
  ADD CONSTRAINT flamexbot_username_result_history_status_check
  CHECK (status = ANY (ARRAY['checking','occupied','fragment','suspected_free','unavailable','invalid','error','inconclusive']::text[]));

ALTER TABLE public.flamexbot_username_checks
  DROP CONSTRAINT IF EXISTS flamexbot_username_checks_status_check;
ALTER TABLE public.flamexbot_username_checks
  ADD CONSTRAINT flamexbot_username_checks_status_check
  CHECK (status = ANY (ARRAY['occupied','fragment','suspected_free','unavailable','invalid','error','inconclusive']::text[]));
