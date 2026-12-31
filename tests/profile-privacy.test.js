import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const main=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
const migration=await readFile(new URL("../supabase/migrations/20261231103000_flamexbot_social_directory_titles_and_2026_recap.sql",import.meta.url),"utf8");

test("client bundle does not expose owner Telegram ID or persistent internal profile UUID",()=>{
  const privateMarkers=[["778117","0049"].join(""),["74a352c0-5a26-46a8","-9b88-e71d0c3a9879"].join("")];
  assert.doesNotMatch(main,/FOUNDER_TELEGRAM_ID|FOUNDER_PROFILE_ID/);
  for(const marker of privateMarkers)assert.equal(main.includes(marker),false);
  assert.doesNotMatch(main,/profile-id[^<]*ID аккаунта/);
});

test("public profile visibility is stored and enforced server-side",()=>{
  assert.match(main,/show_public_profile/);
  assert.match(migration,/p\.show_public_profile=true/);
  assert.match(migration,/p\.show_public_profile=true\s*or/);
  assert.match(migration,/flamexbot_public_profiles_by_ids/);
});
