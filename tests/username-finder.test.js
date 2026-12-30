import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const migration=await readFile(new URL("../supabase/migrations/20261231100000_flamexbot_username_finder.sql",import.meta.url),"utf8");
const edge=await readFile(new URL("../supabase/functions/flamexbot-username-finder/index.ts",import.meta.url),"utf8");
test("Username Finder stores own searches, favourites, watches and check history with RLS",()=>{
 for(const table of ["flamexbot_username_searches","flamexbot_username_favorites","flamexbot_username_watches","flamexbot_username_checks"]){
  assert.match(migration,new RegExp("create table if not exists public\."+table));
  assert.match(migration,new RegExp("alter table public\."+table+" enable row level security"));
 }
 assert.match(migration,/user_id = auth\.uid\(\)/);
 assert.match(migration,/USERNAME_WATCH_LIMIT_REACHED/);
});
test("candidate generator creates readable names and scores them rather than checking with Bot API",()=>{
 assert.match(edge,/function generateCandidates/);
 assert.match(edge,/function qualityScore/);
 assert.match(edge,/status: "unknown"/);
 assert.match(edge,/bot_api_username_check_supported: false/);
 assert.match(edge,/USERNAME_PURCHASE_AVAILABLE/);
});
test("checks require a configured MTProto worker and never call resolveUsername as an availability test",()=>{
 assert.match(edge,/USERNAME_MTPROTO_WORKER_URL/);
 assert.match(edge,/USERNAME_MTPROTO_WORKER_KEY/);
 assert.match(edge,/MTPROTO_WORKER_REQUIRED/);
 assert.match(edge,/method: "account.checkUsername"/);
 assert.doesNotMatch(edge,/contacts\.resolveUsername/);
});
test("watch items remain pending and disabled until a real MTProto worker is available",()=>{
 assert.match(edge,/status: "pending_setup"/);
 assert.match(edge,/is_enabled: false/);
 assert.match(migration,/is_enabled boolean not null default false/);
 assert.match(migration,/>= 10/);
});
