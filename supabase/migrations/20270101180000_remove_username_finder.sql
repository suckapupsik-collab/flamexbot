-- Retire the public Username Finder completely.
-- This feature is no longer part of FLAMEXBOT; remove its user data,
-- rate-limit state, RPCs and dependent policies/triggers.
drop function if exists public.claim_flamexbot_username_check_slot(integer) cascade;
drop function if exists public.enforce_flamexbot_username_watch_limit() cascade;
drop function if exists public.search_flamexbot_usernames(text, integer) cascade;

drop table if exists
  public.flamexbot_username_result_history,
  public.flamexbot_username_checks,
  public.flamexbot_username_watches,
  public.flamexbot_username_favorites,
  public.flamexbot_username_searches,
  public.flamexbot_username_check_buckets,
  public.flamexbot_username_search_log
cascade;
