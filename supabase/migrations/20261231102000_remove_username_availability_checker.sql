-- The Username Finder is now generation-only. Remove the unused MTProto rate-limit
-- machinery; preserve favourites, saved names and any historical check records.
drop function if exists public.claim_flamexbot_username_check_slot(uuid, integer);
drop table if exists public.flamexbot_username_check_buckets;
