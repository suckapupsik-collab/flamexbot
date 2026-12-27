import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const botSource = await readFile(new URL('../supabase/functions/flamexbot-bot/index.ts', import.meta.url), 'utf8');
const setupSource = await readFile(new URL('../supabase/functions/setup-flamexbot-webhook/index.ts', import.meta.url), 'utf8');
const miniAppSource = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');

test('Telegram webhook uses Vault-backed verification and has no hard-coded fallback secret', () => {
  assert.match(botSource, /get_flamexbot_telegram_webhook_secret/);
  assert.match(botSource, /verify_flamexbot_telegram_webhook_secret/);
  assert.match(botSource, /verify_flamexbot_time_tick_secret/);
  assert.doesNotMatch(botSource, /fxbot_whsec_[a-f0-9]{32}/);
});

test('founder webhook setup reads its credential from Vault', () => {
  assert.match(setupSource, /get_flamexbot_telegram_webhook_secret/);
  assert.match(setupSource, /retire_flamexbot_telegram_webhook_legacy_secret/);
  assert.doesNotMatch(setupSource, /fxbot_whsec_[a-f0-9]{32}/);
});

test('subscriptions remain Premium-only in the Mini App', () => {
  assert.match(miniAppSource, /function isPremium\(\) \{ return \['premium','founder'\]/);
  assert.match(miniAppSource, /function planLabel\(\) \{ return isPremium\(\)\?'PREMIUM':'FREE'; \}/);
  assert.doesNotMatch(miniAppSource, /state\.subscription\?\.plan\s*===\s*['"]pro['"]/);
});


test("authenticated time tick restores a missing Telegram webhook without dropping pending updates", () => {
  const tickAt = botWebhookSource.indexOf('if (req.headers.get("x-flamexbot-job") === "time-tick")');
  const tickEnd = botWebhookSource.indexOf('const webhookHeader = req.headers.get("x-telegram-bot-api-secret-token")', tickAt);
  assert.ok(tickAt >= 0 && tickEnd > tickAt, "time-tick route must be defined before Telegram webhook authorization");
  const tick = botWebhookSource.slice(tickAt, tickEnd);
  assert.match(tick, /telegram\("getWebhookInfo", \{\}\)/);
  assert.match(tick, /telegram\("setWebhook", \{/);
  assert.match(tick, /drop_pending_updates:\s*false/);
  assert.match(tick, /getTelegramWebhookSecret\(\)/);
  assert.match(tick, /FLAMEXBOT_TELEGRAM_WEBHOOK_REPAIRED/);
});


test("Business .help response stays below Telegram's single-message limit", () => {
  const helpStart = botWebhookSource.indexOf('if (command === "help" || command === "inf" || command === "commands")');
  const helpEnd = botWebhookSource.indexOf('let profile = connectionOverride?.profile_id', helpStart);
  assert.ok(helpStart >= 0 && helpEnd > helpStart, "Business help handler must exist");
  const helpBlock = botWebhookSource.slice(helpStart, helpEnd);
  const template = helpBlock.match(/await reply\(\x60([\s\S]*?)\x60, "HTML"\)/);
  assert.ok(template, "help message must use a single HTML template");
  assert.ok(template[1].length < 3800, "help template must leave room for entity markup and dynamic emoji");
  assert.match(template[1], /\.stories/);
  assert.match(template[1], /\.monitorlog/);
});
