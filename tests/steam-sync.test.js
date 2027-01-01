import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const [sync, unlink, callback, main, migration] = await Promise.all([
  read("../supabase/functions/steam-sync/index.ts"),
  read("../supabase/functions/steam-unlink/index.ts"),
  read("../supabase/functions/steam-openid-callback/index.ts"),
  read("../src/main.js"),
  read("../supabase/migrations/20270102080000_steam_game_stats_and_sync.sql"),
]);

test("Steam sync authenticates the FLAMEXBOT user and only syncs their own linked Steam account", () => {
  assert.match(sync, /caller\.auth\.getUser\(token\)/);
  assert.match(sync, /eq\("user_id", auth\.user\.id\)/);
  assert.match(sync, /STEAM_WEB_API_KEY/);
  assert.match(sync, /GetPlayerSummaries\/v2/);
  assert.match(sync, /GetOwnedGames\/v1/);
  assert.match(sync, /GetPlayerAchievements\/v1/);
  assert.match(sync, /GetUserStatsForGame\/v2/);
  assert.match(sync, /visibility !== "public"/);
  assert.match(sync, /library_unavailable/);
  assert.match(sync, /games\.slice\(0, 5\)/);
  assert.match(sync, /GetSteamLevel\/v1/);
  assert.match(sync, /GetRecentlyPlayedGames\/v1/);
  assert.match(sync, /recent_games: recentGames/);
  assert.match(main, /Уровень Steam/);
  assert.match(main, /RECENTLY PLAYED/);
  assert.match(callback, /libraryUnavailable/);
  assert.match(main, /libraryUnavailable/);
});

test("Steam sync never exposes the API key and clears stale library data for private profiles", () => {
  assert.match(sync, /Cache-Control.*no-store/);
  assert.match(sync, /game_achievements: \[\]/);
  assert.match(sync, /total_playtime_minutes: 0/);
});

test("Steam unlink deletes only the authenticated user's Steam link and pending link states", () => {
  assert.match(unlink, /caller\.auth\.getUser\(token\)/);
  assert.match(unlink, /flamexbot_steam_accounts"\)\.delete\(\)\.eq\("user_id", auth\.user\.id\)/);
  assert.match(unlink, /flamexbot_steam_link_sessions"\)\.delete\(\)\.eq\("user_id", auth\.user\.id\)/);
});

test("Steam Mini App exposes sync, achievements, privacy state and unlink controls", () => {
  assert.match(main, /steam-sync/);
  assert.match(main, /steam-unlink/);
  assert.match(main, /game_achievements/);
  assert.match(main, /Закрытый профиль/);
  assert.doesNotMatch(main.slice(main.indexOf("async function renderSteam(host)"), main.indexOf("\n\nfunction seasonLocalDateTime")), /STEAM_WEB_API_KEY|SteamID64|Supabase|Edge Function/);
});

test("Steam statistics storage is private and bounded to JSON arrays", () => {
  assert.match(migration, /total_playtime_minutes bigint not null default 0/);
  assert.match(migration, /game_achievements jsonb not null default '\[\]'::jsonb/);
  assert.match(migration, /sync_error text/);
});

test("Steam OpenID linking survives optional Steam Web API outages", () => {
  assert.match(callback, /OpenID already proves ownership/);
  assert.match(callback, /Steam profile enrichment unavailable/);
  assert.match(callback, /Steam library enrichment unavailable/);
  assert.match(callback, /steam_api_unavailable/);
  assert.match(sync, /сервис статистики временно недоступен/i);
});
