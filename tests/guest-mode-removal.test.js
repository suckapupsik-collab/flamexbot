import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = async path => readFile(new URL(path, import.meta.url), "utf8");

const [bot, webhookSetup, cleanupMigration] = await Promise.all([
  read("../supabase/functions/flamexbot-bot/index.ts"),
  read("../supabase/functions/setup-flamexbot-webhook/index.ts"),
  read("../supabase/migrations/20261231090000_remove_flamexbot_guest_quotes.sql"),
]);

test("Guest Mode request handling and response APIs are removed from the bot", () => {
  assert.doesNotMatch(bot, /handleFlamexGuestQuote|answerFlamexGuestQuery|answerGuestQuery|guest_query_id/);
  assert.doesNotMatch(bot, /update\.guest_message/);
  assert.doesNotMatch(bot, /supports_guest_queries\s*:\s*true/);
});

test("Inline Mode and regular Telegram update handling remain enabled", () => {
  assert.match(bot, /supports_inline_queries\s*:\s*true/);
  assert.match(bot, /if \(update\.inline_query\)/);
  assert.match(bot, /answerFlamexInlineQuery\(update\.inline_query\)/);
  assert.match(bot, /update\.business_message/);
  assert.match(bot, /update\.message/);
});

test("Webhook setup disables Guest Mode and removes legacy guest_message subscriptions", () => {
  assert.match(webhookSetup, /supports_guest_queries\s*:\s*false/);
  assert.doesNotMatch(webhookSetup, /supports_guest_queries\s*:\s*true/);
  assert.match(webhookSetup, /value !== "guest_message"/);
  assert.match(webhookSetup, /supports_inline_queries\s*:\s*true/);
  assert.match(webhookSetup, /inlineModeEnabled/);
  assert.match(webhookSetup, /guestUpdateStillAllowed/);
});

test("Webhook self-repair never resubscribes to Guest Mode updates", () => {
  assert.match(bot, /value !== "guest_message" && value !== "inline_query"/);
  assert.match(bot, /legacyGuestUpdatePresent/);
  assert.match(bot, /supports_guest_queries\s*:\s*false/);
  assert.match(bot, /drop_pending_updates:\s*false/);
});

test("cleanup migration removes only Guest Mode quote tables and their lock functions", () => {
  assert.match(cleanupMigration, /drop table if exists public\.flamexbot_quote_requests/i);
  assert.match(cleanupMigration, /drop table if exists public\.flamexbot_quote_pack_locks/i);
  assert.match(cleanupMigration, /drop function if exists public\.try_acquire_flamexbot_quote_pack_lock/i);
  assert.match(cleanupMigration, /drop function if exists public\.release_flamexbot_quote_pack_lock/i);
  assert.doesNotMatch(cleanupMigration, /cascade/i);
});
