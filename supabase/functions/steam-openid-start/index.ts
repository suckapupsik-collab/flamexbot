import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const APP_URL = "https://flamexbot.pages.dev";
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY) {
    return reply({ error: "Unauthorized or service unavailable" }, 401);
  }
  try {
    const caller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: auth, error: authError } = await caller.auth.getUser(token);
    if (authError || !auth.user) return reply({ error: "Unauthorized" }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,is_banned").eq("id", auth.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.is_banned) return reply({ error: "Аккаунт недоступен для подключения Steam." }, 403);

    const state = crypto.randomUUID();
    const { error: sessionError } = await admin.from("flamexbot_steam_link_sessions").insert({
      state, user_id: auth.user.id,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    if (sessionError) throw sessionError;

    const callback = new URL("/functions/v1/steam-openid-callback", SUPABASE_URL);
    callback.searchParams.set("state", state);
    const openid = new URLSearchParams({
      "openid.ns": "http://specs.openid.net/auth/2.0",
      "openid.mode": "checkid_setup",
      "openid.return_to": callback.toString(),
      "openid.realm": new URL(APP_URL).origin + "/",
      "openid.identity": "http://specs.openid.net/auth/2.0/identifier_select",
      "openid.claimed_id": "http://specs.openid.net/auth/2.0/identifier_select",
    });
    return reply({ ok: true, redirect_url: "https://steamcommunity.com/openid/login?" + openid.toString() });
  } catch (error) {
    console.error("steam-openid-start:", error?.message ?? error);
    return reply({ error: "Не удалось начать подключение Steam." }, 500);
  }
});
