import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const edge=await readFile(new URL("../supabase/functions/flamexbot-username-finder/index.ts",import.meta.url),"utf8");
const migration=await readFile(new URL("../supabase/migrations/20261231104000_flamexbot_username_single_result_checker.sql",import.meta.url),"utf8");

test("per-user rate limiting is enforced before each public candidate check",()=>{
  assert.match(edge,/claim_flamexbot_username_check_slot/);
  assert.match(edge,/USERNAME_CHECK_RATE_LIMIT/);
  const slot=edge.indexOf('supabase.rpc("claim_flamexbot_username_check_slot"');
  const check=edge.indexOf("await checkCandidate(candidate.username)");
  assert.ok(slot>0&&check>slot);
  assert.match(migration,/create or replace function public\.claim_flamexbot_username_check_slot/);
  assert.match(migration,/interval '1 minute'/);
});

test("a single search checks at most three candidates and exposes only one",()=>{
  assert.match(edge,/\.slice\(0,3\)/);
  assert.match(edge,/results_per_search:1/);
  assert.doesNotMatch(edge,/candidates:\s*candidates/);
});

test("public Bot API rate limiting becomes unavailable rather than a free username",()=>{
  assert.match(edge,/outcome\("telegram_bot_api.getChat","rate_limited"/);
  assert.match(edge,/status:"unavailable"/);
  assert.match(edge,/PUBLIC_SOURCE_UNAVAILABLE/);
  assert.doesNotMatch(edge,/status:"free"|FLOOD_WAIT|MTPROTO/);
});

test("history uniqueness prevents repeat suggestions",()=>{
  assert.match(edge,/flamexbot_username_result_history/);
  assert.match(migration,/unique\(user_id,username\)/);
});
