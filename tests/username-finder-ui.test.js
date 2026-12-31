import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const main = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
const start = main.indexOf("async function renderUsernameFinder(host)");
const nextBoundaries = [main.indexOf("\nasync function ", start + 10), main.indexOf("\nfunction ", start + 10)].filter(index => index > start);
const end = nextBoundaries.length ? Math.min(...nextBoundaries) : main.length;
const ui = main.slice(start, end);

test("Username Finder exposes generation, filtering, favourites and a personal saved list", () => {
  assert.match(ui, /id="username-generate"/);
  assert.match(ui, /id="username-min-length"/);
  assert.match(ui, /id="username-style"/);
  assert.match(ui, /data-username-favorite=/);
  assert.match(ui, /data-username-save=/);
  assert.match(ui, /username-saved-list/);
});

test("Username Finder UI does not offer a Telegram availability check", () => {
  assert.doesNotMatch(ui, /data-username-check|Проверить|СВОБОДЕН|ЗАНЯТ|FRAGMENT|MTProto|MTPROTO|api_id|api_hash/);
  assert.match(ui, /Проверка свободности в Telegram не запускается/);
  assert.match(ui, /Доступность не проверялась/);
});
