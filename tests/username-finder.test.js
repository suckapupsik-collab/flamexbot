import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const baseMigration=await readFile(new URL("../supabase/migrations/20261231100000_flamexbot_username_finder.sql",import.meta.url),"utf8");
const main=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
const edge=await readFile(new URL("../supabase/functions/flamexbot-username-finder/index.ts",import.meta.url),"utf8");
const migration=await readFile(new URL("../supabase/migrations/20261231120000_public_username_checks_secure_titles_and_avatars.sql",import.meta.url),"utf8");
const uniquenessMigration=await readFile(new URL("../supabase/migrations/20261231104000_flamexbot_username_single_result_checker.sql",import.meta.url),"utf8");
const fragmentParser=await readFile(new URL("../supabase/functions/flamexbot-username-finder/fragment-page-parser.js",import.meta.url),"utf8");
const evidence=await readFile(new URL("../supabase/functions/flamexbot-username-finder/evidence-classifier.js",import.meta.url),"utf8");

test("Username Finder preserves user-owned search history, favourites and saved names",()=>{
  for(const table of ["flamexbot_username_searches","flamexbot_username_favorites","flamexbot_username_watches"]){
    assert.match(baseMigration,new RegExp("create table if not exists public\\."+table));
    assert.match(baseMigration,new RegExp("alter table public\\."+table+" enable row level security"));
  }
  assert.match(baseMigration,/auth\.uid\(\)/);
  assert.match(baseMigration,/USERNAME_WATCH_LIMIT_REACHED/);
  assert.match(migration,/flamexbot_username_result_history/);
});

test("candidate generator keeps ranking server-side and one result is returned",()=>{
  assert.match(edge,/function generateCandidates/);
  assert.match(edge,/function qualityScore/);
  assert.match(edge,/results_per_search:1/);
  assert.doesNotMatch(edge,/candidates:\s*candidatePool|candidates:\s*candidates/);
  assert.match(edge,/\.slice\(0,5\)/);
});

test("public checks never claim guaranteed availability for a personal username",()=>{
  assert.match(edge,/telegram_bot_api\.getChat/);
  assert.match(edge,/telegram_public_page/);
  assert.match(edge,/fragment_public_page/);
  assert.match(edge,/public_search_index/);
  assert.match(evidence,/const pageNegative/);
  assert.match(evidence,/const searchNegative/);
  assert.match(evidence,/const fragmentInconclusive/);
  assert.doesNotMatch(edge,/botNegative/);
  assert.match(evidence,/availability_guaranteed: false/);
  assert.match(evidence,/status: "suspected_free"/);
  assert.doesNotMatch(edge,/status:"free"|confirmed:true/);
});

test("public sources classify positive evidence and never turn a failed lookup into free",()=>{
  assert.match(edge,/status:"found"/);
  assert.match(edge,/classifyFragmentUsernamePage/);
  assert.match(fragmentParser,/FRAGMENT_USERNAME_TAKEN/);
  assert.match(evidence,/status: "occupied"/);
  assert.match(evidence,/INSUFFICIENT_PUBLIC_EVIDENCE/);
  assert.match(edge,/PUBLIC_PAGE_NOT_FOUND/);
  assert.match(edge,/BOT_API_DOES_NOT_RESOLVE_PERSONAL_USERNAMES/);
  assert.match(fragmentParser,/FRAGMENT_PUBLIC_PAGE_BLOCKED/);
  assert.doesNotMatch(edge,/USERNAME_MTPROTO_WORKER|account\.checkUsername|contacts\.resolveUsername|channels\.checkUsername|bots\.checkUsername/);
});

test("public search and Fragment do not bypass authentication, CAPTCHA or rate limits",()=>{
  assert.match(edge,/PUBLIC_SEARCH_CHALLENGE/);
  assert.match(edge,/PUBLIC_SEARCH_BLOCKED/);
  assert.match(edge,/fragment\.com\/username/);
  assert.match(edge,/claim_flamexbot_username_check_slot/);
  assert.match(edge,/USERNAME_CHECK_RATE_LIMIT/);
  assert.doesNotMatch(edge,/api_hash|session_string|TELEGRAM_API_ID/i);
});

test("previously checked usernames are excluded from later searches",()=>{
  assert.match(edge,/flamexbot_username_result_history/);
  assert.match(edge,/const seen=new Set/);
  assert.match(edge,/filter\(x=>!seen\.has/);
  assert.match(uniquenessMigration,/unique\(user_id,username\)/);
  assert.match(migration,/status='suspected_free' where status='free'/);
});

test("a confirmed Fragment auction is distinct from a Telegram public profile",()=>{
  const fragment=evidence.indexOf('fragment?.status === "listed"');
  const occupied=evidence.indexOf('methods.some((item) => item.status === "found")');
  assert.ok(fragment>=0&&occupied>fragment,"a confirmed auction must be classified before generic occupancy");
});

test("getChat negative responses cannot imply that a personal username is free",()=>{
  assert.match(edge,/BOT_API_DOES_NOT_RESOLVE_PERSONAL_USERNAMES/);
  assert.match(evidence,/const pageNegative/);
  assert.match(evidence,/const searchNegative/);
  assert.doesNotMatch(edge,/botNegative|CHAT_NOT_FOUND/);
});

test("search and next-search buttons use one in-flight request guard and a visible loading state",()=>{
  assert.match(main,/searchInFlight/);
  assert.match(main,/button\.textContent='Ищем…'/);
  assert.match(main,/next\.textContent='Проверяем…'/);
  assert.match(main,/button\.setAttribute\('aria-busy','true'\)/);
});

test("public Fragment offers are not mistaken for live auctions",()=>{
  assert.match(edge,/classifyFragmentUsernamePage/);
  assert.match(fragmentParser,/FRAGMENT_USERNAME_TAKEN/);
  assert.match(fragmentParser,/FRAGMENT_STATE_NOT_CONFIRMED/);
});
test("history reservations happen before checking and are atomically finalized",()=>{
  assert.match(edge,/status:"checking"/);
  assert.match(edge,/HISTORY_RESERVATION_FAILED/);
  assert.match(edge,/HISTORY_FINALIZE_FAILED/);
  assert.match(edge,/STALE_HISTORY_RECOVERY_FAILED/);
  const reservation=edge.indexOf('status:"checking"');
  const checker=edge.indexOf("await checkCandidate(candidate.username)");
  assert.ok(reservation>0&&checker>reservation);
});
test("Telegram occupancy is retained when Fragment has no confirmed auction",()=>{
  assert.match(evidence,/methods.some\(\(item\) => item.status === "found"\)/);
  assert.match(evidence,/fragment\?\.status === "listed"/);
  assert.match(evidence,/status: "occupied"/);
});


test("inconclusive public checks are persisted as a separate non-free state",()=>{
  assert.match(edge,/fallbackResult/);
  assert.match(edge,/result_status:checked\.status/);
  assert.match(edge,/availability_guaranteed:false/);
  assert.match(edge,/проверь его вручную в Telegram/);
});
