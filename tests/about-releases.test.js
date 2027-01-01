import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("About FLAMEXBOT is linked from navigation and routed to a real page", async () => {
  const main = await read("../src/main.js");
  assert.match(main, /about:'О FLAMEXBOT'/);
  assert.match(main, /\['about',featureIllustration\('about'/);
  assert.match(main, /state\.page==='about'\) await renderAbout\(host\)/);
  assert.match(main, /async function renderAbout\(host\)/);
  assert.match(main, /get_flamexbot_public_releases/);
  assert.match(main, /get_flamexbot_owner_public_card/);
  assert.match(main, /https:\/\/t\.me\/flamexbot1/);
});

test("Release creation and publishing use owner-protected server functions", async () => {
  const [main, publisher, migration] = await Promise.all([
    read("../src/main.js"),
    read("../supabase/functions/flamexbot-release-publish/index.ts"),
    read("../supabase/migrations/20270102120000_flamexbot_about_releases.sql"),
  ]);
  assert.match(main, /admin_create_flamexbot_release/);
  assert.match(main, /flamexbot-release-publish/);
  assert.match(publisher, /flamexbot_is_current_user_owner/);
  assert.match(publisher, /admin_claim_flamexbot_release/);
  assert.match(publisher, /admin_finish_flamexbot_release/);
  assert.match(publisher, /TELEGRAM_BOT_TOKEN/);
  assert.match(publisher, /sendMessage/);
  assert.match(migration, /publication_status='published'/);
  assert.match(migration, /unique/);
});

test("Steam OpenID realm covers the Supabase callback and section art exists", async () => {
  const [start, main, steam, music] = await Promise.all([
    read("../supabase/functions/steam-openid-start/index.ts"),
    read("../src/main.js"),
    read("../public/illustrations/steam.svg"),
    read("../public/illustrations/music.svg"),
  ]);
  assert.match(start, /"openid\.realm": new URL\(SUPABASE_URL\)\.origin \+ "\/"/);
  assert.match(main, /steam-page-heading/);
  assert.match(main, /featureIllustration\('music'/);
  assert.match(steam, /<svg/);
  assert.match(music, /<svg/);
});

test("Creating an owner release automatically publishes it to the official Telegram channel", async () => {
  const main = await read("../src/main.js");
  const publisher = await read("../supabase/functions/flamexbot-release-publish/index.ts");
  assert.match(main, /p_auto_publish:true/);
  assert.match(main, /functions\.invoke\('flamexbot-release-publish'/);
  assert.match(main, /Обновление опубликовано в Telegram-канале/);
  assert.match(publisher, /const CHANNEL = "@flamexbot1"/);
  assert.match(publisher, /sendMessage/);
});
