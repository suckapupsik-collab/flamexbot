import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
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

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,is_banned").eq("id", auth.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.is_banned) return reply({ error: "account_unavailable" }, 403);

    const [{ error: accountError }, { error: sessionError }] = await Promise.all([
      admin.from("flamexbot_steam_accounts").delete().eq("user_id", auth.user.id),
      admin.from("flamexbot_steam_link_sessions").delete().eq("user_id", auth.user.id),
    ]);
    if (accountError) throw accountError;
    if (sessionError) throw sessionError;
    return reply({ ok: true, unlinked: true });
  } catch (error) {
    console.error("steam-unlink:", String((error as any)?.message ?? error).slice(0, 300));
    return reply({ error: "steam_unlink_failed", message: "Не удалось отвязать Steam." }, 500);
  }
});
