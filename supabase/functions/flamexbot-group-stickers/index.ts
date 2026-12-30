import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const BOT_USERNAME = "flamexgame";
const MAX_STICKER_BYTES = 512 * 1024;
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
    signal: AbortSignal.timeout(12_000),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    const error = new Error(result.description || "Telegram API request failed");
    Object.assign(error, { telegramCode: result.error_code || response.status });
    throw error;
  }
  return result.result;
}

async function telegramMultipart(method: string, form: FormData) {
  const response = await fetch(api(method), {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    const error = new Error(result.description || "Telegram API request failed");
    Object.assign(error, { telegramCode: result.error_code || response.status });
    throw error;
  }
  return result.result;
}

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
  params.forEach((value, key) => { if (key !== "hash") pairs.push(key + "=" + value); });
  pairs.sort();
  const secretKey = await hmac(new TextEncoder().encode("WebAppData"), BOT_TOKEN);
  const expected = hex(await hmac(secretKey, pairs.join("\n")));
  if (!constantTimeEqual(expected, receivedHash.toLowerCase())) throw new Error("Подпись Telegram недействительна.");
  const authDate = Number(params.get("auth_date"));
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate > now + 300 || now - authDate > 24 * 60 * 60) {
    throw new Error("Данные Telegram устарели. Закрой Mini App и открой её снова из группы.");
  }
  const rawUser = params.get("user");
  if (!rawUser) throw new Error("Telegram не передал данные пользователя.");
  const user = JSON.parse(rawUser);
  const chatType = String(params.get("chat_type") ?? "");
  const chatInstance = String(params.get("chat_instance") ?? "");
  if (!Number.isSafeInteger(user?.id) || Number(user.id) <= 0 ||
      !String(user.first_name ?? "").trim()) throw new Error("Профиль Telegram некорректен.");
  if (!["group", "supergroup"].includes(chatType) || !/^-?\d{1,20}$/.test(chatInstance)) {
    throw new Error("Открой групповой стикер-пак по ссылке из нужной группы Telegram. В личном чате групповое пространство не определяется.");
  }
  return { user, chatType, chatInstance };
}

