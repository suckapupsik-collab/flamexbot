import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const main=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
const migration=await readFile(new URL("../supabase/migrations/20261231120000_public_username_checks_secure_titles_and_avatars.sql",import.meta.url),"utf8");

test("the old Founder badge is not part of user-visible badge metadata",()=>{
  const start=main.indexOf("const BADGE_META = {");
  const end=main.indexOf("\n};",start);
  const metadata=main.slice(start,end);
  assert.doesNotMatch(metadata,/founder|Основатель/);
  assert.match(main,/\['founder','developer','premium'\]\.includes\(code\)/);
  assert.match(main,/profileBadges=\(badgesResult\.data\|\|\[\]\)\.map\(x=>x\.badge_code\)\.filter/);
});

test("developer access is derived from the protected title, not a client badge",()=>{
  assert.match(main,/function isFounderProfile[\s\S]*profileTitles[\s\S]*title_codes/);
  assert.doesNotMatch(main,/profileBadges[^;]+includes\('founder'\)/);
  assert.match(migration,/owner_telegram_id/);
  assert.match(migration,/private\.get_flamexbot_owner_profile_id/);
  assert.match(migration,/private\.is_flamexbot_owner/);
  assert.match(migration,/private\.is_flamexbot_developer_friend/);
  const ownerProfileMarker=["74a352c0-5a26-46a8","-9b88-e71d0c3a9879"].join("");
  assert.equal(migration.includes(ownerProfileMarker),false);
});

test("public RPCs filter legacy founder and premium badge rows and derive three titles",()=>{
  assert.match(migration,/badge_code not in \('founder','developer','premium'\)/);
  assert.match(migration,/then 'developer_friend'/);
  assert.match(migration,/then 'premium'/);
  assert.match(main,/const TITLE_META = \{/);
  assert.match(main,/developer_friend:/);
  assert.match(main,/premium:/);
});

test("top profile name rows do not append icon-only title chips",async()=>{
 const source=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
 const start=source.indexOf("function updateHeaderProfile()");
 const end=source.indexOf("function closeProfileMenu()",start);
 const block=source.slice(start,end);
 assert.match(block,/if\(name\)name\.innerHTML=esc\(displayName\)\+verifiedMarkMarkup/);
 assert.match(block,/if\(triggerName\)triggerName\.innerHTML=esc\(displayName\)\+verifiedMarkMarkup/);
 assert.doesNotMatch(block,/if\((?:name|triggerName)\)[^;]*titleMarkup/);
 assert.match(block,/if\(badges\)badges\.innerHTML=badgeMarkup\(state\.profileBadges\)\+titleMarkup\(state\.profileTitles\)/);
 assert.doesNotMatch(source,/id="top-profile-badges"/);
 assert.doesNotMatch(block,/top-profile-badges|triggerBadges/);
});
