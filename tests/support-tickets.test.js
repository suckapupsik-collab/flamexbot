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

test('support panel is exposed only to owner or active staff', () => {
  assert.match(main, /state\.isSupportStaff=!supportStaffResult\.error/);
  assert.match(main, /support_center.*state\.isAdmin\|\|state\.isSupportStaff/);
  assert.match(main, /renderSupportCenter\(host\)/);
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
