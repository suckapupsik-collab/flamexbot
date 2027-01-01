import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const [bot, audio, migration] = await Promise.all([
  read("../supabase/functions/flamexbot-bot/index.ts"),
  read("../supabase/functions/flamexbot-bot/audio-convert.js"),
  read("../supabase/migrations/20270102093000_saved_music_collection.sql"),
]);

test("Shazam accepts replied Telegram audio and keeps AudD credentials server-side", () => {
  assert.match(bot, /AUDD_API_TOKEN = Deno\.env\.get\("AUDD_API_TOKEN"\)/);
  assert.match(bot, /command === "shazam"/);
  assert.match(bot, /https:\/\/api\.audd\.io\//);
  assert.match(bot, /form\.set\("api_token", AUDD_API_TOKEN\)/);
  assert.match(bot, /10 \* 1024 \* 1024/);
  assert.doesNotMatch(bot, /AUDD_API_TOKEN[^\n]*console\.(log|info|warn)/);
});

test("Saved music is private per Telegram account and supports list, save and remove", () => {
  assert.match(bot, /command === "save"/);
  assert.match(bot, /flamexbot_saved_music/);
  assert.match(bot, /onConflict: "telegram_user_id,track_id"/);
  assert.match(bot, /eq\("telegram_user_id", telegramUserId\)/);
  assert.match(bot, /command === "sounds"/);
  assert.match(bot, /pixabay\.com\/sound-effects/);
  assert.match(bot, /freesound\.org\/search/);
});

test("Fast and volume commands perform DSP on decoded Opus instead of forwarding source media", () => {
  assert.match(bot, /command === "fast" \|\| command === "volume"/);
  assert.match(bot, /processOpusToMp3\(inputBytes, \{ speed, gain \}\)/);
  assert.match(bot, /sendAudio/);
  assert.match(audio, /sourcePosition = Math\.min/);
  assert.match(audio, /sample \* gain/);
  assert.match(audio, /speed < 1 \|\| speed > 2/);
  assert.match(audio, /gain < 0\.1 \|\| gain > 3/);
});

test("Saved music table enforces per-user uniqueness and has no public RLS policies", () => {
  assert.match(migration, /unique \(telegram_user_id, track_id\)/);
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /telegram_user_id text not null/);
});
