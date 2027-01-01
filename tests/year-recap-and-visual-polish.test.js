import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const main=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
const styles=await readFile(new URL("../src/style.css",import.meta.url),"utf8");
const enhance=await readFile(new URL("../src/enhance.css",import.meta.url),"utf8");

test("year recap stays available from Overview but is absent from the profile menu",()=>{
  assert.match(main,/async function renderYearRecap\(host\)/);
  assert.match(main,/id="home-year-recap"/);
  assert.match(main,/state\.page='year_recap';loadPage\(\)/);
  assert.doesNotMatch(main,/\['year_recap',featureIllustration\('year-recap'/);
});

test("year recap omits the three metrics that were never collected",()=>{
  assert.match(main,/const metrics=\[/);
  assert.doesNotMatch(main,/Использовано команд|Создано личных стикеров|Создано цитат/);
  assert.doesNotMatch(main,/data\.commands_used|data\.personal_stickers_created|data\.quotes_created/);
  assert.match(main,/Отправлено сообщений/);
  assert.match(main,/Получено сообщений/);
  assert.match(main,/Активных дней/);
});

test("year recap retains the share action and honest coverage notice",()=>{
  assert.match(main,/year-recap-share/);
  assert.match(main,/navigator\.share|telegram\.org\/share\/url|Поделиться итогами/);
  assert.match(main,/Важно о полноте данных/);
  assert.match(main,/Доступная история сообщений начинается/);
});

test("protected titles have independent animated palettes and respect reduced motion",()=>{
  assert.match(styles,/\.title-developer\{/);
  assert.match(styles,/\.title-developer-friend\{/);
  assert.match(styles,/\.title-premium\{/);
  assert.match(enhance,/@keyframes title-developer-flow/);
  assert.match(enhance,/@keyframes title-friend-flow/);
  assert.match(enhance,/@keyframes title-premium-flow/);
  assert.match(enhance,/@media\(prefers-reduced-motion:reduce\)/);
});

test("glass surfaces have a fallback when backdrop-filter is unsupported",()=>{
  assert.match(enhance,/@supports not \(\(backdrop-filter:blur\(1px\)\) or \(-webkit-backdrop-filter:blur\(1px\)\)\)/);
});


test("legacy support notification is removed without deleting ordinary bot inbox",()=>{
  assert.doesNotMatch(main,/support_message|Новое сообщение в техподдержку/);
  assert.match(main,/Личные сообщения бота/);
  assert.match(main,/Все обычные личные сообщения, которые пользователи отправляют FLAMEXBOT/);
  assert.match(main,/flamexbot-admin-inbox/);
});

test("Mini App does not expose a standalone statistics page",()=>{
  assert.doesNotMatch(main,/stats:\s*['"]Статистика/);
  assert.doesNotMatch(main,/data-go=["']stats["']/);
});

test("overview-only entrance animation does not run on every Mini App screen",async()=>{
  const home=await readFile(new URL("../src/home-enhance.css",import.meta.url),"utf8");
  assert.match(main,/host\.classList\.toggle\('is-home-page',state\.page==='home'\)/);
  assert.match(home,/#page-content\.is-home-page>\*/);
  assert.doesNotMatch(home,/#page-content>\*/);
  assert.match(home,/@media\(max-width:360px\)/);
  assert.match(home,/#page-content\.is-home-page \.stats-grid/);
});

test("page entrance animation is applied once at the container, not to every child",()=>{
  assert.doesNotMatch(enhance,/\.page-content\.page-enter>\*/);
  assert.match(styles,/\.page-view\.page-enter/);
  assert.match(enhance,/Child-level page animations are intentionally omitted/);
});

test("PIN dialogs reuse the shared bottom-sheet primitives",async()=>{
  const pin=await readFile(new URL("../src/pin-enhance.css",import.meta.url),"utf8");
  assert.doesNotMatch(pin,/^\.fx-sheet-backdrop\{/m);
  assert.doesNotMatch(pin,/^\.fx-sheet\{/m);
  assert.match(enhance,/^\.fx-sheet-backdrop\{/m);
  assert.match(pin,/Bottom-sheet primitives are shared from enhance\.css/);
});

test("retired Username Finder is absent from Mini App and the endpoint is disabled",async()=>{
  const edge=await readFile(new URL("../supabase/functions/flamexbot-username-finder/index.ts",import.meta.url),"utf8");
  const main=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
  const css=await readFile(new URL("../src/style.css",import.meta.url),"utf8");
  const migration=await readFile(new URL("../supabase/migrations/20270101180000_remove_username_finder.sql",import.meta.url),"utf8");
  assert.doesNotMatch(main,/username-finder|renderUsernameFinder|Поиск юзернеймов|data-go=[\"']usernames[\"']/);
  assert.doesNotMatch(main,/functions\.invoke\(['"]flamexbot-username-finder/);
  assert.doesNotMatch(css,/username-finder|username-result-card|username-result-disclaimer/);
  assert.match(edge,/status:\s*410/);
  assert.match(migration,/drop table if exists/i);
});
