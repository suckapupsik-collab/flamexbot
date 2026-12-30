import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [bot, migration] = await Promise.all([
  readFile(new URL("../supabase/functions/flamexbot-bot/index.ts", import.meta.url), "utf8"),
  readFile(new URL("../supabase/migrations/20261231091000_fix_flamexbot_new_year_timezone_moscow.sql", import.meta.url), "utf8"),
]);

test("New Year bot event helper uses Moscow time and the exact event window", () => {
  const start = bot.indexOf("function isFlamexNewYearEventActive");
  assert.notEqual(start, -1);
  const end = bot.indexOf("\n}", start);
  const helper = bot.slice(start, end + 2);
  assert.match(helper, /timeZone:\s*"Europe\/Moscow"/);
  assert.doesNotMatch(helper, /Europe\/Amsterdam/);
  assert.match(helper, /2026-12-31T00:00:00/);
  assert.match(helper, /2027-01-04T00:00:00/);
});

test("database event status derives both boundaries from Moscow civil time", () => {
  assert.match(migration, /2026-12-31 00:00:00' at time zone 'Europe\/Moscow'/);
  assert.match(migration, /2027-01-04 00:00:00' at time zone 'Europe\/Moscow'/);
  assert.match(migration, /'timezone', 'Europe\/Moscow'/);
  assert.doesNotMatch(migration, /Europe\/Amsterdam/);
  assert.match(migration, /server_now >= starts_at and server_now < ends_at/);
});
