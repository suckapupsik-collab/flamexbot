import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const edge = await readFile(new URL("../supabase/functions/flamexbot-username-finder/index.ts", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20261231104000_flamexbot_username_single_result_checker.sql", import.meta.url), "utf8");

test("per-user rate limiting is enforced before each worker check", () => {
  assert.match(edge, /claim_flamexbot_username_check_slot/);
  assert.match(edge, /USERNAME_CHECK_RATE_LIMIT/);
  const claimIndex=edge.indexOf('supabase.rpc("claim_flamexbot_username_check_slot"');
  const checkIndex=edge.indexOf("await checkCandidate(candidate.username)");
  assert.ok(claimIndex>0&&checkIndex>claimIndex);
  assert.match(migration,/create or replace function public\.claim_flamexbot_username_check_slot/);
  assert.match(migration,/interval '1 minute'/);
});

test("one request tries at most three candidates and respects Telegram FloodWait", () => {
  assert.match(edge, /slice\(0,3\)/);
  assert.match(edge, /FLOOD_WAIT/);
  assert.match(edge, /retry_after_seconds/);
  assert.match(edge, /status:"rate_limited"/);
});

test("one actual result is written to the private history without duplicate usernames", () => {
  assert.match(edge, /flamexbot_username_result_history/);
  assert.match(migration,/unique\(user_id,username\)/);
  assert.match(edge,/selected_username:candidate\.username/);
});
