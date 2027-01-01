import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const STEAM_WEB_API_KEY = Deno.env.get("STEAM_WEB_API_KEY") ?? "";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

async function steamJson(url: URL, timeoutMs = 10000) {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error("Steam API request failed (" + response.status + ")");
  const data = await response.json();
  if (!data || typeof data !== "object") throw new Error("Invalid Steam API response");
  return data;
}

function buildSteamUrl(path: string, params: Record<string, string>) {
  const url = new URL("https://api.steampowered.com/" + path);
  url.searchParams.set("key", STEAM_WEB_API_KEY);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

function normalizeGame(game: any) {
  return {
    app_id: Number(game.appid) || 0,
    name: String(game.name ?? "Unknown game").slice(0, 160),
    playtime_minutes: Math.max(0, Number(game.playtime_forever) || 0),
    icon_hash: String(game.img_icon_url ?? "").slice(0, 128),
  };
}

async function loadGameDetails(steamId: string, game: any) {
  const appId = String(Number(game.app_id));
  const [achievementResult, statsResult] = await Promise.allSettled([
    steamJson(buildSteamUrl("ISteamUserStats/GetPlayerAchievements/v1/", {
      steamid: steamId, appid: appId, l: "english",
    })),
    steamJson(buildSteamUrl("ISteamUserStats/GetUserStatsForGame/v2/", {
      steamid: steamId, appid: appId,
    })),
  ]);

  const playerStats = achievementResult.status === "fulfilled"
    ? achievementResult.value?.playerstats
    : null;
  const rawAchievements = playerStats?.success === true && Array.isArray(playerStats?.achievements)
    ? playerStats.achievements
    : [];
  const achievements = rawAchievements.map((item: any) => ({
    api_name: String(item.apiname ?? "").slice(0, 160),
    name: String(item.name ?? item.apiname ?? "Achievement").slice(0, 160),
    description: String(item.description ?? "").slice(0, 500),
    achieved: Number(item.achieved) === 1,
    unlock_time: Math.max(0, Number(item.unlocktime) || 0),
  }));
  const unlocked = achievements.filter((item: any) => item.achieved).length;

  const statsPayload = statsResult.status === "fulfilled"
    ? statsResult.value?.playerstats
    : null;
  const stats = Array.isArray(statsPayload?.stats)
    ? statsPayload.stats.slice(0, 100).map((item: any) => ({
        name: String(item.name ?? "").slice(0, 160),
        value: typeof item.value === "number" || typeof item.value === "string" ? item.value : null,
      }))
    : [];

  return {
    app_id: Number(game.app_id),
    game_name: String(game.name ?? "Game").slice(0, 160),
    achievements_available: achievements.length,
    achievements_unlocked: unlocked,
    achievement_percent: achievements.length ? Math.round((unlocked / achievements.length) * 1000) / 10 : null,
    achievements: achievements.filter((item: any) => item.achieved).slice(0, 50),
    stats,
    achievements_status: achievementResult.status === "fulfilled" && playerStats?.success === true ? "available" : "unavailable",
    stats_status: statsResult.status === "fulfilled" && Array.isArray(statsPayload?.stats) ? "available" : "unavailable",
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY) {
    return reply({ error: "unauthorized" }, 401);
  }

  try {
    const caller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: auth, error: authError } = await caller.auth.getUser(token);
    if (authError || !auth.user) return reply({ error: "unauthorized" }, 401);
    if (!STEAM_WEB_API_KEY) {
      return reply({
        error: "steam_api_key_missing",
        message: "Steam подключён, но сервис статистики временно недоступен. Попробуй позже.",
      }, 503);
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,is_banned").eq("id", auth.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.is_banned) return reply({ error: "account_unavailable" }, 403);

    const { data: account, error: accountError } = await admin.from("flamexbot_steam_accounts")
      .select("steam_id").eq("user_id", auth.user.id).maybeSingle();
    if (accountError) throw accountError;
    if (!account?.steam_id || !/^\d{17}$/.test(String(account.steam_id))) {
      return reply({ error: "steam_not_linked", message: "Сначала подключи Steam." }, 409);
    }
    const steamId = String(account.steam_id);

    const summary = await steamJson(buildSteamUrl("ISteamUser/GetPlayerSummaries/v2/", { steamids: steamId }));
    const player = summary?.response?.players?.[0];
    if (!player || String(player.steamid) !== steamId) {
      return reply({ error: "steam_profile_unavailable", message: "Steam не вернул подтверждённый профиль." }, 502);
    }
    const visibility = Number(player.communityvisibilitystate) === 3 ? "public"
      : [1, 2].includes(Number(player.communityvisibilitystate)) ? "private" : "unknown";
    const syncedAt = new Date().toISOString();
    const profileValues = {
      persona_name: typeof player.personaname === "string" ? player.personaname.slice(0, 100) : null,
      avatar_url: typeof player.avatarfull === "string" && player.avatarfull.startsWith("https://") ? player.avatarfull : null,
      profile_url: typeof player.profileurl === "string" && player.profileurl.startsWith("https://") ? player.profileurl : null,
      visibility_state: visibility,
      updated_at: syncedAt,
    };

    if (visibility !== "public") {
      const { error } = await admin.from("flamexbot_steam_accounts").update({
        ...profileValues,
        game_count: 0,
        owned_games: [],
        total_playtime_minutes: 0,
        game_achievements: [],
        steam_level: null,
        recent_games: [],
        last_synced_at: syncedAt,
        sync_error: "private_profile",
      }).eq("user_id", auth.user.id);
      if (error) throw error;
      return reply({
        ok: true, private_profile: true, visibility_state: visibility,
        message: "Профиль Steam закрыт. Открой настройки приватности Steam, чтобы FLAMEXBOT мог получить библиотеку и достижения.",
        last_synced_at: syncedAt,
      });
    }

    const [gamesResult, levelResult, recentResult] = await Promise.allSettled([
      steamJson(buildSteamUrl("IPlayerService/GetOwnedGames/v1/", {
        steamid: steamId, include_appinfo: "true", include_played_free_games: "true",
      }), 15000),
      steamJson(buildSteamUrl("IPlayerService/GetSteamLevel/v1/", { steamid: steamId })),
      steamJson(buildSteamUrl("IPlayerService/GetRecentlyPlayedGames/v1/", { steamid: steamId, count: "10" })),
    ]);
    const gamesData = gamesResult.status === "fulfilled" ? gamesResult.value : null;
    const steamLevelValue = levelResult.status === "fulfilled" ? Number(levelResult.value?.response?.player_level) : NaN;
    const steamLevel = Number.isInteger(steamLevelValue) && steamLevelValue >= 0 ? steamLevelValue : null;
    const recentRaw = recentResult.status === "fulfilled" && Array.isArray(recentResult.value?.response?.games)
      ? recentResult.value.response.games : [];
    const recentGames = recentRaw.map((game: any) => ({
      app_id: Math.max(0, Number(game.appid) || 0),
      name: String(game.name ?? "Unknown game").slice(0, 160),
      playtime_2weeks_minutes: Math.max(0, Number(game.playtime_2weeks) || 0),
      playtime_forever_minutes: Math.max(0, Number(game.playtime_forever) || 0),
      icon_hash: String(game.img_icon_url ?? "").slice(0, 128),
    })).filter((game: any) => game.app_id > 0).slice(0, 10);
    if (!gamesData?.response || !Array.isArray(gamesData.response.games)) {
      const { error } = await admin.from("flamexbot_steam_accounts").update({
        ...profileValues,
        game_count: 0,
        owned_games: [],
        total_playtime_minutes: 0,
        game_achievements: [],
        steam_level: steamLevel,
        recent_games: recentGames,
        last_synced_at: syncedAt,
        sync_error: "library_unavailable",
      }).eq("user_id", auth.user.id);
      if (error) throw error;
      return reply({
        ok: true, library_unavailable: true, visibility_state: visibility,
        message: "Steam не предоставил список игр. Проверь отдельную настройку приватности библиотеки.",
        last_synced_at: syncedAt,
      });
    }
    const games = gamesData.response.games.map(normalizeGame)
      .filter((game: any) => game.app_id > 0)
      .sort((a: any, b: any) => b.playtime_minutes - a.playtime_minutes)
      .slice(0, 1000);
    const totalPlaytime = games.reduce((sum: number, game: any) => sum + game.playtime_minutes, 0);

    // Per-game achievements and user stats are optional Steam endpoints. Query only the
    // five most-played games to keep the sync bounded and avoid unnecessary API traffic.
    const detailResults = await Promise.allSettled(games.slice(0, 5).map((game: any) => loadGameDetails(steamId, game)));
    const details = detailResults
      .filter((result: any) => result.status === "fulfilled")
      .map((result: any) => result.value);
    const detailFailures = detailResults.filter((result: any) => result.status === "rejected").length;
    const achievementsUnlocked = details.reduce((sum: number, item: any) => sum + item.achievements_unlocked, 0);

    const { error: saveError } = await admin.from("flamexbot_steam_accounts").update({
      ...profileValues,
      game_count: Math.max(0, Number(gamesData.response.game_count) || games.length),
      owned_games: games,
      total_playtime_minutes: totalPlaytime,
      game_achievements: details,
      steam_level: steamLevel,
      recent_games: recentGames,
      last_synced_at: syncedAt,
      sync_error: detailFailures ? "partial_game_details" : null,
    }).eq("user_id", auth.user.id);
    if (saveError) throw saveError;

    return reply({
      ok: true,
      private_profile: false,
      game_count: games.length,
      total_playtime_minutes: totalPlaytime,
      detail_games: details.length,
      achievements_unlocked: achievementsUnlocked,
      steam_level: steamLevel,
      recent_games_count: recentGames.length,
      partial: detailFailures > 0 || steamLevel === null || recentResult.status !== "fulfilled" || details.some((item: any) => item.achievements_status === "unavailable" || item.stats_status === "unavailable"),
      last_synced_at: syncedAt,
    });
  } catch (error) {
    console.error("steam-sync:", String((error as any)?.message ?? error).slice(0, 300));
    return reply({ error: "steam_sync_failed", message: "Не удалось синхронизировать Steam. Проверь API key и повтори попытку." }, 502);
  }
});
