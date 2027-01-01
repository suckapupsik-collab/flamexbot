import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const CHANNEL = "@flamexbot1";
const APP_ORIGIN = "https://flamexbot.pages.dev";
const headers = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]!));
const list = (value: unknown) => Array.isArray(value) ? value.filter(x => typeof x === "string" && x.trim()).slice(0, 20) : [];

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    const origin = req.headers.get("Origin") ?? "";
    if (origin && origin !== APP_ORIGIN) return new Response(null, { status: 403, headers });
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const origin = req.headers.get("Origin") ?? "";
  if (origin && origin !== APP_ORIGIN) return json({ error: "origin_not_allowed" }, 403);
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !BOT_TOKEN) return json({ error: "publication_unavailable" }, 503);

  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return json({ error: "unauthorized" }, 401);
  const caller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: auth, error: authError } = await caller.auth.getUser(token);
  if (authError || !auth.user) return json({ error: "unauthorized" }, 401);
  const { data: owner, error: ownerError } = await caller.rpc("flamexbot_is_current_user_owner");
  if (ownerError || owner !== true) return json({ error: "forbidden" }, 403);

  let releaseId = "";
  try {
    const body = await req.json();
    releaseId = String(body?.release_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(releaseId)) return json({ error: "invalid_release" }, 400);
    const { data: claimed, error: claimError } = await caller.rpc("admin_claim_flamexbot_release", { p_id: releaseId });
    if (claimError) throw claimError;
    const release = Array.isArray(claimed) ? claimed[0] : null;
    if (!release) return json({ error: "release_already_processed" }, 409);

    const groups = [
      ["✨ Новые возможности", list(release.new_features)],
      ["🛠 Исправления", list(release.fixes)],
      ["🚀 Улучшения", list(release.improvements)],
      ["🔐 Безопасность", list(release.security_changes)],
      ["🎨 Дизайн", list(release.design_changes)],
    ];
    const sections = groups.filter(([, items]) => items.length)
      .map(([heading, items]) => "<b>" + heading + "</b>\n" + items.map(item => "• " + escapeHtml(item)).join("\n"));
    const message = [
      "🔥 <b>FLAMEXBOT — ОБНОВЛЕНИЕ " + escapeHtml(release.version) + "</b>",
      "",
      "<b>" + escapeHtml(release.title) + "</b>",
      escapeHtml(release.summary),
      ...sections.flatMap(section => ["", section]),
      "",
      escapeHtml(release.release_notes),
      "",
      "🚀 Обновление уже доступно!",
      "<b>FLAMEXBOT — больше возможностей каждый день.</b>",
    ].join("\n").slice(0, 4096);

    const telegramResponse = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/sendMessage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: CHANNEL, text: message, parse_mode: "HTML", disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    const telegram = await telegramResponse.json();
    if (!telegramResponse.ok || telegram?.ok !== true || !telegram?.result?.message_id) {
      const reason = String(telegram?.description ?? "Telegram rejected the release").slice(0, 450);
      await caller.rpc("admin_finish_flamexbot_release", { p_id: releaseId, p_success: false, p_error: reason });
      return json({ error: "telegram_publish_failed", message: "Telegram не принял публикацию. Релиз сохранён для повторной попытки." }, 502);
    }
    const messageId = Number(telegram.result.message_id);
    const url = "https://t.me/flamexbot1/" + messageId;
    const { data: finished, error: finishError } = await caller.rpc("admin_finish_flamexbot_release", {
      p_id: releaseId, p_success: true, p_message_id: messageId, p_telegram_url: url,
    });
    if (finishError || finished !== true) {
      console.error("Release published but database finalization failed", releaseId, messageId, finishError?.message);
      return json({ error: "publication_record_pending", message: "Пост отправлен, но запись ещё не подтверждена. Не запускай повторную публикацию; обратись к владельцу." }, 503);
    }
    return json({ ok: true, message_id: messageId, url });
  } catch (error) {
    console.error("flamexbot-release-publish:", error?.message ?? error);
    if (releaseId) {
      await caller.rpc("admin_finish_flamexbot_release", { p_id: releaseId, p_success: false, p_error: "Internal publication error" });
    }
    return json({ error: "publication_failed", message: "Не удалось опубликовать обновление." }, 500);
  }
});
