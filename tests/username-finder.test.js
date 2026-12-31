import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const baseMigration = await readFile(new URL("../supabase/migrations/20261231100000_flamexbot_username_finder.sql", import.meta.url), "utf8");
const edge = await readFile(new URL("../supabase/functions/flamexbot-username-finder/index.ts", import.meta.url), "utf8");
const singleMigration = await readFile(new URL("../supabase/migrations/20261231104000_flamexbot_username_single_result_checker.sql", import.meta.url), "utf8");

test("Username Finder preserves user-owned favourites, saved names and RLS", () => {
  for (const table of ["flamexbot_username_searches", "flamexbot_username_favorites", "flamexbot_username_watches"]) {
    assert.match(baseMigration, new RegExp("create table if not exists public\\." + table));
    assert.match(baseMigration, new RegExp("alter table public\\." + table + " enable row level security"));
  }
  assert.match(baseMigration, /user_id = auth\\.uid\\(\\)/);
  assert.match(baseMigration, /USERNAME_WATCH_LIMIT_REACHED/);
});

test("candidate generator ranks candidates but never returns an unverified list to the client", () => {
  assert.match(edge, /function generateCandidates/);
  assert.match(edge, /function qualityScore/);
  assert.match(edge, /return reply\(\{ok:true,result/);
  assert.doesNotMatch(edge, /candidates:\s*candidatePool|candidates:\s*candidates/);
  assert.match(edge, /results_per_search:1/);
});

test("personal username availability requires account.checkUsername confirmation", () => {
  assert.match(edge, /method:"account.checkUsername"/);
  assert.match(edge, /account\.checkUsername/);
  assert.match(edge, /accountAvailable/);
  assert.match(edge, /confirmed:true/);
  assert.doesNotMatch(edge, /contacts\.resolveUsername[^;]{0,500}status:"free"/s);
  assert.match(edge, /USERNAME_PURCHASE_AVAILABLE/);
  assert.match(edge, /SOURCE_CONFLICT/);
});

test("previously checked usernames are excluded from later searches", () => {
  assert.match(edge, /flamexbot_username_result_history/);
  assert.match(edge, /const seen=new Set/);
  assert.match(edge, /filter\(item=>!seen\.has/);
  assert.match(singleMigration, /unique\(user_id,username\)/);
});

test("worker secrets stay server-side and Bot API failures never prove personal availability", () => {
  assert.match(edge, /USERNAME_MTPROTO_WORKER_URL/);
  assert.match(edge, /USERNAME_MTPROTO_WORKER_KEY/);
  assert.match(edge, /bot_api\.getChat/);
  assert.match(edge, /account\.checkUsername/);
  assert.doesNotMatch(edge, /contacts\.resolveUsername[^;]*return \{status:"free"/s);
  assert.doesNotMatch(edge, /Deno\.env\.get\(["']TELEGRAM_API_(?:ID|HASH)["']\)/);
});
