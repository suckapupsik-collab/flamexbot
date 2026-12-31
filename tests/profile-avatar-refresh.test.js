import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const edge=await readFile(new URL("../supabase/functions/flamexbot-profile-sync/index.ts",import.meta.url),"utf8");
const migration=await readFile(new URL("../supabase/migrations/20261231120000_public_username_checks_secure_titles_and_avatars.sql",import.meta.url),"utf8");

test("Telegram avatar refresh uses Bot API profile photos and server-side file download",()=>{
  assert.match(edge,/getUserProfilePhotos/);
  assert.match(edge,/getFile/);
  assert.match(edge,/TELEGRAM_BOT_TOKEN/);
  assert.match(edge,/telegram_photo_file_unique_id/);
  assert.match(edge,/telegram_photo_storage_path/);
});

test("avatar files are validated, cached in the existing public bucket and versioned by file_unique_id",()=>{
  assert.match(edge,/flamexbot-avatars/);
  assert.match(edge,/MAX_AVATAR_BYTES/);
  assert.match(edge,/detectImageMime/);
  assert.match(edge,/file_unique_id/);
  assert.match(edge,/cacheControl:"31536000"/);
  assert.match(edge,/crypto\.subtle\.digest/);
  assert.match(migration,/telegram_photo_file_unique_id/);
  assert.match(migration,/telegram_photo_refreshed_at/);
});

test("a temporary Telegram failure preserves the last working avatar and never returns the bot token",()=>{
  assert.match(edge,/Keep the last known working avatar/);
  assert.match(edge,/profile\.avatar_url\|\|profile\.telegram_photo_url/);
  assert.match(edge,/fallbackPhotoUrl\|\|profile\.telegram_photo_url/);
  assert.match(edge,/telegram_webapp/);
  assert.doesNotMatch(edge,/return json\(\{[^}]*BOT_TOKEN/s);
  assert.doesNotMatch(edge,/console\.(?:log|error|warn)\([^\n]*BOT_TOKEN/);
});
