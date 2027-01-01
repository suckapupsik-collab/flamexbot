import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const main=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
const start=main.indexOf("async function renderUsernameFinder(host)");
const bounds=[main.indexOf("\nasync function ",start+10),main.indexOf("\nfunction ",start+10)].filter(x=>x>start);
const end=bounds.length?Math.min(...bounds):main.length;
const ui=main.slice(start,end);

test("Username Finder displays exactly one public-only result",()=>{
  assert.match(ui,/id="username-search"/);
  assert.match(ui,/id="username-next"/);
  assert.match(ui,/searchInFlight/);
  assert.match(ui,/id="username-single-result"/);
  assert.match(ui,/ONE RESULT PER SEARCH/);
  assert.match(ui,/ПРЕДПОЛОЖИТЕЛЬНО СВОБОДЕН/);
  assert.match(ui,/Публичные проверки доступны/);
  assert.doesNotMatch(ui,/account\.checkUsername|contacts\.resolveUsername|MTProto|session string/i);
  assert.doesNotMatch(ui,/candidates\.map|data\.candidates|username-results-list/);
});

test("the result shows individual source outcomes and warns that availability is not guaranteed",()=>{
  assert.match(ui,/Результаты источников/);
  assert.match(ui,/methodStatuses/);
  assert.match(ui,/checker\.reason/);
  assert.match(ui,/Публичные проверки доступны/);
  assert.match(ui,/availability_guaranteed/);
});

test("favourites, saved names and checked history remain available",()=>{
  assert.match(ui,/data-username-favorite=/);
  assert.match(ui,/data-username-save=/);
  assert.match(ui,/username-history-list/);
  assert.match(ui,/checker\.reason/);
});

test("history shows the in-progress reservation status",()=>{
  assert.match(ui,/checking:\['ПРОВЕРКА'/);
});


test("inconclusive search results have an explicit non-free status",()=>{
  assert.match(ui,/inconclusive:\['НЕ ПОДТВЕРЖДЕНО','is-unknown'\]/);
  assert.match(ui,/Статус не подтверждён публичными источниками/);
});
