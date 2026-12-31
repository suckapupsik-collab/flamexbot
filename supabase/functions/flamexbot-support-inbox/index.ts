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

    if (action === "list") {
      const { data, error } = await admin.from("flamexbot_support_chats")
        .select("id,telegram_chat_id,telegram_user_id,username,first_name,last_name,last_message_preview,last_message_at,unread_count,status,subject,category,priority,assigned_admin_profile_id,resolved_at")
        .order("last_message_at", { ascending: false }).limit(100);
      if (error) throw error;
      return response({ chats: data ?? [] });
    }

    if(action==="staff_list"){
      const {data:badgeRows,error:badgeError}=await admin.from("profile_badges").select("user_id").in("badge_code",["founder","administrator"]);
      if(badgeError)throw badgeError;
      const staffIds=[...new Set((badgeRows||[]).map((row:any)=>row.user_id))];
      const {data:staff,error:staffError}=staffIds.length
        ?await admin.from("profiles").select("id,display_name,username").in("id",staffIds).order("display_name",{ascending:true})
        :{data:[],error:null};
      if(staffError)throw staffError;
      return response({staff:staff||[]});
    }

    const chatId = String(body?.chat_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(chatId)) return response({ error: "Invalid chat_id" }, 400);
    const { data: chat, error: chatError } = await admin.from("flamexbot_support_chats")
      .select("id,telegram_chat_id,telegram_user_id,username,first_name,last_name,status,subject,category,priority,closed_at,assigned_admin_profile_id,resolved_at")
      .eq("id", chatId).maybeSingle();
    if (chatError) throw chatError;
    if (!chat) return response({ error: "Chat not found" }, 404);

    if(action==="update_ticket"){
      const allowedStatuses=["new","open","in_progress","waiting_user","resolved","closed"];
      const nextStatus=String(body?.status??chat.status);
      if(!allowedStatuses.includes(nextStatus))return response({error:"Недопустимый статус обращения."},400);
      const hasAssignee=Object.prototype.hasOwnProperty.call(body||{},"assigned_admin_profile_id");
      const nextAssignee=hasAssignee?(body.assigned_admin_profile_id===null?null:String(body.assigned_admin_profile_id)):(chat.assigned_admin_profile_id??null);
      if(hasAssignee&&nextAssignee){
        if(!/^[0-9a-f-]{36}$/i.test(nextAssignee))return response({error:"Некорректный ответственный."},400);
        const {data:staffRows,error:staffError}=await admin.from("profile_badges").select("user_id").eq("user_id",nextAssignee).in("badge_code",["founder","administrator"]);
        if(staffError)throw staffError;
        if(!staffRows?.length)return response({error:"Ответственный должен иметь права сотрудника техподдержки."},403);
      }
      const now=new Date().toISOString();
      const {data:updated,error:updateError}=await admin.from("flamexbot_support_chats").update({
        status:nextStatus,assigned_admin_profile_id:nextAssignee,
        closed_at:nextStatus==="closed"?now:null,resolved_at:nextStatus==="resolved"?now:null,updated_at:now
      }).eq("id",chatId).select("id,status,assigned_admin_profile_id,closed_at,resolved_at").single();
      if(updateError)throw updateError;
      const events:any[]=[];
      if(nextStatus!==chat.status)events.push({support_chat_id:chatId,actor_profile_id:authData.user.id,event_type:"status_changed",from_status:chat.status,to_status:nextStatus});
      if(nextAssignee!==(chat.assigned_admin_profile_id??null))events.push({support_chat_id:chatId,actor_profile_id:authData.user.id,event_type:nextAssignee?"assigned":"unassigned",from_assigned_admin_profile_id:chat.assigned_admin_profile_id??null,to_assigned_admin_profile_id:nextAssignee});
      if(events.length){
        const {error:eventError}=await admin.from("flamexbot_support_events").insert(events);
        if(eventError)throw eventError;
      }
      if(nextStatus!==chat.status){
        const statusMessages:any={new:"Обращение создано.",open:"Обращение открыто.",in_progress:"Команда начала работу над обращением.",waiting_user:"Техподдержка отправила ответ и ожидает твоего сообщения.",resolved:"Обращение отмечено как решённое. Если проблема осталась, ответь в тикете.",closed:"Обращение закрыто. Для новой проблемы можно создать новое обращение."};
        const targetProfile=await admin.from("profiles").select("id").eq("telegram_id",String(chat.telegram_user_id)).maybeSingle();
        if(targetProfile.data?.id){
          const {error:noticeError}=await admin.from("notifications").insert({user_id:targetProfile.data.id,type:"support_status",title:"Обновлён статус обращения",body:statusMessages[nextStatus],data:{support_chat_id:chatId,status:nextStatus}});
          if(noticeError)throw noticeError;
        }
        try{
          await fetch("https://api.telegram.org/bot"+BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:Number(chat.telegram_chat_id),text:"🛟 "+statusMessages[nextStatus]}),signal:AbortSignal.timeout(10000)});
        }catch(notifyError){console.warn("SUPPORT_STATUS_TELEGRAM_NOTIFY_FAILED",(notifyError as any)?.message??notifyError);}
      }
      return response({ok:true,ticket:updated});
    }


    if (action === "close") {
      const closedAt = new Date().toISOString();
      const { error } = await admin.from("flamexbot_support_chats").update({ status: "closed", closed_at: closedAt, updated_at: closedAt }).eq("id", chatId);
      if (error) throw error;
      if(chat.status!=="closed"){
        const {error:eventError}=await admin.from("flamexbot_support_events").insert({support_chat_id:chatId,actor_profile_id:authData.user.id,event_type:"status_changed",from_status:chat.status,to_status:"closed"});
        if(eventError)throw eventError;
      }
      try {
        const telegramResponse = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/sendMessage", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ chat_id: Number(chat.telegram_chat_id), text: "✅ Твоё обращение в техподдержку FLAMEXBOT закрыто. Если появится новая проблема, отправь /support." }),
          signal: AbortSignal.timeout(12000),
        });
        const telegramData = await telegramResponse.json();
        if (telegramResponse.ok && telegramData.ok) {
          const sent = telegramData.result;
          await admin.from("flamexbot_support_messages").upsert({
            support_chat_id: chatId, telegram_message_id: sent.message_id, direction: "outgoing",
            content: "Твоё обращение в техподдержку FLAMEXBOT закрыто. Если появится новая проблема, отправь /support.",
            message_type: "text", created_at: new Date((sent.date ?? Math.floor(Date.now()/1000))*1000).toISOString(),
          }, { onConflict: "support_chat_id,telegram_message_id" });
        }
      } catch (notifyError) {
        console.warn("Support close notification could not be sent:", notifyError);
      }
      return response({ ok: true });
    }

    if (action === "messages") {
      const { data, error } = await admin.from("flamexbot_support_messages")
        .select("id,telegram_message_id,direction,content,message_type,created_at")
        .eq("support_chat_id", chatId).order("created_at", { ascending: true }).limit(300);
      if (error) throw error;
      const { error: readError } = await admin.from("flamexbot_support_chats")
        .update({ unread_count: 0 }).eq("id", chatId);
      if (readError) throw readError;
      return response({ chat, messages: data ?? [] });
    }

    if (action === "media") {
      const messageId = Number(body?.message_id);
      if (!Number.isSafeInteger(messageId) || messageId <= 0) return response({ error: "Invalid message_id" }, 400);
      const { data: stored, error: storedError } = await admin.from("flamexbot_support_messages")
        .select("content,message_type").eq("support_chat_id", chatId).eq("telegram_message_id", messageId).maybeSingle();
      if (storedError) throw storedError;
      if (!stored) return response({ error: "Файл не найден." }, 404);
      let media: any = null;
      try { media = JSON.parse(stored.content); } catch { media = null; }
      if (!media || media._fx_media !== 1 || !media.file_id) return response({ error: "У сообщения нет вложения." }, 404);
      const infoResponse = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/getFile", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file_id: media.file_id }), signal: AbortSignal.timeout(12000),
      });
      const info = await infoResponse.json();
      if (!infoResponse.ok || !info.ok || !info.result?.file_path) return response({ error: "Telegram не смог получить файл." }, 502);
      if (Number(info.result.file_size || 0) > 20 * 1024 * 1024) return response({ error: "Файл превышает лимит 20 МБ." }, 413);
      const fileResponse = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + info.result.file_path, { signal: AbortSignal.timeout(20000) });
      if (!fileResponse.ok) return response({ error: "Не удалось загрузить файл из Telegram." }, 502);
      const headers = new Headers(corsHeaders);
      headers.set("Content-Type", fileResponse.headers.get("Content-Type") || media.mime_type || "application/octet-stream");
      headers.set("Content-Disposition", "inline; filename*=UTF-8''" + encodeURIComponent(media.file_name || ("telegram-" + messageId)));
      headers.set("Cache-Control", "private, max-age=60");
      return new Response(fileResponse.body, { status: 200, headers });
    }

    if (action === "send_media") {
      const fileName = String(body?.file_name ?? "attachment").slice(0, 180);
      const mimeType = String(body?.mime_type ?? "application/octet-stream").slice(0, 120);
      const base64 = String(body?.file_base64 ?? "");
      const caption = String(body?.caption ?? "").trim().slice(0, 1024);
      if (!base64 || base64.length > 28 * 1024 * 1024) return response({ error: "Файл пустой или превышает лимит 20 МБ." }, 413);
      const binary = atob(base64);
      if (binary.length > 20 * 1024 * 1024) return response({ error: "Максимальный размер файла — 20 МБ." }, 413);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const extension = fileName.split(".").pop()?.toLowerCase() || "";
      const method = mimeType.startsWith("image/") && !["gif"].includes(extension) ? "sendPhoto"
        : mimeType.startsWith("video/") ? "sendVideo"
        : mimeType.startsWith("audio/") ? "sendAudio"
        : extension === "gif" ? "sendAnimation" : "sendDocument";
      const field = method === "sendPhoto" ? "photo" : method === "sendVideo" ? "video"
        : method === "sendAudio" ? "audio" : method === "sendAnimation" ? "animation" : "document";
      const form = new FormData();
      form.set("chat_id", chat.telegram_chat_id);
      form.set(field, new Blob([bytes], { type: mimeType }), fileName);
      if (caption) form.set("caption", caption);
      const telegramResponse = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/" + method, {
        method: "POST", body: form, signal: AbortSignal.timeout(30000),
      });
      const telegramData = await telegramResponse.json();
      if (!telegramResponse.ok || !telegramData.ok) return response({ error: telegramData.description ?? "Telegram не принял вложение." }, 502);
      const sent = telegramData.result;
      const sentMedia = sent.photo?.[sent.photo.length - 1] ?? sent.video ?? sent.audio ?? sent.animation ?? sent.document;
      const fileId = sentMedia?.file_id;
      if (!fileId) throw new Error("Telegram did not return a media file_id");
      const sentAt = new Date((sent.date ?? Math.floor(Date.now() / 1000)) * 1000).toISOString();
      const storedContent = JSON.stringify({ _fx_media: 1, caption, file_id: fileId, file_name: fileName, mime_type: mimeType });
      const { error: saveError } = await admin.from("flamexbot_support_messages").upsert({
        support_chat_id: chatId, telegram_message_id: sent.message_id, direction: "outgoing",
        content: storedContent, message_type: method === "sendPhoto" ? "photo" : method === "sendVideo" ? "video" : method === "sendAudio" ? "audio" : method === "sendAnimation" ? "animation" : "document",
        sender_profile_id: authData.user.id, created_at: sentAt,
      }, { onConflict: "support_chat_id,telegram_message_id" });
      if (saveError) throw saveError;
      const updatedAt=new Date().toISOString();
      await admin.from("flamexbot_support_chats").update({
        last_message_preview: (caption || "📎 " + fileName).slice(0, 240),
        last_message_at: sentAt, updated_at: updatedAt,status:"waiting_user",closed_at:null
      }).eq("id", chatId);
      if(chat.status!=="waiting_user"){
        await admin.from("flamexbot_support_events").insert({support_chat_id:chatId,actor_profile_id:authData.user.id,event_type:"status_changed",from_status:chat.status,to_status:"waiting_user"});
      }
      return response({ ok: true, message_id: sent.message_id });
    }

    if (action === "send") {
      const content = String(body?.content ?? "").trim();
      if (!content || content.length > 4096) return response({ error: "Сообщение должно содержать от 1 до 4096 символов." }, 400);
      const telegramResponse = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/sendMessage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: Number(chat.telegram_chat_id), text: content, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(12000),
      });
      const telegramData = await telegramResponse.json();
      if (!telegramResponse.ok || !telegramData.ok) {
        return response({ error: telegramData.description ?? "Telegram не принял сообщение." }, 502);
      }
      const sent = telegramData.result;
      const createdAt = new Date((sent.date ?? Math.floor(Date.now() / 1000)) * 1000).toISOString();
      const { error: saveError } = await admin.from("flamexbot_support_messages").upsert({
        support_chat_id: chatId,
        telegram_message_id: sent.message_id,
        direction: "outgoing",
        content,
        message_type: "text",
        sender_profile_id: authData.user.id,
        created_at: createdAt,
      }, { onConflict: "support_chat_id,telegram_message_id" });
      if (saveError) throw saveError;
      const { error: updateError } = await admin.from("flamexbot_support_chats").update({
        last_message_preview: content.slice(0, 240),
        last_message_at: createdAt,
        updated_at: new Date().toISOString(),status:"waiting_user",closed_at:null,
      }).eq("id", chatId);
      if (updateError) throw updateError;
      if(chat.status!=="waiting_user"){
        await admin.from("flamexbot_support_events").insert({support_chat_id:chatId,actor_profile_id:authData.user.id,event_type:"status_changed",from_status:chat.status,to_status:"waiting_user"});
      }
      return response({ ok: true, message: { telegram_message_id: sent.message_id, direction: "outgoing", content, message_type: "text", created_at: createdAt } });
    }
    return response({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("support inbox error:", error?.message ?? error);
    return response({ error: "Не удалось обработать запрос входящих сообщений." }, 500);
  }
});
