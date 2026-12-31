import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const edge = await readFile(new URL("../supabase/functions/flamexbot-username-finder/index.ts", import.meta.url), "utf8");
const cleanup = await readFile(new URL("../supabase/migrations/20261231102000_remove_username_availability_checker.sql", import.meta.url), "utf8");

test("Username Finder no longer rate-limits or calls an MTProto username checker", () => {
  assert.doesNotMatch(edge, /claim_flamexbot_username_check_slot|MTPROTO|mtproto|account\\.checkUsername|api_id|api_hash/);
  assert.doesNotMatch(edge, /fetch\\(new URL\\("\/v1\/username\/check"/);
  assert.match(edge, /availability_checking: false/);
});

test("legacy MTProto check rate-limit objects are removed without deleting saved user data", () => {
  assert.match(cleanup, /drop function if exists public\\.claim_flamexbot_username_check_slot\\(uuid, integer\\)/i);
  assert.match(cleanup, /drop table if exists public\\.flamexbot_username_check_buckets/i);
  assert.doesNotMatch(cleanup, /drop table if exists public\\.flamexbot_username_favorites/i);
  assert.doesNotMatch(cleanup, /drop table if exists public\\.flamexbot_username_watches/i);
});
