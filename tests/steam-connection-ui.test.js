import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("Steam OpenID start accepts browser preflight and restricts origins", async () => {
  const source = await read("../supabase/functions/steam-openid-start/index.ts");
  assert.match(source, /req\.method === "OPTIONS"/);
  assert.match(source, /Access-Control-Allow-Origin/);
  assert.match(source, /Access-Control-Allow-Headers/);
  assert.match(source, /Access-Control-Allow-Methods/);
  assert.match(source, /status: 204/);
  assert.match(source, /origin !== APP_URL/);
  assert.match(source, /auth\.getUser\(token\)/);
  assert.match(source, /steamcommunity\.com\/openid\/login/);
});

test("Steam UI does not expose implementation identifiers or raw edge transport errors", async () => {
  const source = await read("../src/main.js");
  const start = source.indexOf("async function renderSteam(host)");
  const end = source.indexOf("\n\nfunction seasonLocalDateTime", start);
  const steamUi = source.slice(start, end);
  assert.doesNotMatch(steamUi, /STEAM_WEB_API_KEY|SteamID64|Supabase|Edge Function/);
  assert.match(steamUi, /Не удалось связаться со Steam/);
  assert.match(steamUi, /Не удалось обновить профиль Steam/);
});

test("new Groups, Assistant and Support menu items have dedicated image assets and fallbacks", async () => {
  const [main, groups, assistant, support] = await Promise.all([
    read("../src/main.js"),
    read("../public/illustrations/groups.svg"),
    read("../public/illustrations/assistant.svg"),
    read("../public/illustrations/support.svg"),
  ]);
  assert.match(main, /featureIllustration\('groups'/);
  assert.match(main, /featureIllustration\('assistant'/);
  assert.match(main, /featureIllustration\('support'/);
  assert.match(main, /image\.dataset\.fallbackSrc/);
  for (const asset of [groups, assistant, support]) assert.match(asset, /<svg[\s>]/);
});

test("Steam callback automatically runs a sync after linking and keeps the UI user-facing", async () => {
  const source = await read("../src/main.js");
  const start = source.indexOf("async function renderSteam(host)");
  const end = source.indexOf("\n\nfunction seasonLocalDateTime", start);
  const steamUi = source.slice(start, end);
  assert.match(steamUi, /steamStatus==='linked'/);
  assert.match(steamUi, /functions\.invoke\('steam-sync'/);
  assert.match(steamUi, /Steam подключён, но игровые данные пока не загрузились/);
  assert.doesNotMatch(steamUi, /STEAM_WEB_API_KEY|Supabase|Edge Function/);
});
