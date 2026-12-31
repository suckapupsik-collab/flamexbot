import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const bot = await readFile(new URL("../supabase/functions/flamexbot-bot/index.ts", import.meta.url), "utf8");
const webhook = await readFile(new URL("../supabase/functions/setup-flamexbot-webhook/index.ts", import.meta.url), "utf8");

test("Inline Mode is disabled in bot settings", () => {
  assert.match(bot, /supports_inline_queries:\s*false/);
  assert.doesNotMatch(bot, /supports_inline_queries:\s*true/);
});

test("Inline query updates are excluded from webhook subscriptions and dispatch", () => {
  assert.match(bot, /value !== "inline_query"/);
  assert.doesNotMatch(bot, /update\.inline_query/);
  assert.match(webhook, /value !== "inline_query"/);
  const requiredUpdates = webhook.match(/const requiredUpdates = \[([\s\S]*?)\];/)?.[1] ?? "";\n  assert.doesNotMatch(requiredUpdates, /"inline_query"/);
});

test("normal Telegram messages, business updates and callback buttons remain supported", () => {
  assert.match(bot, /update\.business_message/);
  assert.match(bot, /update\.message/);
  assert.match(bot, /update\.callback_query/);\n  assert.doesNotMatch(bot, /switch_inline_query(?:_chosen_chat)?\s*:/);\n  assert.doesNotMatch(bot, /inline_query_placeholder\s*:/);
});
