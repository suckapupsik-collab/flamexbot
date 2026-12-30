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
const api = (method: string) => "https://api.telegram.org/bot" + BOT_TOKEN + "/" + method;

async function telegram(method: string, payload: Record<string, unknown> = {}) {
  const response = await fetch(api(method), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    const error = new Error(result.description || "Telegram API request failed");
    Object.assign(error, { telegramCode: result.error_code || response.status });
    throw error;
  }
  return result.result;
}
function normalizeTitle(value: unknown) {
  const suffix = " Стикер пак | by @flamexgame";
  let title = String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  title = title.replace(/\s*\|\s*by\s+@flamexgame$/i, "").replace(/\s+Стикер пак$/i, "").trim();
  const maxPrefix = 64 - Array.from(suffix).length;
  title = Array.from(title).slice(0, maxPrefix).join("").trim();
  if (title.length < 1) throw new Error("Название набора не может быть пустым.");
  return title + suffix;
}
function safeMime(response: Response, filePath: string) {
  const header = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (["image/png", "image/jpeg", "image/webp"].includes(header)) return header;
  const path = filePath.toLowerCase();
  return path.endsWith(".png") ? "image/png" : path.endsWith(".webp") ? "image/webp" : "image/jpeg";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY || !BOT_TOKEN) {
    return json({ error: "Сервис стикеров временно недоступен." }, 503);
  }

  try {
    const caller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: auth, error: authError } = await caller.auth.getUser(token);
    if (authError || !auth.user) return json({ error: "Сессия истекла. Войди в FLAMEXBOT заново." }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,telegram_id,telegram_username,username,display_name")
      .eq("id", auth.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile?.telegram_id || !/^\d+$/.test(String(profile.telegram_id))) {
      return json({ error: "Сначала привяжи Telegram к аккаунту FLAMEXBOT." }, 409);
    }

    const telegramId = String(profile.telegram_id);
    const { data: registry, error: registryError } = await admin.from("flamexbot_sticker_packs")
      .select("id,telegram_user_id,owner_username,owner_display_name,sticker_set_name,expected_title,is_active,last_checked_at,last_error")
      .eq("telegram_user_id", telegramId).eq("is_active", true).maybeSingle();
    if (registryError) throw registryError;

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "get");
    if (!registry) {
      if (action === "get") return json({ pack: null, stickers: [] });
      return json({ error: "Стикер-пак ещё не создан. Ответь на фотографию командой .sticker в Business-чате." }, 404);
    }

    if (action === "get" || action === "preview") {
      const set = await telegram("getStickerSet", { name: registry.sticker_set_name });
      if (action === "get") {
        return json({
          pack: {
            title: set.title,
            name: set.name,
            link: "https://t.me/addstickers/" + set.name,
            expected_title: registry.expected_title,
            last_checked_at: registry.last_checked_at,
            sticker_count: Array.isArray(set.stickers) ? set.stickers.length : 0,
          },
          stickers: (set.stickers ?? []).map((sticker: any, index: number) => ({
            file_id: sticker.file_id,
            file_unique_id: sticker.file_unique_id,
            emoji: sticker.emoji || sticker.emoji_list?.[0] || "✨",
            emoji_list: sticker.emoji_list || (sticker.emoji ? [sticker.emoji] : []),
            keywords: sticker.keywords || [],
            width: sticker.width,
            height: sticker.height,
            position: index,
          })),
        });
      }
      const fileId = String(body?.file_id ?? "");
      const sticker = (set.stickers ?? []).find((item: any) => item.file_id === fileId);
      if (!sticker || !fileId) return json({ error: "Стикер не найден в твоём наборе." }, 404);
      const file = await telegram("getFile", { file_id: fileId });
      if (!file?.file_path || Number(file.file_size || 0) > 5 * 1024 * 1024) return json({ error: "Файл стикера недоступен или слишком большой." }, 413);
      const response = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + file.file_path, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) return json({ error: "Не удалось получить изображение из Telegram." }, 502);
      const headers = new Headers(cors);
      headers.set("Content-Type", safeMime(response, file.file_path));
      headers.set("Cache-Control", "private, max-age=300");
      headers.set("Content-Disposition", "inline; filename=flamex-sticker");
      return new Response(response.body, { status: 200, headers });
    }

    if (action === "rename") {
      const title = normalizeTitle(body?.title);
      await telegram("setStickerSetTitle", { name: registry.sticker_set_name, title });
      const { error } = await admin.from("flamexbot_sticker_packs").update({
        expected_title: title,
        owner_username: profile.telegram_username || profile.username || registry.owner_username,
        owner_display_name: profile.display_name || registry.owner_display_name,
        last_checked_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      }).eq("telegram_user_id", telegramId);
      if (error) throw error;
      return json({ ok: true, title });
    }

    const set = await telegram("getStickerSet", { name: registry.sticker_set_name });
    const fileId = String(body?.file_id ?? "");
    const sticker = (set.stickers ?? []).find((item: any) => item.file_id === fileId);
    if (!sticker || !fileId) return json({ error: "Стикер не найден в твоём наборе." }, 404);

    if (action === "edit") {
      const emojiList = Array.isArray(body?.emoji_list)
        ? body.emoji_list.map((item: unknown) => String(item).trim()).filter(Boolean).slice(0, 20)
        : [];
      const keywords = Array.isArray(body?.keywords)
        ? body.keywords.map((item: unknown) => String(item).trim()).filter(Boolean).slice(0, 20)
        : [];
      if (emojiList.length < 1 || emojiList.some((item: string) => Array.from(item).length > 64)) {
        return json({ error: "Добавь хотя бы один допустимый эмодзи." }, 400);
      }
      if (keywords.some((item: string) => Array.from(item).length > 64) ||
          keywords.reduce((total: number, item: string) => total + Array.from(item).length, 0) > 64) {
        return json({ error: "Общая длина ключевых слов для одного стикера не должна превышать 64 символа." }, 400);
      }
      await telegram("setStickerEmojiList", { sticker: fileId, emoji_list: emojiList });
      await telegram("setStickerKeywords", { sticker: fileId, keywords });
      return json({ ok: true });
    }

    if (action === "move") {
      const position = Number(body?.position);
      if (!Number.isInteger(position) || position < 0 || position >= (set.stickers ?? []).length) {
        return json({ error: "Укажи корректную позицию стикера." }, 400);
      }
      await telegram("setStickerPositionInSet", { sticker: fileId, position });
      return json({ ok: true });
    }

    if (action === "delete") {
      if ((set.stickers ?? []).length <= 1) return json({ error: "В наборе должен остаться хотя бы один стикер." }, 409);
      await telegram("deleteStickerFromSet", { sticker: fileId });
      return json({ ok: true });
    }

    return json({ error: "Неизвестное действие." }, 400);
  } catch (error) {
    const message = (error as any)?.message ?? String(error);
    console.error("flamexbot-sticker-packs:", message);
    return json({ error: message.length > 220 ? "Не удалось выполнить действие со стикер-паком." : message }, 500);
  }
});
