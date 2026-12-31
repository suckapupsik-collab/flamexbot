import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../supabase/migrations/20261231100000_flamexbot_username_finder.sql", import.meta.url), "utf8");
const edge = await readFile(new URL("../supabase/functions/flamexbot-username-finder/index.ts", import.meta.url), "utf8");

test("Username Finder stores user-owned searches, favourites and saved names with RLS", () => {
  for (const table of ["flamexbot_username_searches", "flamexbot_username_favorites", "flamexbot_username_watches"]) {
    assert.match(migration, new RegExp("create table if not exists public\\." + table));
    assert.match(migration, new RegExp("alter table public\\." + table + " enable row level security"));
  }
  assert.match(migration, /user_id = auth\\.uid\\(\\)/);
  assert.match(migration, /USERNAME_WATCH_LIMIT_REACHED/);
});

test("candidate generator creates readable names and scores them without availability claims", () => {
  assert.match(edge, /function generateCandidates/);
  assert.match(edge, /function qualityScore/);
  assert.match(edge, /status: "candidate"/);
  assert.match(edge, /availability_checking: false/);
  assert.doesNotMatch(edge, /status: "free"|status: "occupied"|USERNAME_PURCHASE_AVAILABLE/);
});

test("server has no Telegram API ID, API hash, MTProto worker or username availability request", () => {
  assert.doesNotMatch(edge, /MTPROTO|mtproto|api_id|api_hash|account\\.checkUsername|contacts\\.resolveUsername/);
  assert.doesNotMatch(edge, /action === "check"|USERNAME_MTPROTO_WORKER_URL|USERNAME_MTPROTO_WORKER_KEY/);
  assert.doesNotMatch(edge, /SUPABASE_SERVICE_ROLE_KEY|claim_flamexbot_username_check_slot/);
});

test("saved names are private and never enabled for automatic checking", () => {
  assert.match(edge, /status: "pending_setup", is_enabled: false/);
  assert.match(migration, /is_enabled boolean not null default false/);
  assert.match(migration, />= 10/);
});
