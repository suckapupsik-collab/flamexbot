import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [main, styles, html] = await Promise.all([
  readFile(new URL("../src/main.js", import.meta.url), "utf8"),
  readFile(new URL("../src/style.css", import.meta.url), "utf8"),
  readFile(new URL("../index.html", import.meta.url), "utf8")
]);

test("Telegram Mini App is expanded and marked ready after its first screen renders", () => {
  assert.match(main, /initializeTelegramMiniApp\(\)/);
  assert.match(main, /webApp\.expand\?\.\(\)/);
  assert.match(main, /webApp\.ready\(\)/);
  assert.match(main, /markTelegramMiniAppReady\(\)/);
  assert.equal((main.match(/initializeTelegramMiniApp\(\);/g) || []).length, 1);
});

test("viewport, safe-area and theme changes are tracked using Telegram WebApp events", () => {
  for (const event of ["viewportChanged", "safeAreaChanged", "contentSafeAreaChanged", "themeChanged"]) {
    assert.ok(main.includes("'" + event + "'"), "missing Telegram event: " + event);
  }
  assert.match(main, /viewportStableHeight/);
  assert.match(main, /contentSafeAreaInset/);
  assert.match(main, /themeParams/);
  assert.match(main, /root\.dataset\.telegramScheme/);
});

test("Mini App opts into edge-to-edge viewport and CSS reads stable Telegram viewport height", () => {
  assert.match(html, /viewport-fit=cover/);
  assert.match(styles, /--flamex-viewport-stable-height/);
  assert.match(styles, /--flamex-content-safe-area-bottom/);
  assert.match(styles, /env\(safe-area-inset-bottom, 0px\)/);
});

test("internal navigation integrates Telegram BackButton and browser history",()=>{
  assert.match(main,/BackButton\.onClick\(handleMiniAppBack\)/);
  assert.match(main,/window\.history\.pushState\(\{flamexbotMiniApp:true,page\}/);
  assert.match(main,/window\.addEventListener\('popstate'/);
  assert.match(main,/state\.pageStack\.pop\(\)/);
  assert.match(main,/button\.show\?\.\(\)/);
  assert.match(main,/button\.hide\?\.\(\)/);
});

test("bot start menu opens support, assistant and groups directly in the Mini App",async()=>{
  const bot=await readFile(new URL("../supabase/functions/flamexbot-bot/index.ts",import.meta.url),"utf8");
  assert.match(bot,/appUrlForPage\("support_center"\)/);
  assert.match(bot,/appUrlForPage\("assistant"\)/);
  assert.match(bot,/appUrlForPage\("groups"\)/);
  assert.match(bot,/callback_data: "fx:support:start"/);
  assert.match(main,/new URLSearchParams\(window\.location\.search\)\.get\('fx_page'\)/);
  assert.match(main,/\['support_center','assistant','groups'\]\.includes\(requestedPage\)/);
});

test("opening outside Telegram shows a return-to-bot action and keeps login disabled",()=>{
  assert.match(main,/Mini App работает внутри Telegram/);
  assert.match(main,/telegram-return-link/);
  assert.match(main,/inTelegram \? '' : '<a class="primary telegram-return-link"/);
  assert.match(main,/telegram-login" \$\{inTelegram \? '' : 'disabled'\}/);
});
