import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const bot = await readFile(new URL('../supabase/functions/flamexbot-bot/index.ts', import.meta.url), 'utf8');
const api = await readFile(new URL('../supabase/functions/flamexbot-personal-assistant/index.ts', import.meta.url), 'utf8');
const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
const schema = await readFile(new URL('../supabase/migrations/20270101210000_personal_assistant_automation.sql', import.meta.url), 'utf8');

test('auto replies run only for inbound Business messages with explicit can_reply permission', () => {
  assert.match(bot, /processPersonalAutoReplies\(businessMessage, ownerConnection\)/);
  assert.match(bot, /connection\?\.rights\?\.can_reply !== true/);
  assert.match(bot, /senderId === ownerId/);
  assert.match(bot, /sender_business_bot/);
  assert.match(bot, /cooldown_seconds/);
  assert.match(bot, /excluded_telegram_ids/);
  assert.match(bot, /max_replies_per_chat/);
});

test('Personal Assistant API validates owner scope and rule constraints', () => {
  assert.match(api, /caller\.auth\.getUser\(token\)/);
  assert.match(api, /eq\("profile_id",profileId\)/);
  assert.match(api, /keywords_required/);
  assert.match(api, /invalid_schedule/);
  assert.match(api, /delete_rule/);
});

test('Telegram gift data comes from official Bot API methods, not fixtures', () => {
  assert.match(api, /telegram\("getAvailableGifts"/);
  assert.match(api, /telegram\("getUserGifts"/);
  assert.match(api, /available:false/);
  assert.match(main, /assistant-load-available/);
  assert.match(main, /assistant-load-owned/);
});

test('auto-reply rules and execution history are isolated by profile and read-only to clients', () => {
  assert.match(schema, /profile_id = auth\.uid\(\)/);
  assert.match(schema, /flamexbot_personal_auto_reply_rules/);
  assert.match(schema, /flamexbot_personal_automation_events/);
  assert.match(schema, /revoke insert, update, delete on public\.flamexbot_personal_auto_reply_rules/);
});

test('auto-reply execution claims each Telegram message before sending',async()=>{
  const migration=await readFile(new URL('../supabase/migrations/20270101220000_automation_idempotency.sql',import.meta.url),'utf8');
  assert.match(bot,/status: "skipped", reason: "processing"/);
  assert.match(bot,/claimError\?\.code === "23505"/);
  assert.match(migration,/flamexbot_personal_auto_reply_message_once/);
});

test('gift artwork is fetched through the authenticated proxy and media-only messages are eligible',async()=>{
  assert.match(api,/action==="gift_image"/);
  assert.match(api,/getFile/);
  assert.match(main,/data-gift-file-id/);
  assert.match(bot,/hasContent = Boolean\(incoming \|\| message\.photo/);
});

test('personal assistant supports exact phrases, selected users and scheduled absence mode',async()=>{
  const advanced=await readFile(new URL('../supabase/migrations/20270101260000_personal_assistant_advanced_triggers.sql',import.meta.url),'utf8');
  assert.match(api,/\["any","keyword","phrase","user","absence"\]/);
  assert.match(api,/target_telegram_ids/);
  assert.match(api,/absence_schedule_required/);
  assert.match(bot,/rule\.trigger_type === "phrase"/);
  assert.match(bot,/rule\.trigger_type === "user"/);
  assert.match(bot,/rule\.trigger_type === "absence"/);
  assert.match(main,/value="phrase"/);
  assert.match(main,/value="user"/);
  assert.match(main,/value="absence"/);
  assert.match(main,/target_telegram_ids/);
  assert.match(advanced,/target_telegram_ids/);
});

test('personal assistant exposes connected Business chats and can add their IDs to rule exclusions',()=>{
  assert.match(main,/business-chat-send.*list_chats/);
  assert.match(main,/assistant-business-chats/);
  assert.match(main,/data-assistant-exclude-user/);
  assert.match(main,/excluded_telegram_ids/);
});

test('personal assistant quick replies are private, categorized and editable',async()=>{
  const migration=await readFile(new URL('../supabase/migrations/20270101280000_personal_quick_replies.sql',import.meta.url),'utf8');
  assert.match(api,/quick_replies_list/);
  assert.match(api,/quick_reply_save/);
  assert.match(api,/quick_reply_delete/);
  assert.match(api,/eq\("profile_id",profileId\)/);
  assert.match(main,/assistant-quick-reply-form/);
  assert.match(main,/data-quick-reply-copy/);
  assert.match(main,/data-quick-reply-edit/);
  assert.match(main,/data-quick-reply-delete/);
  assert.match(migration,/profile_id = auth\.uid\(\)/);
  assert.match(migration,/revoke insert, update, delete/);
});

test('Business connection panel shows only actual granted Telegram permissions and disconnect instructions',()=>{
  assert.match(main,/rightsChips\(statusData\.rights\|\|\{\}\)/);
  assert.match(main,/Telegram → Настройки → Telegram Business → Чат-боты/);
  assert.match(main,/statusData\.can_reply/);
});
