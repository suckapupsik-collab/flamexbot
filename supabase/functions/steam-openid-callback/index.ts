import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const STEAM_WEB_API_KEY = Deno.env.get("STEAM_WEB_API_KEY") ?? "";
const APP_URL = "https://flamexbot.pages.dev";
const redirect = (status: "linked" | "error", reason?: string) => {
  const url = new URL(APP_URL);
  url.searchParams.set("steam", status);
  if (reason) url.searchParams.set("steam_reason", reason);
  return Response.redirect(url.toString(), 302);
};

Deno.serve(async (req: Request) => {
  if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return redirect("error", "service_unavailable");
  const url = new URL(req.url);
  const state = url.searchParams.get("state") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(state)) return redirect("error", "invalid_state");

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const { data: session, error: sessionError } = await admin.from("flamexbot_steam_link_sessions")
      .select("state,user_id,expires_at,consumed_at").eq("state", state).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session || session.consumed_at || new Date(session.expires_at).getTime() <= Date.now()) {
      return redirect("error", "session_expired");
    }

    if (url.searchParams.get("openid.mode") !== "id_res") return redirect("error", "steam_auth_cancelled");
    const claimedId = url.searchParams.get("openid.claimed_id") ?? "";
    const identity = url.searchParams.get("openid.identity") ?? "";
    const openidNamespace = url.searchParams.get("openid.ns") ?? "";
    const openidEndpoint = url.searchParams.get("openid.op_endpoint") ?? "";
    const match = /^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})\/?$/i.exec(claimedId);
    if (openidNamespace !== "http://specs.openid.net/auth/2.0"
        || !/^https:\/\/steamcommunity\.com\/openid\/login\/?$/i.test(openidEndpoint)
        || !match || identity !== claimedId) return redirect("error", "invalid_steam_identity");

    const returnTo = url.searchParams.get("openid.return_to") ?? "";
    const expectedReturnTo = new URL("/functions/v1/steam-openid-callback", SUPABASE_URL);
    expectedReturnTo.searchParams.set("state", state);
    if (returnTo !== expectedReturnTo.toString()) return redirect("error", "invalid_return_url");

    const verification = new URLSearchParams();
    for (const [key, value] of url.searchParams.entries()) {
      if (key.startsWith("openid.") && key !== "openid.mode") verification.set(key, value);
    }
    verification.set("openid.mode", "check_authentication");
    const verifyResponse = await fetch("https://steamcommunity.com/openid/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: verification.toString(),
      signal: AbortSignal.timeout(10000),
    });
    const verifyText = await verifyResponse.text();
    if (!verifyResponse.ok || !/^is_valid:true\s*$/m.test(verifyText)) {
      return redirect("error", "steam_signature_invalid");
    }

    const { data: userId, error: consumeError } = await admin.rpc("consume_flamexbot_steam_link_session", { p_state: state });
    if (consumeError) throw consumeError;
    if (userId !== session.user_id) return redirect("error", "session_expired");

    const steamId = match[1];
    let personaName: string | null = null;
    let avatarUrl: string | null = null;
    let profileUrl: string | null = null;
    let visibilityState: "public" | "private" | "unknown" = "unknown";
    let games: Array<Record<string, unknown>> = [];
    let gameCount = 0;
    let libraryUnavailable = false;

    if (STEAM_WEB_API_KEY) {
      // OpenID already proves ownership of this SteamID. API enrichment is best-effort:
      // temporary Steam API failures must never undo a valid account link.
      try {
        const summaryUrl = new URL("https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/");
        summaryUrl.searchParams.set("key", STEAM_WEB_API_KEY);
        summaryUrl.searchParams.set("steamids", steamId);
        const summaryResponse = await fetch(summaryUrl, { signal: AbortSignal.timeout(9000) });
        if (!summaryResponse.ok) throw new Error("Steam profile endpoint returned " + summaryResponse.status);
        const summaryData = await summaryResponse.json();
        const player = summaryData?.response?.players?.[0];
        if (player && String(player.steamid) === steamId) {
          personaName = typeof player.personaname === "string" ? player.personaname.slice(0, 100) : null;
          avatarUrl = typeof player.avatarfull === "string" && player.avatarfull.startsWith("https://") ? player.avatarfull : null;
          profileUrl = typeof player.profileurl === "string" && player.profileurl.startsWith("https://") ? player.profileurl : null;
          visibilityState = Number(player.communityvisibilitystate) === 3 ? "public"
            : [1, 2].includes(Number(player.communityvisibilitystate)) ? "private" : "unknown";
        }
      } catch (error) {
        console.warn("Steam profile enrichment unavailable:", error?.message ?? error);
      }

      try {
        const gamesUrl = new URL("https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/");
        gamesUrl.searchParams.set("key", STEAM_WEB_API_KEY);
        gamesUrl.searchParams.set("steamid", steamId);
        gamesUrl.searchParams.set("include_appinfo", "true");
        gamesUrl.searchParams.set("include_played_free_games", "true");
        const gamesResponse = await fetch(gamesUrl, { signal: AbortSignal.timeout(12000) });
        if (!gamesResponse.ok) throw new Error("Steam library endpoint returned " + gamesResponse.status);
        const gamesData = await gamesResponse.json();
        if (!gamesData?.response || !Array.isArray(gamesData.response.games)) {
          libraryUnavailable = true;
        } else {
          const sourceGames = gamesData.response.games;
          gameCount = Math.max(0, Number(gamesData.response.game_count) || sourceGames.length);
          games = sourceGames
            .map((game: any) => ({
              app_id: Number(game.appid) || 0,
              name: String(game.name ?? "Unknown game").slice(0, 160),
              playtime_minutes: Math.max(0, Number(game.playtime_forever) || 0),
              icon_hash: String(game.img_icon_url ?? "").slice(0, 128),
            }))
            .filter((game: any) => game.app_id > 0)
            .sort((a: any, b: any) => b.playtime_minutes - a.playtime_minutes)
            .slice(0, 1000);
        }
      } catch (error) {
        libraryUnavailable = true;
        console.warn("Steam library enrichment unavailable:", error?.message ?? error);
      }
    }

    const syncedAt = STEAM_WEB_API_KEY ? new Date().toISOString() : null;
    const totalPlaytimeMinutes = games.reduce((sum: number, game: any) =>
      sum + Math.max(0, Number(game.playtime_minutes) || 0), 0);
    const { error: upsertError } = await admin.from("flamexbot_steam_accounts").upsert({
      user_id: userId,
      steam_id: steamId,
      persona_name: personaName,
      avatar_url: avatarUrl,
      profile_url: profileUrl,
      visibility_state: visibilityState,
      game_count: gameCount,
      owned_games: games,
      total_playtime_minutes: totalPlaytimeMinutes,
      game_achievements: [],
      sync_error: !STEAM_WEB_API_KEY ? "api_key_missing" : visibilityState !== "public" ? "private_profile" : libraryUnavailable ? "library_unavailable" : !personaName ? "steam_api_unavailable" : null,
      last_synced_at: syncedAt,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    if (upsertError) {
      console.error("Steam account save failed:", upsertError.message);
      return redirect("error", "steam_account_already_linked");
    }
    return redirect("linked", STEAM_WEB_API_KEY ? undefined : "api_key_missing");
  } catch (error) {
    console.error("steam-openid-callback:", error?.message ?? error);
    return redirect("error", "connection_failed");
  }
});
