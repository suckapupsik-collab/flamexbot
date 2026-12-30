import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const ATTRIBUTION_PRICE = 30;
const BOT_USERNAME = "flamexgame";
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

async function telegramMultipart(method: string, form: FormData) {
  const response = await fetch(api(method), {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(25000),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    const error = new Error(result.description || "Telegram API request failed");
    Object.assign(error, { telegramCode: result.error_code || response.status });
    throw error;
  }
  return result.result;
}

function normalizeTitle(value: unknown, removeAttribution: boolean) {
  const suffix = removeAttribution ? " Стикер пак" : " Стикер пак | by @flamexgame";
  let title = String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  title = title.replace(/\s*Стикер пак\s*$/i, "").replace(/\s*\|\s*by\s+@flamexgame$/i, "").trim();
  const maxPrefix = 64 - Array.from(suffix).length;
  title = Array.from(title).slice(0, maxPrefix).join("").trim();
  if (title.length < 1) throw new Error("Название набора не может быть пустым.");
  return title + suffix;
}

function safeMime(response: Response, filePath: string) {
  const header = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const allowed = ["image/png", "image/jpeg", "image/webp", "video/webm", "application/x-tgsticker", "application/gzip"];
  if (allowed.includes(header)) return header;
  const path = filePath.toLowerCase();
  if (path.endsWith(".webp")) return "image/webp";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  if (path.endsWith(".webm")) return "video/webm";
  if (path.endsWith(".tgs")) return "application/x-tgsticker";
  return "application/octet-stream";
}

function stickerName(telegramId: string) {
  const unique = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  return `flamex_${telegramId}_${unique}_by_${BOT_USERNAME}`;
}

function validateStickerFile(value: FormDataEntryValue | null): File {
  if (!(value instanceof File)) throw new Error("Выбери изображение стикера.");
  const mime = value.type.toLowerCase();
  if (!["image/png", "image/webp"].includes(mime)) {
    throw new Error("Для статического стикера нужен PNG или WEBP.");
  }
  if (value.size < 1 || value.size > 512 * 1024) {
    throw new Error("Файл стикера должен быть не больше 512 КБ.");
  }
  return value;
}

function stickerUploadForm(method: "createNewStickerSet" | "addStickerToSet", args: {
  telegramId: string;
  name: string;
  title?: string;
  file: File;
}) {
  const form = new FormData();
  form.set("user_id", args.telegramId);
  form.set("name", args.name);
  form.set("sticker_file", args.file, args.file.name || "flamex-sticker.webp");
  const inputSticker = { sticker: "attach://sticker_file", format: "static", emoji_list: ["✨"] };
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
    const contentType = req.headers.get("content-type") ?? "";
    let body: Record<string, any> = {};
    let uploadFile: File | null = null;
    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const form = await req.formData();
      for (const [key, value] of form.entries()) {
        if (key !== "sticker_file" && typeof value === "string") body[key] = value;
      }
      uploadFile = validateStickerFile(form.get("sticker_file"));
    } else {
      body = await req.json().catch(() => ({}));
    }

    const action = String(body?.action ?? "get");
    const { data: registryRows, error: registryError } = await admin.from("flamexbot_sticker_packs")
      .select("id,telegram_user_id,owner_username,owner_display_name,sticker_set_name,expected_title,is_active,remove_bot_attribution,last_checked_at,last_error,created_at")
      .eq("telegram_user_id", telegramId).eq("is_active", true)
      .order("created_at", { ascending: true });
    if (registryError) throw registryError;
    const packs = registryRows ?? [];

    if (action === "get") {
      const requestedId = String(body?.pack_id ?? "");
      const registry = (requestedId ? packs.find((item: any) => item.id === requestedId) : null) || packs[0] || null;
      const packOptions = packs.map((item: any) => ({
        id: item.id,
        title: item.expected_title,
        name: item.sticker_set_name,
        link: "https://t.me/addstickers/" + item.sticker_set_name,
        remove_bot_attribution: item.remove_bot_attribution === true,
        last_checked_at: item.last_checked_at,
        last_error: item.last_error,
      }));
      if (!registry) return json({ pack: null, packs: [], stickers: [] });
      const set = await telegram("getStickerSet", { name: registry.sticker_set_name });
      const { data: stickerMetadata, error: metadataError } = await admin.from("flamexbot_sticker_metadata")
        .select("sticker_file_unique_id,sticker_file_id,emoji_list,keywords,position")
        .eq("sticker_pack_id", registry.id);
      if (metadataError) throw metadataError;
      const metadataByUniqueId = new Map((stickerMetadata ?? []).map((item: any) => [item.sticker_file_unique_id, item]));
      return json({
        pack: {
          id: registry.id,
          title: set.title,
          name: set.name,
          link: "https://t.me/addstickers/" + set.name,
          expected_title: registry.expected_title,
          remove_bot_attribution: registry.remove_bot_attribution === true,
          last_checked_at: registry.last_checked_at,
          sticker_count: Array.isArray(set.stickers) ? set.stickers.length : 0,
        },
        packs: packOptions,
        stickers: (set.stickers ?? []).map((sticker: any, index: number) => {
          const metadata: any = metadataByUniqueId.get(sticker.file_unique_id);
          const emojiList = Array.isArray(metadata?.emoji_list) && metadata.emoji_list.length
            ? metadata.emoji_list
            : (sticker.emoji ? [sticker.emoji] : ["✨"]);
          const format = sticker.is_animated ? "animated" : sticker.is_video ? "video" : "static";
          return {
            file_id: sticker.file_id,
            file_unique_id: sticker.file_unique_id,
            format,
            is_animated: sticker.is_animated === true,
            is_video: sticker.is_video === true,
            thumbnail_available: Boolean(sticker.thumbnail?.file_id),
            emoji: sticker.emoji || emojiList[0] || "✨",
            emoji_list: emojiList,
            keywords: Array.isArray(metadata?.keywords) ? metadata.keywords : [],
            width: sticker.width,
            height: sticker.height,
            position: index,
          };
        }),
      });
    }

    const packId = String(body?.pack_id ?? "");
    const registry = packs.find((item: any) => item.id === packId) ?? null;
    if (action !== "create" && !registry) {
      return json({ error: "Выбранный стикер-пак не найден или не принадлежит этому аккаунту." }, 404);
    }

    if (action === "create") {
      if (!uploadFile) return json({ error: "Выбери изображение нового стикера." }, 400);
      const title = normalizeTitle(body?.title, false);
      const setName = stickerName(telegramId);
      await telegramMultipart("createNewStickerSet", stickerUploadForm("createNewStickerSet", {
        telegramId, name: setName, title, file: uploadFile,
      }));
      const now = new Date().toISOString();
      const { data: createdPack, error: createError } = await admin.from("flamexbot_sticker_packs").insert({
        telegram_user_id: telegramId,
        owner_username: profile.telegram_username || profile.username || null,
        owner_display_name: profile.display_name || "Пользователь",
        sticker_set_name: setName,
        expected_title: title,
        is_active: true,
        remove_bot_attribution: false,
        last_checked_at: now,
        last_error: null,
        updated_at: now,
      }).select("id,sticker_set_name,expected_title,remove_bot_attribution").single();
      if (createError) throw createError;
      try {
        const createdSet = await telegram("getStickerSet", { name: setName });
        const firstSticker = createdSet?.stickers?.[0];
        if (firstSticker?.file_unique_id) {
          const { error: metadataSaveError } = await admin.from("flamexbot_sticker_metadata").upsert({
            sticker_pack_id: createdPack.id,
            telegram_user_id: telegramId,
            sticker_file_unique_id: firstSticker.file_unique_id,
            sticker_file_id: firstSticker.file_id,
            emoji_list: ["✨"],
            keywords: [],
            position: 0,
            updated_at: new Date().toISOString(),
          }, { onConflict: "sticker_pack_id,sticker_file_unique_id" });
          if (metadataSaveError) console.warn("New sticker metadata save failed:", metadataSaveError.message);
        }
      } catch (metadataSyncError) {
        console.warn("New sticker metadata sync skipped:", (metadataSyncError as any)?.message ?? metadataSyncError);
      }
      return json({
        ok: true,
        created: true,
        pack: {
          id: createdPack.id,
          title,
          name: setName,
          link: "https://t.me/addstickers/" + setName,
          remove_bot_attribution: false,
        },
      });
    }

    if (action === "add") {
      if (!uploadFile) return json({ error: "Выбери изображение стикера." }, 400);
      const set = await telegram("getStickerSet", { name: registry.sticker_set_name });
      if ((set.stickers ?? []).length >= 120) {
        return json({ error: "В обычном стикер-паке Telegram максимум 120 стикеров." }, 409);
      }
      await telegramMultipart("addStickerToSet", stickerUploadForm("addStickerToSet", {
        telegramId, name: registry.sticker_set_name, file: uploadFile,
      }));
      try {
        const updatedSet = await telegram("getStickerSet", { name: registry.sticker_set_name });
        const lastSticker = updatedSet?.stickers?.[updatedSet.stickers.length - 1];
        if (lastSticker?.file_unique_id) {
          const { error: metadataSaveError } = await admin.from("flamexbot_sticker_metadata").upsert({
            sticker_pack_id: registry.id,
            telegram_user_id: telegramId,
            sticker_file_unique_id: lastSticker.file_unique_id,
            sticker_file_id: lastSticker.file_id,
            emoji_list: ["✨"],
            keywords: [],
            position: (updatedSet.stickers.length || 1) - 1,
            updated_at: new Date().toISOString(),
          }, { onConflict: "sticker_pack_id,sticker_file_unique_id" });
          if (metadataSaveError) console.warn("Added sticker metadata save failed:", metadataSaveError.message);
        }
      } catch (metadataSyncError) {
        console.warn("Added sticker metadata sync skipped:", (metadataSyncError as any)?.message ?? metadataSyncError);
      }
      const now = new Date().toISOString();
      await admin.from("flamexbot_sticker_packs").update({
        last_checked_at: now, last_error: null, updated_at: now,
        owner_username: profile.telegram_username || profile.username || registry.owner_username,
        owner_display_name: profile.display_name || registry.owner_display_name,
      }).eq("id", registry.id);
      return json({ ok: true, added: true });
    }

    if (action === "purchase_attribution") {
      if (registry.remove_bot_attribution === true) {
        return json({ ok: true, already_active: true, remove_bot_attribution: true });
      }
      const now = new Date();
      const nowIso = now.toISOString();
      await admin.from("flamexbot_sticker_pack_payments")
        .update({ status: "expired" })
        .eq("sticker_pack_id", registry.id).eq("status", "pending").lte("valid_until", nowIso);

      let { data: payment, error: paymentLookupError } = await admin.from("flamexbot_sticker_pack_payments")
        .select("id,invoice_payload,valid_until,status")
        .eq("sticker_pack_id", registry.id).eq("telegram_user_id", telegramId)
        .eq("status", "pending").gt("valid_until", nowIso)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (paymentLookupError) throw paymentLookupError;
      if (!payment) {
        const payload = `flamexbot_sticker_attribution:${registry.id}:${crypto.randomUUID()}`;
        const { data: inserted, error: insertError } = await admin.from("flamexbot_sticker_pack_payments").insert({
          sticker_pack_id: registry.id,
          user_id: auth.user.id,
          telegram_user_id: telegramId,
          invoice_payload: payload,
          currency: "XTR",
          total_amount: ATTRIBUTION_PRICE,
          status: "pending",
          valid_until: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        }).select("id,invoice_payload,valid_until,status").single();
        if (insertError) throw insertError;
        payment = inserted;
      }
      const invoiceUrl = await telegram("createInvoiceLink", {
        title: "Убрать подпись FLAMEXBOT",
        description: "Убери видимую подпись by @flamexgame из названия выбранного стикер-пака.",
        payload: payment.invoice_payload,
        provider_token: "",
        currency: "XTR",
        prices: [{ label: "Убрать подпись бота", amount: ATTRIBUTION_PRICE }],
        start_parameter: "sticker-attribution",
      });
      return json({
        ok: true,
        invoice_url: String(invoiceUrl),
        price_stars: ATTRIBUTION_PRICE,
        status: "pending",
        valid_until: payment.valid_until,
      });
    }

    if (action === "preview") {
      const fileId = String(body?.file_id ?? "");
      const fileUniqueId = String(body?.file_unique_id ?? "");
      if (!fileId && !fileUniqueId) return json({ error: "Не передан идентификатор стикера." }, 400);
      const set = await telegram("getStickerSet", { name: registry.sticker_set_name });
      const sticker = (set.stickers ?? []).find((item: any) =>
        (fileUniqueId && item.file_unique_id === fileUniqueId) || (fileId && item.file_id === fileId)
      );
      if (!sticker) {
        console.warn("FLAMEXBOT_STICKER_PREVIEW_NOT_IN_SET", JSON.stringify({
          pack_id: registry.id,
          set_name: registry.sticker_set_name,
          has_file_id: Boolean(fileId),
          has_file_unique_id: Boolean(fileUniqueId),
        }));
        return json({ error: "Стикер больше не входит в этот набор. Обнови список стикеров." }, 404);
      }

      // Serve original Telegram media: WEBP as image, TGS as Lottie data, WEBM as video.
      const currentFileId = String(sticker.file_id ?? "");
      if (!currentFileId) return json({ error: "Telegram не вернул file_id стикера." }, 502);
      const file = await telegram("getFile", { file_id: currentFileId });
      if (!file?.file_path || Number(file.file_size || 0) > 20 * 1024 * 1024) {
        return json({ error: "Файл стикера недоступен или превышает лимит Telegram." }, 413);
      }
      const response = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + file.file_path, {
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) return json({ error: "Telegram не смог отдать файл стикера. Повтори загрузку." }, 502);

      const path = String(file.file_path).toLowerCase();
      const contentType = sticker.is_video ? "video/webm"
        : sticker.is_animated ? "application/x-tgsticker"
        : safeMime(response, file.file_path);
      const headers = new Headers(cors);
      headers.set("Content-Type", contentType);
      headers.set("Cache-Control", "private, max-age=300");
      headers.set("Content-Disposition", "inline; filename=flamex-sticker-" + (path.endsWith(".webm") ? "sticker.webm" : path.endsWith(".tgs") ? "sticker.tgs" : "sticker.webp"));
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("X-FLAMEX-Sticker-Format", sticker.is_video ? "video" : sticker.is_animated ? "animated" : "static");
      headers.set("Vary", "Authorization, Origin");
      return new Response(response.body, { status: 200, headers });
    }

    if (action === "rename") {
      const title = normalizeTitle(body?.title, registry.remove_bot_attribution === true);
      await telegram("setStickerSetTitle", { name: registry.sticker_set_name, title });
      const now = new Date().toISOString();
      const { error } = await admin.from("flamexbot_sticker_packs").update({
        expected_title: title,
        owner_username: profile.telegram_username || profile.username || registry.owner_username,
        owner_display_name: profile.display_name || registry.owner_display_name,
        last_checked_at: now,
        last_error: null,
        updated_at: now,
      }).eq("id", registry.id);
      if (error) throw error;
      return json({ ok: true, title });
    }

    const set = await telegram("getStickerSet", { name: registry.sticker_set_name });
    const fileId = String(body?.file_id ?? "");
    const sticker = (set.stickers ?? []).find((item: any) => item.file_id === fileId);
    if (!sticker || !fileId) return json({ error: "Стикер не найден в выбранном наборе." }, 404);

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
      const { error: metadataSaveError } = await admin.from("flamexbot_sticker_metadata").upsert({
        sticker_pack_id: registry.id,
        telegram_user_id: telegramId,
        sticker_file_unique_id: sticker.file_unique_id,
        sticker_file_id: fileId,
        emoji_list: emojiList,
        keywords,
        position: (set.stickers ?? []).findIndex((item: any) => item.file_unique_id === sticker.file_unique_id),
        updated_at: new Date().toISOString(),
      }, { onConflict: "sticker_pack_id,sticker_file_unique_id" });
      if (metadataSaveError) throw metadataSaveError;
      return json({ ok: true });
    }

    if (action === "move") {
      const position = Number(body?.position);
      if (!Number.isInteger(position) || position < 0 || position >= (set.stickers ?? []).length) {
        return json({ error: "Укажи корректную позицию стикера." }, 400);
      }
      await telegram("setStickerPositionInSet", { sticker: fileId, position });
      const reordered = await telegram("getStickerSet", { name: registry.sticker_set_name });
      const updates = (reordered.stickers ?? []).map((item: any, index: number) => admin.from("flamexbot_sticker_metadata")
        .update({ sticker_file_id: item.file_id, position: index, updated_at: new Date().toISOString() })
        .eq("sticker_pack_id", registry.id).eq("sticker_file_unique_id", item.file_unique_id));
      await Promise.all(updates);
      return json({ ok: true });
    }

    if (action === "delete") {
      if ((set.stickers ?? []).length <= 1) return json({ error: "В наборе должен остаться хотя бы один стикер." }, 409);
      await telegram("deleteStickerFromSet", { sticker: fileId });
      const { error: metadataDeleteError } = await admin.from("flamexbot_sticker_metadata")
        .delete().eq("sticker_pack_id", registry.id).eq("sticker_file_unique_id", sticker.file_unique_id);
      if (metadataDeleteError) throw metadataDeleteError;
      return json({ ok: true });
    }

    return json({ error: "Неизвестное действие." }, 400);
  } catch (error) {
    const message = (error as any)?.message ?? String(error);
    console.error("flamexbot-sticker-packs:", message);
    return json({ error: message.length > 220 ? "Не удалось выполнить действие со стикер-паком." : message }, 500);
  }
});
