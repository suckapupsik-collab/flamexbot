import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function hmac(keyBytes: Uint8Array, value: string) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}
async function verifyInitData(initData: string) {
  if (!initData || initData.length > 16_384 || !BOT_TOKEN) throw new Error("Данные Telegram отсутствуют.");
  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash") ?? "";
  if (!/^[a-f0-9]{64}$/i.test(receivedHash)) throw new Error("Подпись Telegram отсутствует.");
  const pairs: string[] = [];
  params.forEach((value, key) => { if (key !== "hash") pairs.push(`${key}=${value}`); });
  pairs.sort();
  const secretKey = await hmac(new TextEncoder().encode("WebAppData"), BOT_TOKEN);
  const expected = hex(await hmac(secretKey, pairs.join("\n")));
  if (!constantTimeEqual(expected, receivedHash.toLowerCase())) throw new Error("Подпись Telegram недействительна.");
  const authDate = Number(params.get("auth_date"));
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate > now + 300 || now - authDate > 24 * 60 * 60) {
    throw new Error("Данные Telegram устарели. Закрой и заново открой Mini App.");
  }
  const rawUser = params.get("user");
  if (!rawUser) throw new Error("Telegram не передал данные пользователя.");
  const user = JSON.parse(rawUser);
  if (!Number.isSafeInteger(user?.id) || Number(user.id) <= 0 || !String(user.first_name ?? "").trim()) {
    throw new Error("Профиль Telegram некорректен.");
  }
  return user as { id: number; first_name: string; last_name?: string; username?: string; photo_url?: string };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization") ?? "";
  const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!accessToken) return json({ error: "Требуется активная сессия FLAMEXBOT." }, 401);

  try {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY || !BOT_TOKEN) {
      return json({ error: "Сервис профиля Telegram временно недоступен." }, 503);
    }
    const caller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: auth, error: authError } = await caller.auth.getUser(accessToken);
    if (authError || !auth.user) return json({ error: "Сессия FLAMEXBOT истекла." }, 401);

    const body = await req.json().catch(() => ({}));
    const telegramUser = await verifyInitData(String(body?.initData ?? ""));
    const telegramId = String(telegramUser.id);
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,telegram_id,username").eq("id", auth.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || String(profile.telegram_id ?? "") !== telegramId) {
      return json({ error: "Telegram-профиль не совпадает с текущим аккаунтом FLAMEXBOT." }, 403);
    }

    const telegramUsername = String(telegramUser.username ?? "").trim() || null;
    let profileUsername = telegramUsername || profile.username || `tg_${telegramId}`;
    if (telegramUsername) {
      const { data: usernameOwner, error: usernameError } = await admin.from("profiles")
        .select("id").eq("username", telegramUsername).neq("id", profile.id).maybeSingle();
      if (usernameError) throw usernameError;
      if (usernameOwner) profileUsername = profile.username || `tg_${telegramId}`;
    }
    const displayName = [telegramUser.first_name, telegramUser.last_name]
      .filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 80) || "Пользователь Telegram";
    const photoUrl = String(telegramUser.photo_url ?? "").trim() || null;
    const updatedAt = new Date().toISOString();
    const update = {
      telegram_username: telegramUsername,
      username: profileUsername,
      display_name: displayName,
      telegram_photo_url: photoUrl,
      avatar_url: photoUrl,
      updated_at: updatedAt,
    };
    const { error: saveError } = await admin.from("profiles").update(update).eq("id", profile.id);
    if (saveError) throw saveError;
    const { error: metadataError } = await admin.auth.admin.updateUserById(profile.id, {
      user_metadata: {
        ...auth.user.user_metadata,
        telegram_id: telegramId,
        telegram_username: telegramUsername,
        username: profileUsername,
        full_name: displayName,
        name: displayName,
        avatar_url: photoUrl || "",
        photo_url: photoUrl || "",
      },
    });
    if (metadataError) console.warn("Telegram profile metadata refresh failed:", metadataError.message);

    return json({
      ok: true,
      telegram_id: telegramId,
      telegram_username: telegramUsername,
      username: profileUsername,
      display_name: displayName,
      photo_url: photoUrl,
      updated_at: updatedAt,
    });
  } catch (error) {
    console.error("flamexbot-profile-sync:", (error as any)?.message ?? error);
    return json({ error: String((error as any)?.message ?? "Не удалось обновить профиль Telegram.").slice(0, 220) }, 400);
  }
});
