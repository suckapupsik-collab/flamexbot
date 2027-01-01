import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const bot = await readFile(new URL('../supabase/functions/flamexbot-bot/index.ts', import.meta.url), 'utf8');
const support = await readFile(new URL('../supabase/functions/flamexbot-support/index.ts', import.meta.url), 'utf8');
const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
const schema = await readFile(new URL('../supabase/migrations/20270101183000_group_management_and_support_core.sql', import.meta.url), 'utf8');
const intake = await readFile(new URL('../supabase/migrations/20270101200000_support_ticket_intake_sessions.sql', import.meta.url), 'utf8');

test('support tickets are created through Telegram callback intake and persisted with author identity', () => {
  assert.match(bot, /fx:support:start/);
  assert.match(bot, /fx:support:category:/);
  assert.match(bot, /fx:support:confirm/);
  assert.match(bot, /flamexbot_support_tickets/);
  assert.match(bot, /flamexbot_support_messages/);
  assert.match(bot, /notifySupportStaff/);
});

test('support conversation replies return to the same ticket and are owner-scoped', () => {
  assert.match(bot, /step === "reply_ticket"/);
  assert.match(bot, /eq\("telegram_user_id", telegramUserId\)/);
  assert.match(bot, /eq\("telegram_user_id", telegramUserId\)/);
});

test('support administration requires owner or an active staff record and assignment scope', () => {
  assert.match(support, /flamexbot_owner_identity_for_service_role/);
  assert.match(support, /flamexbot_support_staff/);
  assert.match(support, /ticket\.assigned_to!==userId/);
  assert.match(support, /action==="internal_note"/);
  assert.match(support, /action==="download_attachment"/);
});

test('support panel provides customer self-service while keeping staff controls role-gated', () => {
  assert.match(main, /state\.isSupportStaff=!supportStaffResult\.error/);
  assert.match(main, /\['support_center',featureIllustration\('support'/);
  assert.match(main, /renderSupportCenter\(host\)/);
  assert.match(main, /renderMySupport\(host\)/);
  assert.match(main, /state\.isAdmin\|\|state\.isSupportStaff\)await renderSupportCenter/);
  assert.match(main, /functions\.invoke\('flamexbot-support'/);
});

test('support ticket tables use RLS and block direct client writes', () => {
  assert.match(schema, /flamexbot_support_tickets/);
  assert.match(schema, /flamexbot_support_messages/);
  assert.match(schema, /flamexbot_support_staff/);
  assert.match(schema, /revoke insert, update, delete on public\.flamexbot_support_staff/);
  assert.match(intake, /flamexbot_support_intake_sessions/);
});

test('support search includes ticket number and user identity fields',async()=>{
  assert.match(support,/telegram_username\.ilike/);
  assert.match(support,/display_name\.ilike/);
  assert.match(support,/ticket_number\.eq/);
  assert.match(support,/action==="download_attachment"/);
});

test('support status changes notify the ticket owner in Telegram',()=>{
  assert.match(support,/SUPPORT_STATUS_NOTIFY_FAILED/);
  assert.match(support,/Статус обращения #/);
});

test('support ticket intake uses a stable submission key and unique Telegram message IDs',async()=>{
  const migration=await readFile(new URL('../supabase/migrations/20270101233000_support_ticket_idempotency.sql',import.meta.url),'utf8');
  assert.match(bot,/intake_submission_id: session\.submission_id/);
  assert.match(bot,/ticketError\?\.code === "23505"/);
  assert.match(bot,/telegram_message_id: Number\(message\.message_id\)/);
  assert.match(migration,/flamexbot_support_ticket_submission_once/);
  assert.match(migration,/flamexbot_support_user_message_once/);
});

test('customer ticket API is profile-scoped and never returns internal notes',()=>{
  assert.match(support,/action==="my_list"/);
  assert.match(support,/action==="my_detail"/);
  assert.match(support,/action==="my_reply"/);
  assert.match(support,/action==="my_reopen"/);
  assert.match(support,/action==="my_download_attachment"/);
  assert.match(support,/eq\("profile_id",userId\)/);
  assert.match(support,/eq\("is_internal",false\)/);
  assert.match(support,/author_role:"user"/);
  assert.match(support,/action:"user_reopened"/);
});
test('customer support Mini App provides history, reply and reopen actions',()=>{
  assert.match(main,/async function renderMySupport/);
  assert.match(main,/my-support-filter/);
  assert.match(main,/my-support-reply/);
  assert.match(main,/my-support-reopen/);
  assert.match(main,/data-my-support-attachment/);
  assert.match(main,/openTelegramLink/);
});

test('support roles separate support administrators from assigned agents and owner-only staff changes',async()=>{
  const migration=await readFile(new URL('../supabase/migrations/20270101270000_support_roles_and_priorities.sql',import.meta.url),'utf8');
  assert.match(support,/canManageSupport=isOwner/);
  assert.match(support,/const isAgent= !canManageSupport && isStaff/);
  assert.match(support,/if\(!isOwner\)return reply\(\{error:"owner_required"\},403\)/);
  assert.match(support,/role=String\(body\?\.role\|\|"agent"\)/);
  assert.match(support,/support_admin/);
  assert.match(migration,/role in \('owner','support_admin','agent'\)/);
  assert.match(main,/isSupportAdmin/);
  assert.match(main,/value="support_admin"/);
});
test('ticket priority is staff-managed and available to customers as read-only metadata',async()=>{
  const migration=await readFile(new URL('../supabase/migrations/20270101270000_support_roles_and_priorities.sql',import.meta.url),'utf8');
  assert.match(support,/action==="set_priority"/);
  assert.match(support,/\["normal","high","critical"\]/);
  assert.match(support,/priority_changed/);
  assert.match(support,/priority,created_at,updated_at,closed_at/);
  assert.match(main,/fd\.get\('priority'\)/);
  assert.match(main,/my-support-filter/);
  assert.match(migration,/priority in \('normal','high','critical'\)/);
});

test('resolved ticket owners can submit one satisfaction rating',async()=>{
  const migration=await readFile(new URL('../supabase/migrations/20270101290000_support_ticket_feedback.sql',import.meta.url),'utf8');
  assert.match(support,/action==="my_rate"/);
  assert.match(support,/ticket_already_rated/);
  assert.match(support,/user_rated/);
  assert.match(main,/my-support-rating/);
  assert.match(main,/action:'my_rate'/);
  assert.match(migration,/rating between 1 and 5/);
});


test('resolved support tickets are auto-closed only after seven inactive days and audited', async () => {
  const migration = await readFile(new URL('../supabase/migrations/20270102030000_support_auto_close.sql', import.meta.url), 'utf8');
  assert.match(migration, /where status = 'resolved'/);
  assert.match(migration, /updated_at <= now\(\) - p_idle/);
  assert.match(migration, /status = 'closed'/);
  assert.match(migration, /closed_at = now\(\)/);
  assert.match(migration, /'auto_closed'/);
  assert.match(migration, /'flamexbot-support-auto-close'/);
  assert.match(migration, /'17 3 \* \* \*'/);
  assert.match(migration, /interval ''7 days''/);
  assert.match(migration, /revoke all on function/);
});
