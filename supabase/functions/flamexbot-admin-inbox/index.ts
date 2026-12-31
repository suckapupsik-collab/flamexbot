import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY || !BOT_TOKEN) {
    return response({ error: "Unauthorized or service unavailable" }, 401);
  }
  try {
    const caller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await caller.auth.getUser(token);
    if (authError || !authData.user) return response({ error: "Unauthorized" }, 401);
    const { data: allowed, error: accessError } = await caller.rpc("is_flamexbot_admin");
    if (accessError || allowed !== true) return response({ error: "Forbidden" }, 403);
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "list");

    if (action === "inbox_start") {
      const targetUserId = String(body?.target_user_id ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(targetUserId)) return response({ error: "Invalid target_user_id" }, 400);
      const { data: target, error: targetError } = await admin.from("profiles")
        .select("id,telegram_id,telegram_username,username,display_name")
        .eq("id", targetUserId).maybeSingle();
      if (targetError) throw targetError;
      if (!target) return response({ error: "Пользователь не найден." }, 404);
      if (!target.telegram_id || !/^\d+$/.test(String(target.telegram_id))) {
        return response({ error: "У пользователя не привязан Telegram." }, 409);
      }
      const now = new Date().toISOString();
      const { data: chat, error: chatError } = await admin.from("flamexbot_bot_inbox_chats").upsert({
        telegram_chat_id: String(target.telegram_id), telegram_user_id: String(target.telegram_id),
        username: target.telegram_username || target.username || null,
        first_name: target.display_name || target.username || "Пользователь",
        last_message_preview: "Диалог открыт администрацией", last_message_at: now, updated_at: now,
      }, { onConflict: "telegram_chat_id" })
        .select("id,telegram_chat_id,telegram_user_id,username,first_name,last_name,last_message_preview,last_message_at,unread_count,photo_url,avatar_refreshed_at").single();
      if (chatError) throw chatError;
      return response({ ok: true, chat });
    }
    if (action === "inbox_list") {
      const { data, error } = await admin.from("flamexbot_bot_inbox_chats")
        .select("id,telegram_chat_id,telegram_user_id,username,first_name,last_name,last_message_preview,last_message_at,unread_count,photo_url,avatar_refreshed_at")
        .order("last_message_at", { ascending: false }).limit(100);
      if (error) throw error;
      const chats = data ?? [];
      const refreshBefore = Date.now() - 60 * 60 * 1000;
      const stale = chats.filter((chat: any) => {
        const stamp = chat.avatar_refreshed_at ? new Date(chat.avatar_refreshed_at).getTime() : 0;
        return /^\\d+$/.test(String(chat.telegram_user_id || chat.telegram_chat_id || "")) && stamp < refreshBefore;
      }).slice(0, 12);
      // A five-second inbox poll will not refetch the same profile: every attempt writes its refresh timestamp.
      await Promise.allSettled(stale.map(async (chat: any) => {
        const telegramId = String(chat.telegram_user_id || chat.telegram_chat_id);
        const checkedAt = new Date().toISOString();
        const { error: claimError } = await admin.from("flamexbot_bot_inbox_chats")
          .update({ avatar_refreshed_at: checkedAt }).eq("id", chat.id);
        if (claimError) throw claimError;
        try {
          const call = async (method: string, payload: Record<string, unknown>) => {
            const response = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/" + method, {
              method: "POST", headers: { "content-type": "application/json" },
              body: JSON.stringify(payload), signal: AbortSignal.timeout(10000),
            });
            const result = await response.json();
            if (!response.ok || !result.ok) throw new Error(result.description || method + " failed");
            return result.result;
          };
          const photos = await call("getUserProfilePhotos", { user_id: Number(telegramId), limit: 1 });
          const sizes = photos?.photos?.[0] || [];
          if (!sizes.length) {
            await admin.from("flamexbot_bot_inbox_chats").update({
              photo_url: null, avatar_refreshed_at: checkedAt, updated_at: checkedAt,
            }).eq("id", chat.id);
            return;
          }
          const best = [...sizes].sort((a: any, b: any) => (b.width * b.height) - (a.width * a.height))[0];
          const file = await call("getFile", { file_id: best.file_id });
          if (!file?.file_path || Number(file.file_size || 0) > 5 * 1024 * 1024) {
            await admin.from("flamexbot_bot_inbox_chats").update({
            avatar_refreshed_at: new Date(Date.now() - 55 * 60 * 1000).toISOString(),
          }).eq("id", chat.id);
            return;
          }
          const imageResponse = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + file.file_path, { signal: AbortSignal.timeout(15000) });
          if (!imageResponse.ok) throw new Error("Telegram avatar download failed");
          const imageBlob = await imageResponse.blob();
          if (!imageBlob.size || imageBlob.size > 5 * 1024 * 1024) throw new Error("Avatar exceeds size limit");
          const hint = String(file.file_path).toLowerCase();
          const responseMime = (imageResponse.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
          const mime = ["image/jpeg", "image/png", "image/webp"].includes(responseMime) ? responseMime
            : hint.endsWith(".png") ? "image/png" : hint.endsWith(".webp") ? "image/webp" : "image/jpeg";
          const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
          const normalized = imageBlob.type === mime ? imageBlob : new Blob([imageBlob], { type: mime });
          const storagePath = "bot-inbox/" + chat.id + "." + ext;
          const { error: uploadError } = await admin.storage.from("flamexbot-avatars").upload(storagePath, normalized, { contentType: mime, upsert: true });
          if (uploadError) throw uploadError;
          const { data: publicUrl } = admin.storage.from("flamexbot-avatars").getPublicUrl(storagePath);
          const { error: saveError } = await admin.from("flamexbot_bot_inbox_chats").update({
            photo_url: publicUrl.publicUrl + "?v=" + Date.now(), avatar_refreshed_at: checkedAt, updated_at: checkedAt,
          }).eq("id", chat.id);
          if (saveError) throw saveError;
        } catch (error) {
          console.warn("Bot inbox avatar refresh skipped:", chat.id, (error as any)?.message ?? error);
          await admin.from("flamexbot_bot_inbox_chats").update({ avatar_refreshed_at: checkedAt }).eq("id", chat.id);
        }
      }));
      const { data: freshChats, error: freshError } = await admin.from("flamexbot_bot_inbox_chats")
        .select("id,telegram_chat_id,telegram_user_id,username,first_name,last_name,last_message_preview,last_message_at,unread_count,photo_url,avatar_refreshed_at")
        .order("last_message_at", { ascending: false }).limit(100);
      if (freshError) throw freshError;
      return response({ chats: freshChats ?? chats });
    }
    if (action === "inbox_messages" || action === "inbox_send") {
      const inboxChatId = String(body?.chat_id ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(inboxChatId)) return response({ error: "Invalid chat_id" }, 400);
      const { data: inboxChat, error: inboxChatError } = await admin.from("flamexbot_bot_inbox_chats")
        .select("id,telegram_chat_id,telegram_user_id,username,first_name,last_name,photo_url,avatar_refreshed_at")
        .eq("id", inboxChatId).maybeSingle();
      if (inboxChatError) throw inboxChatError;
      if (!inboxChat) return response({ error: "Chat not found" }, 404);
      if (action === "inbox_messages") {
        const { data, error } = await admin.from("flamexbot_bot_inbox_messages")
          .select("id,telegram_message_id,direction,content,message_type,created_at")
          .eq("inbox_chat_id", inboxChatId).order("created_at", { ascending: true }).limit(300);
        if (error) throw error;
        const { error: readError } = await admin.from("flamexbot_bot_inbox_chats").update({ unread_count: 0 }).eq("id", inboxChatId);
        if (readError) throw readError;
        return response({ chat: inboxChat, messages: data ?? [] });
      }
      const content = String(body?.content ?? "").trim();
      if (!content || content.length > 4096) return response({ error: "Сообщение должно содержать от 1 до 4096 символов." }, 400);
      const telegramResponse = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/sendMessage", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: Number(inboxChat.telegram_chat_id), text: content, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(12000),
      });
      const telegramData = await telegramResponse.json();
      if (!telegramResponse.ok || !telegramData.ok) return response({ error: telegramData.description ?? "Telegram не принял сообщение." }, 502);
      const sent = telegramData.result;
      const createdAt = new Date((sent.date ?? Math.floor(Date.now() / 1000)) * 1000).toISOString();
      const { error: saveError } = await admin.from("flamexbot_bot_inbox_messages").upsert({
        inbox_chat_id: inboxChatId, telegram_message_id: sent.message_id, direction: "outgoing",
        content, message_type: "text", created_at: createdAt,
      }, { onConflict: "inbox_chat_id,telegram_message_id" });
      if (saveError) throw saveError;
      const { error: updateError } = await admin.from("flamexbot_bot_inbox_chats").update({
        last_message_preview: content.slice(0, 240), last_message_at: createdAt, updated_at: new Date().toISOString(),
      }).eq("id", inboxChatId);
      if (updateError) throw updateError;
      return response({ ok: true, message: { telegram_message_id: sent.message_id, direction: "outgoing", content, message_type: "text", created_at: createdAt } });
    }

    return response({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("admin bot inbox error:", (error as any)?.message ?? error);
    return response({ error: "Не удалось обработать личные сообщения бота." }, 500);
  }
});
