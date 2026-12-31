-- Remove the retired FLAMEXBOT technical-support ticket subsystem.
-- The three tables were verified empty and had no external foreign-key consumers.
DROP TABLE IF EXISTS public.flamexbot_support_events, public.flamexbot_support_messages, public.flamexbot_support_chats;
