import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const FOUNDER_PROFILE_ID = "74a352c0-5a26-46a8-9b88-e71d0c3a9879";
const FOUNDER_TELEGRAM_ID = "7781170049";
const CATEGORIES = new Set(["bot_errors","mini_app","payments","stickers","account","friends","other","bug","business","suggestion"]);
const PRIORITIES = new Set(["normal", "high"]);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const out = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

function localMessageId() {
  return Date.now() * 1000 + Math.floor(Math.random() * 1000);
}
async function telegramSendMessage(chatId: string, text: string) {
  if (!BOT_TOKEN) return false;
  const response = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.description || "Telegram notification failed");
  return true;
}
async function notifyAdmins(admin: any, profile: any, chatId: string, content: string, title: string) {
  const { data: admins, error: adminsError } = await admin.from("profile_badges")
    .select("user_id").in("badge_code", ["founder", "administrator"]);
  if (adminsError) throw adminsError;
  const recipients = [...new Set([FOUNDER_PROFILE_ID, ...(admins ?? []).map((item: any) => item.user_id)])];
  const preview = content.slice(0, 180);
  const { error: noticeError } = await admin.from("notifications").insert(recipients.map((user_id) => ({
    user_id,
    type: "support_message",
    title,
    body: (profile.username ? "@" + profile.username : profile.display_name || "Пользователь") + ": " + preview,
    data: { support_chat_id: chatId },
  })));
  if (noticeError) throw noticeError;
  if (!BOT_TOKEN) return;
  const { data: adminProfiles, error: adminProfilesError } = await admin.from("profiles")
    .select("telegram_id").in("id", recipients);
  if (adminProfilesError) throw adminProfilesError;
  const telegramIds = [...new Set([
    FOUNDER_TELEGRAM_ID,
    ...(adminProfiles ?? []).map((item: any) => String(item.telegram_id ?? "")),
  ])].filter((id) => id && id !== String(profile.telegram_id));
  await Promise.allSettled(telegramIds.map((id) =>
    telegramSendMessage(id, "🛟 " + title + "\n" +
      (profile.username ? "@" + profile.username : profile.display_name || "Пользователь") +
      ": " + content.slice(0, 900) + "\n\nОткрой FLAMEXBOT → Техподдержка.")
  ));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "Method not allowed" }, 405);

  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY) {
    return out({ error: "Unauthorized" }, 401);
  }

  try {
    const caller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: auth, error: authError } = await caller.auth.getUser(token);
    if (authError || !auth.user) return out({ error: "Unauthorized" }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,telegram_id,username,display_name")
      .eq("id", auth.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile?.telegram_id) {
      return out({ error: "Сначала привяжи Telegram в профиле, чтобы техподдержка могла ответить тебе." }, 409);
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "messages");
    const telegramId = String(profile.telegram_id);
    const chatSelect = "id,telegram_chat_id,telegram_user_id,status,unread_count,last_message_at,subject,category,priority,closed_at";
    const { data: existingChat, error: chatError } = await admin.from("flamexbot_support_chats")
      .select(chatSelect).eq("telegram_chat_id", telegramId).maybeSingle();
    if (chatError) throw chatError;

    if (action === "messages") {
      if (!existingChat) return out({ chat: null, messages: [] });
      const { data: messages, error } = await admin.from("flamexbot_support_messages")
        .select("id,telegram_message_id,direction,content,message_type,created_at")
        .eq("support_chat_id", existingChat.id).order("created_at", { ascending: true }).limit(300);
      if (error) throw error;
      const { error: readError } = await admin.from("flamexbot_support_chats")
        .update({ unread_count: 0 }).eq("id", existingChat.id);
      if (readError) throw readError;
      return out({ chat: existingChat, messages: messages ?? [] });
    }


    if (action === "media") {
      const messageId=Number(body?.message_id);
      if(!existingChat)return out({error:"Обращение не найдено."},404);
      if(!Number.isSafeInteger(messageId)||messageId<=0)return out({error:"Invalid message_id"},400);
      const {data:stored,error:storedError}=await admin.from("flamexbot_support_messages")
        .select("content,message_type").eq("support_chat_id",existingChat.id)
        .eq("telegram_message_id",messageId).maybeSingle();
      if(storedError)throw storedError;
      if(!stored)return out({error:"Файл не найден."},404);
      let media:any=null;try{media=JSON.parse(stored.content);}catch{media=null;}
      if(!media||media._fx_media!==1||!media.file_id)return out({error:"У сообщения нет вложения."},404);
      const infoResponse=await fetch("https://api.telegram.org/bot"+BOT_TOKEN+"/getFile",{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({file_id:media.file_id}),signal:AbortSignal.timeout(12000)
      });
      const info=await infoResponse.json();
      if(!infoResponse.ok||!info.ok||!info.result?.file_path)return out({error:"Telegram не смог получить файл."},502);
      if(Number(info.result.file_size||0)>20*1024*1024)return out({error:"Файл превышает лимит 20 МБ."},413);
      const fileResponse=await fetch("https://api.telegram.org/file/bot"+BOT_TOKEN+"/"+info.result.file_path,{signal:AbortSignal.timeout(20000)});
      if(!fileResponse.ok)return out({error:"Не удалось загрузить файл из Telegram."},502);
      const headers=new Headers(cors);
      headers.set("Content-Type",fileResponse.headers.get("Content-Type")||media.mime_type||"application/octet-stream");
      headers.set("Content-Disposition","inline; filename*=UTF-8''"+encodeURIComponent(media.file_name||("support-"+messageId)));
      headers.set("Cache-Control","private, max-age=60");
      return new Response(fileResponse.body,{status:200,headers});
    }

    if (action === "send_media") {
      if(!existingChat)return out({error:"Сначала создай обращение."},409);
      if(existingChat.status==="closed")return out({error:"Обращение закрыто. Создай новое."},409);
      const fileName=String(body?.file_name||"attachment").slice(0,160).replace(/[\\\\/\\r\\n]/g,"_");
      const mimeType=String(body?.mime_type||"application/octet-stream").slice(0,120);
      const base64=String(body?.file_base64||"");
      const caption=String(body?.caption||"").trim().slice(0,1024);
      if(!base64||base64.length>28*1024*1024)return out({error:"Файл пустой или превышает лимит 20 МБ."},413);
      let binary:string;
      try{binary=atob(base64);}catch{return out({error:"Не удалось прочитать файл."},400);}
      if(binary.length>20*1024*1024)return out({error:"Максимальный размер файла — 20 МБ."},413);
      if(!/^(image|video|audio)\\//.test(mimeType)&&!/[.](pdf|doc|docx|txt|zip|xlsx|csv)$/i.test(fileName)){
        return out({error:"Этот формат файла не поддерживается."},415);
      }
      const bytes=new Uint8Array(binary.length);
      for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);

      const {data:staffRows,error:staffError}=await admin.from("profile_badges")
        .select("user_id").in("badge_code",["founder","administrator"]);
      if(staffError)throw staffError;
      const staffIds=[...new Set([FOUNDER_PROFILE_ID,...(staffRows||[]).map((row:any)=>row.user_id)])];
      const {data:staffProfiles,error:staffProfilesError}=await admin.from("profiles")
        .select("telegram_id").in("id",staffIds);
      if(staffProfilesError)throw staffProfilesError;
      const telegramIds=[...new Set([FOUNDER_TELEGRAM_ID,...(staffProfiles||[]).map((row:any)=>String(row.telegram_id||""))])]
        .filter((id)=>/^\\d+$/.test(id)&&id!==telegramId);
      if(!telegramIds.length)return out({error:"Не удалось определить получателей техподдержки."},503);

      const attempts=await Promise.allSettled(telegramIds.map(async(chatId)=>{
        const form=new FormData();
        form.set("chat_id",chatId);
        form.set("document",new Blob([bytes],{type:mimeType}),fileName);
        if(caption)form.set("caption",caption);
        const response=await fetch("https://api.telegram.org/bot"+BOT_TOKEN+"/sendDocument",{
          method:"POST",body:form,signal:AbortSignal.timeout(30000)
        });
        const result=await response.json();
        if(!response.ok||!result.ok)throw new Error(result.description||"Telegram did not accept attachment");
        const sent=result.result;
        if(!sent.document?.file_id)throw new Error("Telegram did not return file_id");
        return {file_id:sent.document.file_id};
      }));
      const success=attempts.find((row:any)=>row.status==="fulfilled") as PromiseFulfilledResult<any>|undefined;
      if(!success)return out({error:"Telegram не принял вложение. Попробуй файл другого формата или меньшего размера."},502);
      const messageId=localMessageId(),createdAt=new Date().toISOString();
      const stored=JSON.stringify({_fx_media:1,caption,file_id:success.value.file_id,file_name:fileName,mime_type:mimeType});
      const {error:messageError}=await admin.from("flamexbot_support_messages").insert({
        support_chat_id:existingChat.id,telegram_message_id:messageId,direction:"incoming",
        content:stored,message_type:"document",sender_profile_id:auth.user.id,created_at:createdAt
      });
      if(messageError)throw messageError;
      const {error:updateError}=await admin.from("flamexbot_support_chats").update({
        last_message_preview:(caption||"📎 "+fileName).slice(0,240),last_message_at:createdAt,
        updated_at:createdAt,status:"in_progress",closed_at:null
      }).eq("id",existingChat.id);
      if(updateError)throw updateError;
      await notifyAdmins(admin,profile,existingChat.id,caption||("Вложение: "+fileName),"Новое вложение в техподдержке");
      return out({ok:true,message_id:messageId});
    }

    if (action !== "create_ticket" && action !== "send") return out({ error: "Unknown action" }, 400);

    let content = "";
    let ticketFields: Record<string, unknown> = {};
    let notifyTitle = "Новое сообщение в техподдержку";
    if (action === "create_ticket") {
      const subject = String(body?.subject ?? "").trim().replace(/\s+/g, " ");
      const category = String(body?.category ?? "other");
      const priority = String(body?.priority ?? "normal");
      content = String(body?.description ?? "").trim();
      if (subject.length < 5 || subject.length > 120) {
        return out({ error: "Тема обращения должна содержать от 5 до 120 символов." }, 400);
      }
      if (!CATEGORIES.has(category)) return out({ error: "Выбери категорию обращения." }, 400);
      if (!PRIORITIES.has(priority)) return out({ error: "Выбери корректный приоритет." }, 400);
      if (content.length < 20 || content.length > 4000) {
        return out({ error: "Описание должно содержать от 20 до 4000 символов." }, 400);
      }
      if (existingChat && existingChat.status !== "closed") {
        return out({ error: "У тебя уже есть открытое обращение. Продолжи переписку ниже.", chat_id: existingChat.id }, 409);
      }
      ticketFields = { subject, category, priority };
      notifyTitle = "Новое обращение в техподдержку";
    } else {
      content = String(body?.content ?? "").trim();
      if (!content || content.length > 4000) {
        return out({ error: "Сообщение должно содержать от 1 до 4000 символов." }, 400);
      }
      if (!existingChat) {
        return out({ error: "Сначала создай обращение через анкету техподдержки." }, 409);
      }
      if (existingChat.status === "closed") {
        return out({ error: "Это обращение закрыто. Создай новое через форму обращения." }, 409);
      }
    }

    const now = new Date().toISOString();
    const chatPayload: Record<string, unknown> = {
      telegram_chat_id: telegramId,
      telegram_user_id: telegramId,
      username: profile.username ?? null,
      first_name: profile.display_name ?? null,
      last_message_preview: content.slice(0, 240),
      last_message_at: now,
      status: action === "create_ticket" ? "new" : "in_progress",
      closed_at: null,
      updated_at: now,
    };
    if (action === "create_ticket") Object.assign(chatPayload, ticketFields);
    const { data: ticket, error: ticketError } = await admin.from("flamexbot_support_chats")
      .upsert(chatPayload, { onConflict: "telegram_chat_id" })
      .select(chatSelect).single();
    if (ticketError) throw ticketError;

    const messageId = localMessageId();
    const { error: messageError } = await admin.from("flamexbot_support_messages").insert({
      support_chat_id: ticket.id,
      telegram_message_id: messageId,
      direction: "incoming",
      content,
      message_type: "text",
      created_at: now,
    });
    if (messageError) throw messageError;

    const { error: unreadError } = await admin.from("flamexbot_support_chats")
      .update({ unread_count: Number(ticket.unread_count ?? 0) + 1 }).eq("id", ticket.id);
    if (unreadError) throw unreadError;

    await notifyAdmins(
      admin,
      profile,
      ticket.id,
      action === "create_ticket"
        ? "Тема: " + String(ticket.subject ?? "Обращение") + "\nКатегория: " + String(ticket.category ?? "other") +
          "\nПриоритет: " + String(ticket.priority ?? "normal") + "\n\n" + content
        : content,
      notifyTitle,
    );

    return out({ ok: true, chat_id: ticket.id, chat: { ...ticket, unread_count: Number(ticket.unread_count ?? 0) + 1 } });
  } catch (error) {
    console.error("flamexbot-user-support:", (error as any)?.message ?? error);
    return out({ error: "Не удалось обработать обращение. Попробуй ещё раз." }, 500);
  }
});