function normalizePackTitle(value: unknown) {
  const title = String(value ?? "Group Sticker Pack").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (!title) throw new Error("Название стикер-пака не может быть пустым.");
  return Array.from(title).slice(0, 64).join("");
}
function normalizeEmojiList(value: unknown) {
  const list = Array.isArray(value)
    ? value.map(item => String(item).trim()).filter(Boolean).slice(0, 20)
    : ["✨"];
  if (!list.length || list.some(item => Array.from(item).length > 64)) {
    throw new Error("Укажи хотя бы один допустимый эмодзи.");
  }
  return list;
}
function normalizeKeywords(value: unknown) {
  const list = Array.isArray(value)
    ? value.map(item => String(item).trim()).filter(Boolean).slice(0, 20)
    : [];
  if (list.some(item => Array.from(item).length > 64) ||
      list.reduce((sum, item) => sum + Array.from(item).length, 0) > 64) {
    throw new Error("Общая длина ключевых слов не должна превышать 64 символа.");
  }
  return list;
}
function validateStickerFile(value: FormDataEntryValue | null): File {
  if (!(value instanceof File)) throw new Error("Выбери изображение стикера.");
  if (!["image/png", "image/webp"].includes(value.type.toLowerCase())) {
    throw new Error("Поддерживаются статические PNG и WEBP. JPG сначала преобразуется в WEBP в Mini App.");
  }
  if (value.size < 1 || value.size > MAX_STICKER_BYTES) {
    throw new Error("После сжатия файл стикера должен быть не больше 512 КБ.");
  }
  return value;
}
async function fileSha256(file: File) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())));
}
function makeStickerSetName(chatInstance: string) {
  const random = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const numericContext = chatInstance.replace(/[^0-9]/g, "").slice(-12) || "0";
  return "fxg_" + numericContext + "_" + random + "_by_" + BOT_USERNAME;
}
function makeStickerForm(method: "createNewStickerSet" | "addStickerToSet", args: {
  ownerTelegramId: string;
  stickerSetName: string;
  title?: string;
  file: File;
  emojiList: string[];
}) {
  const form = new FormData();
  form.set("user_id", args.ownerTelegramId);
  form.set("name", args.stickerSetName);
  form.set("sticker_file", args.file, args.file.name || "flamex-group-sticker.webp");
  const inputSticker = { sticker: "attach://sticker_file", format: "static", emoji_list: args.emojiList };
  if (method === "createNewStickerSet") {
    form.set("title", String(args.title ?? ""));
    form.set("stickers", JSON.stringify([inputSticker]));
  } else {
    form.set("sticker", JSON.stringify(inputSticker));
  }
  return form;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization") ?? "";
  const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!accessToken || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY || !BOT_TOKEN) {
    return json({ error: "Сервис групповых стикеров временно недоступен." }, 503);
  }

  let reservedWorkspaceId: string | null = null;
  let reservedSetName: string | null = null;
  try {
    const caller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: auth, error: authError } = await caller.auth.getUser(accessToken);
    if (authError || !auth.user) return json({ error: "Сессия FLAMEXBOT истекла. Войди снова." }, 401);

    const bodyType = (req.headers.get("content-type") ?? "").toLowerCase();
    let body: Record<string, any> = {};
    let uploadFile: File | null = null;
    if (bodyType.includes("multipart/form-data")) {
      const form = await req.formData();
      for (const [key, value] of form.entries()) {
        if (key !== "sticker_file" && typeof value === "string") {
          try { body[key] = JSON.parse(value); } catch { body[key] = value; }
        }
      }
      const candidate = form.get("sticker_file");
      uploadFile = candidate ? validateStickerFile(candidate) : null;
    } else {
      body = await req.json().catch(() => ({}));
    }

    const telegramContext = await verifyInitData(String(body?.initData ?? ""));
    const telegramUserId = String(telegramContext.user.id);
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,telegram_id,username,display_name,is_banned")
      .eq("id", auth.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || String(profile.telegram_id ?? "") !== telegramUserId) {
      return json({ error: "Telegram-профиль не совпадает с текущим аккаунтом FLAMEXBOT." }, 403);
    }
    if (profile.is_banned) return json({ error: "Доступ к FLAMEXBOT заблокирован." }, 403);

    const channelMember = await telegram("getChatMember", { chat_id: "@flamexbot1", user_id: Number(telegramUserId) });
    if (!["creator", "administrator", "member"].includes(String(channelMember?.status ?? "")) &&
        !(channelMember?.status === "restricted" && channelMember?.is_member === true)) {
      return json({ error: "Подпишись на @flamexbot1, чтобы пользоваться FLAMEXBOT." }, 403);
    }

    const action = String(body?.action ?? "get");
    let { data: workspace, error: workspaceError } = await admin.from("flamexbot_group_sticker_workspaces")
      .select("*").eq("chat_instance", telegramContext.chatInstance).maybeSingle();
    if (workspaceError) throw workspaceError;
    let workspaceCreated = false;
    if (!workspace) {
      const { data: inserted, error: insertError } = await admin.from("flamexbot_group_sticker_workspaces").insert({
        chat_instance: telegramContext.chatInstance,
        chat_type: telegramContext.chatType,
        title: "Групповое пространство",
        created_by_profile_id: profile.id,
        created_by_telegram_id: telegramUserId,
      }).select("*").single();
      if (insertError) {
        if (insertError.code !== "23505") throw insertError;
        const retry = await admin.from("flamexbot_group_sticker_workspaces")
          .select("*").eq("chat_instance", telegramContext.chatInstance).single();
        if (retry.error) throw retry.error;
        workspace = retry.data;
      } else {
        workspace = inserted;
        workspaceCreated = true;
      }
    }
    if (workspace.chat_type !== telegramContext.chatType) {
      return json({ error: "Контекст группового пространства не совпадает." }, 409);
    }

    const defaultRole = workspace.created_by_telegram_id === telegramUserId ? "creator" : "participant";
    let { data: member, error: memberError } = await admin.from("flamexbot_group_sticker_members")
      .select("id,profile_id,telegram_user_id,role,joined_at,last_seen_at")
      .eq("workspace_id", workspace.id).eq("telegram_user_id", telegramUserId).maybeSingle();
    if (memberError) throw memberError;
    if (!member) {
      const { data: insertedMember, error: memberInsertError } = await admin.from("flamexbot_group_sticker_members").insert({
        workspace_id: workspace.id,
        profile_id: profile.id,
        telegram_user_id: telegramUserId,
        role: defaultRole,
      }).select("id,profile_id,telegram_user_id,role,joined_at,last_seen_at").single();
      if (memberInsertError) {
        if (memberInsertError.code !== "23505") throw memberInsertError;
        const retry = await admin.from("flamexbot_group_sticker_members")
          .select("id,profile_id,telegram_user_id,role,joined_at,last_seen_at")
          .eq("workspace_id", workspace.id).eq("telegram_user_id", telegramUserId).single();
        if (retry.error) throw retry.error;
        member = retry.data;
      } else member = insertedMember;
    } else {
      const { error: seenError } = await admin.from("flamexbot_group_sticker_members")
        .update({ last_seen_at: new Date().toISOString() }).eq("id", member.id);
      if (seenError) throw seenError;
    }

    const isWorkspaceCreator = workspace.created_by_telegram_id === telegramUserId;
    const isPackOwner = workspace.owner_telegram_id === telegramUserId;
    const isEditor = member.role === "editor";
    const isManager = isWorkspaceCreator || isPackOwner || isEditor;
    const isPackManager = isWorkspaceCreator || isPackOwner || isEditor;
    const recordHistory = async (event: string, details: Record<string, unknown> = {}, uniqueId: string | null = null) => {
      const { error } = await admin.from("flamexbot_group_sticker_history").insert({
        workspace_id: workspace.id,
        actor_profile_id: profile.id,
        actor_telegram_user_id: telegramUserId,
        action: event,
        sticker_file_unique_id: uniqueId,
        details,
      });
      if (error) console.warn("Group sticker history write failed:", error.message);
    };
    const getSet = async () => {
      if (!workspace.sticker_set_name || workspace.pack_status !== "active") return null;
      return await telegram("getStickerSet", { name: workspace.sticker_set_name });
    };
    const memberResult = async () => {
      const { data: members, error } = await admin.from("flamexbot_group_sticker_members")
        .select("telegram_user_id,role,joined_at,last_seen_at,profiles(username,display_name,avatar_url,telegram_photo_url)")
        .eq("workspace_id", workspace.id).order("joined_at", { ascending: true });
      if (error) throw error;
      return (members ?? []).map((item: any) => ({
        telegram_user_id: item.telegram_user_id,
        role: item.role,
        is_workspace_creator: item.telegram_user_id === workspace.created_by_telegram_id,
        is_pack_owner: item.telegram_user_id === workspace.owner_telegram_id,
        username: item.profiles?.username ?? null,
        display_name: item.profiles?.display_name ?? "Пользователь Telegram",
        photo_url: item.profiles?.avatar_url ?? item.profiles?.telegram_photo_url ?? null,
        joined_at: item.joined_at,
        last_seen_at: item.last_seen_at,
      }));
    };
    const workspaceSummary = () => ({
      id: workspace.id,
      title: workspace.title,
      chat_type: workspace.chat_type,
      sticker_count: 0,
      pack_status: workspace.pack_status,
      sticker_set_name: workspace.sticker_set_name,
      sticker_set_link: workspace.sticker_set_name ? "https://t.me/addstickers/" + workspace.sticker_set_name : null,
      expected_title: workspace.expected_title,
      owner_telegram_id: workspace.owner_telegram_id,
      owner_display_name: null,
      created_by_telegram_id: workspace.created_by_telegram_id,
      revision: workspace.revision,
      members_can_add: workspace.members_can_add,
      members_can_delete: workspace.members_can_delete,
      members_can_invite: workspace.members_can_invite,
      current_user: {
        telegram_user_id: telegramUserId,
        role: member.role,
        is_workspace_creator: isWorkspaceCreator,
        is_pack_owner: isPackOwner,
        is_editor: isEditor,
        can_add: workspace.members_can_add || isPackManager,
        can_delete: workspace.members_can_delete || isWorkspaceCreator || isPackOwner,
        can_manage: isWorkspaceCreator || isPackOwner,
      },
      invite_url: workspace.members_can_invite || isWorkspaceCreator || isPackOwner
        ? "https://t.me/" + BOT_USERNAME + "?startapp=group_stickers"
        : null,
    });

    if (action === "get") {
      const set = await getSet();
      const { data: metadata, error: metadataError } = await admin.from("flamexbot_group_sticker_files")
        .select("file_sha256,sticker_file_id,sticker_file_unique_id,emoji_list,keywords,position,added_by_telegram_user_id,created_at")
        .eq("workspace_id", workspace.id).order("position", { ascending: true });
      if (metadataError) throw metadataError;
      const metadataByUnique = new Map((metadata ?? []).map((item: any) => [item.sticker_file_unique_id, item]));
      const stickers = (set?.stickers ?? []).map((sticker: any, index: number) => {
        const saved: any = metadataByUnique.get(sticker.file_unique_id);
        const format = sticker.is_animated ? "animated" : sticker.is_video ? "video" : "static";
        return {
          file_id: sticker.file_id,
          file_unique_id: sticker.file_unique_id,
          format,
          is_animated: sticker.is_animated === true,
          is_video: sticker.is_video === true,
          thumbnail_available: Boolean(sticker.thumbnail?.file_id),
          emoji_list: saved?.emoji_list ?? (sticker.emoji ? [sticker.emoji] : ["✨"]),
          keywords: saved?.keywords ?? [],
          position: index,
          added_by_telegram_user_id: saved?.added_by_telegram_user_id ?? null,
        };
      });
      const { data: history, error: historyError } = await admin.from("flamexbot_group_sticker_history")
        .select("id,actor_telegram_user_id,action,sticker_file_unique_id,details,created_at")
        .eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(50);
      if (historyError) throw historyError;
      const members = await memberResult();
      const owner = members.find((item: any) => item.telegram_user_id === workspace.owner_telegram_id);
      const summary = workspaceSummary();
      summary.sticker_count = stickers.length;
      summary.owner_display_name = owner?.display_name ?? null;
      return json({
        ok: true,
        created: workspaceCreated,
        workspace: summary,
        stickers,
        members,
        history: history ?? [],
      });
    }

    if (action === "create_pack") {
      if (!uploadFile) return json({ error: "Добавь первое изображение стикера." }, 400);
      if (workspace.sticker_set_name || workspace.pack_status === "active") {
        return json({ error: "В этом групповом пространстве уже есть стикер-пак." }, 409);
      }
      if (!isWorkspaceCreator && workspace.members_can_add !== true) {
        return json({ error: "Создатель пространства запретил создание паков участниками." }, 403);
      }
      const titleBase = normalizePackTitle(body?.title || "Group Sticker Pack");
      const title = Array.from("Group · " + titleBase).slice(0, 64).join("");
      const setName = makeStickerSetName(telegramContext.chatInstance);
      const { data: reserved, error: reserveError } = await admin.rpc("reserve_flamexbot_group_sticker_pack", {
        p_workspace_id: workspace.id,
        p_sticker_set_name: setName,
        p_owner_profile_id: profile.id,
        p_owner_telegram_id: telegramUserId,
      });
      if (reserveError) throw reserveError;
      if (reserved !== true) return json({ error: "Пак уже создаётся другим участником. Обнови страницу." }, 409);
      reservedWorkspaceId = workspace.id;
      reservedSetName = setName;
      await telegramMultipart("createNewStickerSet", makeStickerForm("createNewStickerSet", {
        ownerTelegramId: telegramUserId,
        stickerSetName: setName,
        title,
        file: uploadFile,
        emojiList: normalizeEmojiList(body?.emoji_list),
      }));
      const set = await telegram("getStickerSet", { name: setName });
      const firstSticker = set?.stickers?.[0];
      if (!firstSticker?.file_id || !firstSticker?.file_unique_id) throw new Error("Telegram не вернул созданный стикер.");
      const { data: savedFile, error: saveFileError } = await admin.from("flamexbot_group_sticker_files").insert({
        workspace_id: workspace.id,
        added_by_profile_id: profile.id,
        added_by_telegram_user_id: telegramUserId,
        file_sha256: await fileSha256(uploadFile),
        sticker_file_id: firstSticker.file_id,
        sticker_file_unique_id: firstSticker.file_unique_id,
        emoji_list: normalizeEmojiList(body?.emoji_list),
        keywords: normalizeKeywords(body?.keywords),
        position: 0,
      }).select("id").single();
      if (saveFileError) throw saveFileError;
      const now = new Date().toISOString();
      const { error: finishError } = await admin.from("flamexbot_group_sticker_workspaces").update({
        pack_status: "active",
        expected_title: title,
        revision: Number(workspace.revision || 0) + 1,
        last_activity_at: now,
        last_error: null,
        updated_at: now,
      }).eq("id", workspace.id).eq("pack_status", "creating");
      if (finishError) throw finishError;
      workspace = { ...workspace, sticker_set_name: setName, owner_profile_id: profile.id,
        owner_telegram_id: telegramUserId, pack_status: "active", expected_title: title };
      reservedWorkspaceId = null;
      reservedSetName = null;
      await admin.from("flamexbot_group_sticker_members").update({ role: "owner" })
        .eq("workspace_id", workspace.id).eq("telegram_user_id", telegramUserId)
        .neq("role", "creator");
      await recordHistory("pack_created", { title, sticker_set_name: setName }, firstSticker.file_unique_id);
      const members = await memberResult();
      const summary = workspaceSummary();
      summary.sticker_count = 1;
      summary.owner_display_name = profile.display_name || profile.username || "Пользователь";
      return json({ ok: true, workspace: summary, stickers: [{
        file_id: firstSticker.file_id, file_unique_id: firstSticker.file_unique_id,
        emoji_list: normalizeEmojiList(body?.emoji_list), keywords: normalizeKeywords(body?.keywords), position: 0,
        added_by_telegram_user_id: telegramUserId,
      }], members, history: [] });
    }

    if (action === "add") {
      if (!uploadFile) return json({ error: "Выбери изображение стикера." }, 400);
      if (!workspace.sticker_set_name || workspace.pack_status !== "active") {
        return json({ error: "Сначала создай групповой стикер-пак." }, 409);
      }
      if (!workspace.members_can_add && !isPackManager) {
        return json({ error: "Добавление стикеров отключено настройками." }, 403);
      }

      // Serialize additions for this workspace. The lock prevents two users from
      // racing the duplicate check or the 120-sticker ceiling.
      const lockToken = crypto.randomUUID();
      const { data: lockAcquired, error: lockError } = await admin.rpc("try_acquire_flamexbot_group_pack_lock", {
        p_workspace_id: workspace.id,
        p_token: lockToken,
      });
      if (lockError) throw lockError;
      if (lockAcquired !== true) {
        return json({ error: "В этом паке уже выполняется изменение. Повтори попытку через несколько секунд." }, 409);
      }

      try {
        const sha256 = await fileSha256(uploadFile);
        const { data: duplicate, error: duplicateError } = await admin.from("flamexbot_group_sticker_files")
          .select("id").eq("workspace_id", workspace.id).eq("file_sha256", sha256).maybeSingle();
        if (duplicateError) throw duplicateError;
        if (duplicate) return json({ ok: true, duplicate: true, message: "Этот файл уже есть в групповом паке." });

        const { count: recentAdds, error: limitError } = await admin.from("flamexbot_group_sticker_history")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", workspace.id).eq("actor_telegram_user_id", telegramUserId)
          .eq("action", "sticker_added").gte("created_at", new Date(Date.now() - 60_000).toISOString());
        if (limitError) throw limitError;
        if ((recentAdds ?? 0) >= 5) {
          return json({ error: "Лимит: не больше 5 добавлений за минуту. Попробуй чуть позже." }, 429);
        }

        const setBefore = await getSet();
        if (!setBefore) return json({ error: "Стикер-пак недоступен в Telegram." }, 409);
        if ((setBefore.stickers ?? []).length >= 120) {
          return json({ error: "Обычный набор Telegram ограничен 120 стикерами." }, 409);
        }

        await telegramMultipart("addStickerToSet", makeStickerForm("addStickerToSet", {
          ownerTelegramId: String(workspace.owner_telegram_id),
          stickerSetName: workspace.sticker_set_name,
          file: uploadFile,
          emojiList: normalizeEmojiList(body?.emoji_list),
        }));
        const setAfter = await telegram("getStickerSet", { name: workspace.sticker_set_name });
        const newStickers = (setAfter.stickers ?? []).filter((item: any) =>
          !(setBefore.stickers ?? []).some((old: any) => old.file_unique_id === item.file_unique_id));
        const addedSticker = newStickers[newStickers.length - 1];
        if (!addedSticker?.file_id || !addedSticker?.file_unique_id) {
          throw new Error("Telegram принял файл, но не вернул новый стикер. Обнови список.");
        }

        const { error: saveFileError } = await admin.from("flamexbot_group_sticker_files").insert({
          workspace_id: workspace.id,
          added_by_profile_id: profile.id,
          added_by_telegram_user_id: telegramUserId,
          file_sha256: sha256,
          sticker_file_id: addedSticker.file_id,
          sticker_file_unique_id: addedSticker.file_unique_id,
          emoji_list: normalizeEmojiList(body?.emoji_list),
          keywords: normalizeKeywords(body?.keywords),
          position: (setAfter.stickers ?? []).length - 1,
        });
        if (saveFileError) throw saveFileError;

        const now = new Date().toISOString();
        const { error: workspaceUpdateError } = await admin.from("flamexbot_group_sticker_workspaces").update({
          revision: Number(workspace.revision || 0) + 1,
          last_activity_at: now,
          updated_at: now,
        }).eq("id", workspace.id);
        if (workspaceUpdateError) throw workspaceUpdateError;
        await recordHistory("sticker_added", { position: (setAfter.stickers ?? []).length - 1 }, addedSticker.file_unique_id);
        return json({ ok: true, added: true, sticker_count: setAfter.stickers.length });
      } finally {
        const { error: releaseError } = await admin.rpc("release_flamexbot_group_pack_lock", {
          p_workspace_id: workspace.id,
          p_token: lockToken,
        });
        if (releaseError) console.warn("Group sticker pack lock release failed:", releaseError.message);
      }
    }

    if (action === "delete") {
      if (!isWorkspaceCreator && !isPackOwner && !workspace.members_can_delete) {
        return json({ error: "Удаление отключено владельцем пространства. Попроси его включить право удаления." }, 403);
      }
      const fileUniqueId = String(body?.file_unique_id ?? "");
      const { data: fileRecord, error: fileError } = await admin.from("flamexbot_group_sticker_files")
        .select("sticker_file_id,sticker_file_unique_id,position")
        .eq("workspace_id", workspace.id).eq("sticker_file_unique_id", fileUniqueId).maybeSingle();
      if (fileError) throw fileError;
      if (!fileRecord) return json({ error: "Стикер уже удалён или не найден." }, 404);
      const set = await getSet();
      if (!set || (set.stickers ?? []).length <= 1) return json({ error: "В групповом паке должен остаться хотя бы один стикер." }, 409);
      await telegram("deleteStickerFromSet", { sticker: fileRecord.sticker_file_id });
      const { error: deleteError } = await admin.from("flamexbot_group_sticker_files").delete()
        .eq("workspace_id", workspace.id).eq("sticker_file_unique_id", fileUniqueId);
      if (deleteError) throw deleteError;
      const refreshed = await telegram("getStickerSet", { name: workspace.sticker_set_name });
      const currentPosition = new Map((refreshed.stickers ?? []).map((item: any, index: number) => [item.file_unique_id, index]));
      const { data: remaining, error: remainingError } = await admin.from("flamexbot_group_sticker_files")
        .select("id,sticker_file_unique_id").eq("workspace_id", workspace.id);
      if (remainingError) throw remainingError;
      const positionUpdates = await Promise.all((remaining ?? []).map(async (item: any) => {
        const position = currentPosition.get(item.sticker_file_unique_id);
        return await admin.from("flamexbot_group_sticker_files")
          .update({ position: Number(position ?? 0) }).eq("id", item.id);
      }));
      const positionError = positionUpdates.find((item: any) => item.error)?.error;
      if (positionError) throw positionError;
      const now = new Date().toISOString();
      await admin.from("flamexbot_group_sticker_workspaces").update({
        revision: Number(workspace.revision || 0) + 1,
        last_activity_at: now, updated_at: now,
      }).eq("id", workspace.id);
      await recordHistory("sticker_removed", { remaining: currentIds.size }, fileUniqueId);
      return json({ ok: true, deleted: true });
    }

    if (action === "edit") {
      if (!isPackManager) return json({ error: "Редактировать стикеры могут только владелец, создатель или редактор." }, 403);
      const fileUniqueId = String(body?.file_unique_id ?? "");
      const { data: fileRecord, error: fileError } = await admin.from("flamexbot_group_sticker_files")
        .select("sticker_file_id,sticker_file_unique_id").eq("workspace_id", workspace.id)
        .eq("sticker_file_unique_id", fileUniqueId).maybeSingle();
      if (fileError) throw fileError;
      if (!fileRecord) return json({ error: "Стикер не найден." }, 404);
      const emojiList = normalizeEmojiList(body?.emoji_list);
      const keywords = normalizeKeywords(body?.keywords);
      await telegram("setStickerEmojiList", { sticker: fileRecord.sticker_file_id, emoji_list: emojiList });
      await telegram("setStickerKeywords", { sticker: fileRecord.sticker_file_id, keywords });
      const { error: saveError } = await admin.from("flamexbot_group_sticker_files").update({
        emoji_list: emojiList, keywords, updated_at: new Date().toISOString(),
      }).eq("workspace_id", workspace.id).eq("sticker_file_unique_id", fileUniqueId);
      if (saveError) throw saveError;
      return json({ ok: true });
    }

    if (action === "move") {
      if (!isPackManager) return json({ error: "Менять порядок могут только владелец, создатель или редактор." }, 403);
      const fileUniqueId = String(body?.file_unique_id ?? "");
      const position = Number(body?.position);
      const set = await getSet();
      if (!set || !Number.isInteger(position) || position < 0 || position >= set.stickers.length) {
        return json({ error: "Позиция стикера некорректна." }, 400);
      }
      const sticker = set.stickers.find((item: any) => item.file_unique_id === fileUniqueId);
      if (!sticker) return json({ error: "Стикер не найден." }, 404);
      await telegram("setStickerPositionInSet", { sticker: sticker.file_id, position });
      const refreshed = await telegram("getStickerSet", { name: workspace.sticker_set_name });
      const moveUpdates = await Promise.all((refreshed.stickers ?? []).map(async (item: any, index: number) =>
        await admin.from("flamexbot_group_sticker_files").update({
          position: index, sticker_file_id: item.file_id, updated_at: new Date().toISOString(),
        }).eq("workspace_id", workspace.id).eq("sticker_file_unique_id", item.file_unique_id)));
      const moveUpdateError = moveUpdates.find((item: any) => item.error)?.error;
      if (moveUpdateError) throw moveUpdateError;
      const now = new Date().toISOString();
      await admin.from("flamexbot_group_sticker_workspaces").update({
        revision: Number(workspace.revision || 0) + 1,
        last_activity_at: now, updated_at: now,
      }).eq("id", workspace.id);
      await recordHistory("sticker_moved", { position }, fileUniqueId);
      return json({ ok: true });
    }

    if (action === "rename_workspace") {
      if (!isWorkspaceCreator && !isPackOwner) return json({ error: "Переименовывать пространство может его создатель или владелец пака." }, 403);
      const title = String(body?.title ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!title) return json({ error: "Название пространства не может быть пустым." }, 400);
      const { error: renameError } = await admin.from("flamexbot_group_sticker_workspaces").update({
        title, revision: Number(workspace.revision || 0) + 1,
        last_activity_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("id", workspace.id);
      if (renameError) throw renameError;
      await recordHistory("settings_changed", { title });
      return json({ ok: true, title });
    }

    if (action === "rename_pack") {
      if ((!isWorkspaceCreator && !isPackOwner) || !workspace.sticker_set_name) {
        return json({ error: "Переименовывать стикер-пак может только создатель пространства или владелец пака." }, 403);
      }
      const title = normalizePackTitle(body?.title);
      await telegram("setStickerSetTitle", { name: workspace.sticker_set_name, title });
      const { error: renameError } = await admin.from("flamexbot_group_sticker_workspaces").update({
        expected_title: title, revision: Number(workspace.revision || 0) + 1,
        last_activity_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("id", workspace.id);
      if (renameError) throw renameError;
      await recordHistory("settings_changed", { expected_title: title });
      return json({ ok: true, title });
    }

    if (action === "settings") {
      if (!isWorkspaceCreator && !isPackOwner) return json({ error: "Настройки доступны создателю пространства и владельцу пака." }, 403);
      const update: Record<string, unknown> = {
        revision: Number(workspace.revision || 0) + 1,
        last_activity_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      for (const key of ["members_can_add", "members_can_delete", "members_can_invite"]) {
        if (typeof body[key] === "boolean") update[key] = body[key];
      }
      const { error: settingsError } = await admin.from("flamexbot_group_sticker_workspaces").update(update).eq("id", workspace.id);
      if (settingsError) throw settingsError;
      await recordHistory("settings_changed", update);
      return json({ ok: true, settings: {
        members_can_add: update.members_can_add ?? workspace.members_can_add,
        members_can_delete: update.members_can_delete ?? workspace.members_can_delete,
        members_can_invite: update.members_can_invite ?? workspace.members_can_invite,
      } });
    }

    if (action === "promote") {
      if (!isWorkspaceCreator && !isPackOwner) return json({ error: "Изменять роли участников может только создатель пространства или владелец пака." }, 403);
      const targetTelegramId = String(body?.telegram_user_id ?? "");
      const role = String(body?.role ?? "");
      if (!/^[0-9]{5,20}$/.test(targetTelegramId) || !["editor", "participant"].includes(role)) {
        return json({ error: "Укажи участника и роль «Редактор» или «Участник»." }, 400);
      }
      if (targetTelegramId === workspace.created_by_telegram_id || targetTelegramId === workspace.owner_telegram_id) {
        return json({ error: "Нельзя менять роль создателя пространства или владельца пака." }, 409);
      }
      const { data: target, error: targetError } = await admin.from("flamexbot_group_sticker_members")
        .select("id").eq("workspace_id", workspace.id).eq("telegram_user_id", targetTelegramId).maybeSingle();
      if (targetError) throw targetError;
      if (!target) return json({ error: "Сначала участник должен открыть групповое пространство по ссылке из чата." }, 404);
      const { error: roleError } = await admin.from("flamexbot_group_sticker_members")
        .update({ role }).eq("id", target.id);
      if (roleError) throw roleError;
      await recordHistory("role_changed", { target_telegram_user_id: targetTelegramId, role });
      return json({ ok: true });
    }

    if (action === "share") {
      if (!workspace.members_can_invite && !isWorkspaceCreator && !isPackOwner) {
        return json({ error: "Приглашать участников может только создатель пространства или владелец пака." }, 403);
      }
      return json({
        ok: true,
        invite_url: "https://t.me/" + BOT_USERNAME + "?startapp=group_stickers",
        message: "Отправь эту ссылку в нужную группу. Когда участник откроет её из этой группы, Telegram передаст подписанный групповой контекст.",
      });
    }

    if (action === "preview") {
      const fileUniqueId = String(body?.file_unique_id ?? "");
      if (!fileUniqueId) return json({ error: "Не передан идентификатор стикера." }, 400);
      const set = await getSet();
      const sticker = (set?.stickers ?? []).find((item: any) => item.file_unique_id === fileUniqueId);
      if (!sticker) return json({ error: "Стикер больше не входит в групповой набор. Обнови страницу." }, 404);

      // Resolve the current file_id from the live set; never try to download file_unique_id.
      const file = await telegram("getFile", { file_id: String(sticker.file_id) });
      if (!file?.file_path || Number(file.file_size || 0) > 20 * 1024 * 1024) {
        return json({ error: "Файл стикера недоступен или превышает лимит Telegram." }, 413);
      }
      const response = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + file.file_path, {
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) return json({ error: "Telegram не смог отдать файл стикера. Повтори загрузку." }, 502);

      const path = String(file.file_path).toLowerCase();
      const mimeHeader = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      const contentType = sticker.is_video ? "video/webm"
        : sticker.is_animated ? "application/x-tgsticker"
        : ["image/webp", "image/jpeg", "image/png"].includes(mimeHeader) ? mimeHeader
        : path.endsWith(".webp") ? "image/webp"
        : path.endsWith(".jpg") || path.endsWith(".jpeg") ? "image/jpeg"
        : path.endsWith(".png") ? "image/png" : "application/octet-stream";
      if (contentType === "application/octet-stream") return json({ error: "Telegram вернул неизвестный формат файла стикера." }, 415);
      const headers = new Headers(cors);
      headers.set("Content-Type", contentType);
      headers.set("Cache-Control", "private, max-age=300");
      headers.set("Content-Disposition", "inline; filename=" + (sticker.is_video ? "flamex-sticker.webm" : sticker.is_animated ? "flamex-sticker.tgs" : "flamex-sticker.webp"));
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("X-FLAMEX-Sticker-Format", sticker.is_video ? "video" : sticker.is_animated ? "animated" : "static");
      headers.set("Vary", "Authorization, Origin");
      return new Response(response.body, { status: 200, headers });
    }

    return json({ error: "Неизвестное действие группового стикер-пака." }, 400);
  } catch (error) {
    if (reservedWorkspaceId && reservedSetName) {
      try {
        const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        await admin.from("flamexbot_group_sticker_workspaces").update({
          sticker_set_name: null,
          owner_profile_id: null,
          owner_telegram_id: null,
          pack_status: "error",
          last_error: String((error as any)?.message ?? error).slice(0, 180),
          updated_at: new Date().toISOString(),
        }).eq("id", reservedWorkspaceId).eq("sticker_set_name", reservedSetName).eq("pack_status", "creating");
      } catch (cleanupError) {
        console.error("Group sticker reservation cleanup failed:", (cleanupError as any)?.message ?? cleanupError);
      }
    }
    const message = String((error as any)?.message ?? "Не удалось выполнить действие с групповым стикер-паком.");
    console.error("flamexbot-group-stickers:", message.slice(0, 240));
    return json({ error: message.length > 220 ? "Не удалось выполнить действие с групповым стикер-паком." : message }, 500);
  }
});
