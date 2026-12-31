import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const main = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
const start = main.indexOf("async function renderUsernameFinder(host)");
const nextBoundaries = [main.indexOf("\\nasync function ", start + 10), main.indexOf("\\nfunction ", start + 10)].filter(index => index > start);
const end = nextBoundaries.length ? Math.min(...nextBoundaries) : main.length;
const ui = main.slice(start, end);

test("Username Finder returns exactly one visible result per search", () => {
  assert.match(ui, /id="username-search"/);
  assert.match(ui, /id="username-next"/);
  assert.match(ui, /id="username-single-result"/);
  assert.match(ui, /ONE RESULT PER SEARCH/);
  assert.doesNotMatch(ui, /candidates\.map|data\.candidates|username-results-list/);
});

test("Username Finder keeps favorites, personal saved names and checked history", () => {
  assert.match(ui, /data-username-favorite=/);
  assert.match(ui, /data-username-save=/);
  assert.match(ui, /username-history-list/);
  assert.match(ui, /checker\.configured/);
  assert.match(ui, /Проверка сейчас недоступна/);
});
