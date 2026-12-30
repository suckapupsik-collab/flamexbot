-- Remove database objects that existed exclusively for Telegram Guest Mode quote requests.
-- Ordinary Telegram messages, Inline Mode, Business Chats and the regular FLAMEXBOT schema are untouched.

drop function if exists public.try_acquire_flamexbot_quote_pack_lock(text, uuid, integer);
drop function if exists public.release_flamexbot_quote_pack_lock(text, uuid);

drop table if exists public.flamexbot_quote_requests;
drop table if exists public.flamexbot_quote_pack_locks;
