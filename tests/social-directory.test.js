import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const main=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
const migration=await readFile(new URL("../supabase/migrations/20261231103000_flamexbot_social_directory_titles_and_2026_recap.sql",import.meta.url),"utf8");

test("public directory and friendship cards use server-filtered public profile summaries",()=>{
  assert.match(main,/async function renderPublicUsers\(host\)/);
  assert.match(main,/list_flamexbot_public_profiles/);
  assert.match(main,/flamexbot_public_profiles_by_ids/);
  assert.match(main,/search_flamexbot_profiles/);
  const start=main.indexOf("async function renderFriends(host)");
  const end=main.indexOf("\nasync function renderStreaks",start);
  const friends=main.slice(start,end);
  assert.doesNotMatch(friends,/from\('profiles'\)\.select/);
  assert.match(migration,/show_public_profile boolean not null default true/);
});

test("developer, developer friend and Premium titles are computed by trusted database state",()=>{
  assert.match(migration,/then 'developer'/);
  assert.match(migration,/then 'developer_friend'/);
  assert.match(migration,/then 'premium'/);
  assert.match(migration,/remove_flamexbot_friend/);
  assert.match(main,/titleMarkup\(state\.profileTitles/);
  assert.match(main,/titleMarkup\(profile\.title_codes/);
});

test("friend requests generate notifications and accepted friendships can be removed safely",()=>{
  assert.match(migration,/friend_request_notification/);
  assert.match(migration,/friend_request_response_notification/);
  assert.match(main,/respond_flamexbot_friend_request/);
  assert.match(migration,/remove_flamexbot_friend/);
  assert.match(main,/data-friend-response="accepted"/);
  assert.match(main,/remove_flamexbot_friend/);
});

test("year recap is user-scoped, uses Moscow time and marks incomplete coverage",()=>{
  assert.match(migration,/get_flamexbot_2026_recap/);
  assert.match(migration,/Europe\/Moscow/);
  assert.match(migration,/'history_complete',false/);
  assert.match(migration,/'commands_used',null/);
  assert.match(main,/async function renderYearRecap\(host\)/);
  assert.match(main,/get_flamexbot_2026_recap/);
  assert.doesNotMatch(main,/Использовано команд|Создано личных стикеров|Создано цитат/);
  assert.doesNotMatch(main,/data\\.commands_used|data\\.personal_stickers_created|data\\.quotes_created/);
});
