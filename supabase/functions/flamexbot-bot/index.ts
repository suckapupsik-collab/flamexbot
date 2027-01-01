import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { buildFlamexStickerSetTitle, convertFlamexFont, getAudioCommandSource, getFlamexStickerSetName, getStoryTileBounds, isBusinessCommandText } from "./media-command-logic.js";

const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const AUDD_API_TOKEN = Deno.env.get("AUDD_API_TOKEN") ?? "";
const APP_URL = "https://flamexbot.pages.dev";
let FOUNDER_TELEGRAM_ID = "";
let FOUNDER_PROFILE_ID = "";
let founderIdentityLoadAttempted = false;
const WEBHOOK_URL = "https://yxmfhnbqzudoiwjlrpui.supabase.co/functions/v1/flamexbot-bot";

const API = BOT_TOKEN ? `https://api.telegram.org/bot${BOT_TOKEN}` : "";
// Moderation (.mute, .mutestick, .antimat) deletes inbound messages only; guarded in the Business message handler.
const ALLOW_BUSINESS_MESSAGE_DELETION = true;
// Full-conversation panic delete stays locked: destructive and outside the moderation rules.
const ALLOW_PANIC_DELETION = false;
const admin = SUPABASE_URL && SERVICE_ROLE_KEY ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } }) : null;

async function ensureFounderIdentity() {
  if (founderIdentityLoadAttempted) return;
  founderIdentityLoadAttempted = true;
  if (!admin) return;
  const { data, error } = await admin.rpc("flamexbot_owner_identity_for_service_role");
  if (error) {
    console.error("FLAMEXBOT_OWNER_IDENTITY_LOOKUP_FAILED", error.code || "DATABASE_ERROR");
    return;
  }
  const owner = Array.isArray(data) ? data[0] : data;
  const telegramId = String(owner?.telegram_id || "");
  const profileId = String(owner?.profile_id || "");
  if (/^\d{5,20}$/.test(telegramId)) FOUNDER_TELEGRAM_ID = telegramId;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(profileId)) FOUNDER_PROFILE_ID = profileId;
  if (!FOUNDER_TELEGRAM_ID || !FOUNDER_PROFILE_ID) console.error("FLAMEXBOT_OWNER_IDENTITY_NOT_CONFIGURED");
}


function isFlamexNewYearEventActive(now = new Date()) {
  const values = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now).map(item => [item.type, item.value]));
  const localTime = String(values.year) + "-" + String(values.month) + "-" + String(values.day) +
    "T" + String(values.hour) + ":" + String(values.minute) + ":" + String(values.second);
  return localTime >= "2026-12-31T00:00:00" && localTime < "2027-01-04T00:00:00";
}


// Small per-isolate caches remove repeated membership/profile lookups on rapid Business commands.
// Negative authorization results use shorter TTLs so new subscriptions/registrations take effect quickly.
const telegramBanCache = new Map<string, { value: any; expiresAt: number }>();
const channelMembershipCache = new Map<string, { value: boolean; expiresAt: number }>();
const registeredProfileCache = new Map<string, { value: boolean; expiresAt: number }>();
const commandProtectionCache = new Map<string, { value: boolean; expiresAt: number }>();
const businessConnectionCache = new Map<string, { value: any; expiresAt: number }>();
const BUSINESS_CONNECTION_CACHE_TTL_MS = 3_000;
// Tracks messages already removed by the ingress moderation fast path so the slower
// archive/automation pass does not issue a duplicate delete request.
const earlyMutedBusinessMessageKeys = new Set<string>();
type PendingBusinessDeleteBatch = {
  connectionId: string;
  chatId: string;
  messageIds: Set<number>;
  waiters: Array<{ resolve: () => void; reject: (error: unknown) => void }>;
  timer: ReturnType<typeof setTimeout> | null;
  flushing: boolean;
};
const pendingBusinessDeleteBatches = new Map<string, PendingBusinessDeleteBatch>();
function businessMessageKey(connectionId: unknown, chatId: unknown, messageId: unknown) {
  return `${String(connectionId ?? "")}:${String(chatId ?? "")}:${String(messageId ?? "")}`;
}
function rememberEarlyMutedMessage(connectionId: unknown, chatId: unknown, messageId: unknown) {
  const key = businessMessageKey(connectionId, chatId, messageId);
  earlyMutedBusinessMessageKeys.add(key);
  if (earlyMutedBusinessMessageKeys.size > 2000) {
    const oldest = earlyMutedBusinessMessageKeys.values().next().value;
    if (oldest) earlyMutedBusinessMessageKeys.delete(oldest);
  }
}
function consumeEarlyMutedMessage(connectionId: unknown, chatId: unknown, messageId: unknown) {
  return earlyMutedBusinessMessageKeys.delete(businessMessageKey(connectionId, chatId, messageId));
}
async function flushBusinessDeleteBatch(key: string) {
  const batch = pendingBusinessDeleteBatches.get(key);
  if (!batch || batch.flushing) return;
  batch.flushing = true;
  pendingBusinessDeleteBatches.delete(key);
  if (batch.timer) clearTimeout(batch.timer);
  try {
    await telegram("deleteBusinessMessages", {
      business_connection_id: batch.connectionId,
      chat_id: batch.chatId,
      message_ids: [...batch.messageIds],
    });
    for (const waiter of batch.waiters) waiter.resolve();
  } catch (error) {
    for (const waiter of batch.waiters) waiter.reject(error);
  }
}
function deleteBusinessMessageBatched(connectionId: string, chatId: string, messageId: number) {
  const key = businessMessageKey(connectionId, chatId, "batch");
  let batch = pendingBusinessDeleteBatches.get(key);
  if (!batch) {
    batch = {
      connectionId, chatId, messageIds: new Set<number>(), waiters: [],
      timer: null, flushing: false,
    };
    pendingBusinessDeleteBatches.set(key, batch);
  }
  const promise = new Promise<void>((resolve, reject) => {
    batch!.waiters.push({ resolve, reject });
  });
  batch.messageIds.add(messageId);
  if (batch.messageIds.size >= 100) {
    void flushBusinessDeleteBatch(key);
  } else if (!batch.timer) {
    batch.timer = setTimeout(() => { void flushBusinessDeleteBatch(key); }, 25);
  }
  return promise;
}
async function isBusinessCommandProtected(targetTelegramId: string) {
  if (!admin) return false;
  const cached = commandProtectionCache.get(targetTelegramId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const { data, error } = await admin.from("profiles")
    .select("command_protection_expires_at,command_protection_disabled")
    .eq("telegram_id", targetTelegramId).maybeSingle();
  if (error) throw error;
  const expiresAt = data?.command_protection_expires_at
    ? new Date(data.command_protection_expires_at).getTime() : 0;
  const protectedNow = expiresAt > Date.now() && data?.command_protection_disabled !== true;
  commandProtectionCache.set(targetTelegramId, { value: protectedNow, expiresAt: Date.now() + 2000 });
  if (commandProtectionCache.size > 1000) {
    const oldest = commandProtectionCache.keys().next().value;
    if (oldest !== undefined) commandProtectionCache.delete(oldest);
  }
  return protectedNow;
}
function isRetryableTelegramError(error: unknown) {
  const value = error as any;
  const code = Number(value?.telegramErrorCode ?? 0);
  const retryAfter = Number(value?.retryAfterSeconds ?? 0);
  const message = String(value?.message ?? error ?? "").toLowerCase();
  return retryAfter > 0 || code === 429 || code >= 500 ||
    /fetch failed|network error|connection reset|timed? out|timeout|temporarily unavailable|worker exceeded/i.test(message);
}
function rememberCacheValue<T>(cache: Map<string, { value: T; expiresAt: number }>, key: string, value: T, ttlMs: number) {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  if (cache.size > 1000) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  return value;
}

let telegramWebhookSecretCache: string | null = null;
async function getTelegramWebhookSecret() {
  if (telegramWebhookSecretCache) return telegramWebhookSecretCache;
  if (!admin) throw new Error("Supabase service role is unavailable for webhook setup");
  const { data, error } = await admin.rpc("get_flamexbot_telegram_webhook_secret");
  if (error) throw new Error("Could not read the Telegram webhook secret from Vault: " + error.message);
  if (typeof data !== "string" || data.length < 32 || data.length > 256) {
    throw new Error("The Vault Telegram webhook secret is missing or invalid");
  }
  telegramWebhookSecretCache = data;
  return data;
}
async function retireLegacyTelegramWebhookSecret() {
  if (!admin) return;
  const { error } = await admin.rpc("retire_flamexbot_telegram_webhook_legacy_secret");
  if (error) console.warn("Legacy Telegram webhook token retirement skipped:", error.message);
}

function isFounderTarget(chatId: unknown, userId?: unknown) {
  return String(chatId ?? "") === FOUNDER_TELEGRAM_ID || String(userId ?? "") === FOUNDER_TELEGRAM_ID;
}

async function getTelegramProfileAccess(telegramUserId: unknown) {
  if (!admin || telegramUserId == null) return { registered: false, ban: null };
  const key = String(telegramUserId);
  const banCached = telegramBanCache.get(key);
  const profileCached = registeredProfileCache.get(key);
  const now = Date.now();
  if (banCached && banCached.expiresAt > now && profileCached && profileCached.expiresAt > now) {
    return { registered: profileCached.value, ban: banCached.value };
  }

  // Registration and moderation flags are on the same row, so read them together.
  const { data, error } = await admin.from("profiles")
    .select("id,is_banned,ban_reason")
    .eq("telegram_id", key)
    .maybeSingle();
  if (error) throw error;
  const registered = Boolean(data?.id);
  const ban = data?.is_banned ? {
    reason: data.ban_reason || "Этот аккаунт заблокирован администрацией FLAMEXBOT.",
  } : null;
  rememberCacheValue(registeredProfileCache, key, registered, registered ? 25_000 : 5_000);
  rememberCacheValue(telegramBanCache, key, ban, 10_000);
  return { registered, ban };
}
async function getTelegramBan(telegramUserId: unknown) {
  return (await getTelegramProfileAccess(telegramUserId)).ban;
}

const answeredCallbackQueries = new Set<string>();
const callbackFeedbackContexts = new Map<string, { chatId: number | string; businessConnectionId?: string }>();
async function telegram(method: string, body: Record<string, unknown>) {
  if (!ALLOW_BUSINESS_MESSAGE_DELETION && ["deleteBusinessMessages", "deleteMessage", "deleteMessages"].includes(method)) {
    console.error("FLAMEXBOT_SAFETY_BLOCKED_MESSAGE_DELETION", JSON.stringify({
      method,
      chat_id: body.chat_id ?? null,
      message_ids: Array.isArray(body.message_ids) ? body.message_ids : (body.message_id != null ? [body.message_id] : []),
      stack: new Error().stack?.split("\n").slice(1, 5),
    }));
    throw new Error("Message deletion is disabled by FLAMEXBOT safety lock");
  }
  if (method === "answerCallbackQuery" && body.callback_query_id != null) {
    const callbackId = String(body.callback_query_id);
    if (answeredCallbackQueries.has(callbackId)) {
      const feedback = String(body.text ?? "").trim();
      if (feedback && !/^(Запрос принят|Функция включена\\.|Функция выключена\\.|Переписка очищена\\.|Удаление отменено\\.)$/i.test(feedback)) {
        const context = callbackFeedbackContexts.get(callbackId);
        if (context) {
          const safeFeedback = feedback.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
          const notice = tgEmoji("warning") + " <b>" + safeFeedback + "</b>";
          try {
            if (context.businessConnectionId) await sendBusinessReply(context.businessConnectionId, context.chatId, notice, "HTML");
            else await sendRichTelegramMessage(context.chatId, notice, "HTML");
          } catch (feedbackError) { console.warn("Callback feedback delivery failed:", (feedbackError as any)?.message ?? feedbackError); }
        }
      }
      return true;
    }
    answeredCallbackQueries.add(callbackId);
    if (answeredCallbackQueries.size > 500) answeredCallbackQueries.clear();
  }
  let payload: Record<string, unknown> = { ...body };
  const preservePlainEmoji = body.preserve_plain_emoji === true;
  delete payload.preserve_plain_emoji;
  if (!preservePlainEmoji) {
    if (typeof body.text === "string") payload.text = stripStandardEmojiOutsidePremiumTags(body.text);
    if (typeof body.caption === "string") payload.caption = stripStandardEmojiOutsidePremiumTags(body.caption);
  }
  if ((typeof payload.text === "string" && /<tg-emoji/.test(payload.text)) ||
      (typeof payload.caption === "string" && /<tg-emoji/.test(payload.caption))) {
    const availableEmojiIds = await getAvailablePremiumEmojiIds();
    const cleanPremiumMarkup = (value: string) => value.replace(
      /<tg-emoji emoji-id="([0-9]+)">([^<]*)<\/tg-emoji>/g,
      (_match, id, _fallback) => availableEmojiIds.has(String(id)) ? _match : "",
    );
    if (typeof payload.text === "string") payload.text = cleanPremiumMarkup(payload.text);
    if (typeof payload.caption === "string") payload.caption = cleanPremiumMarkup(payload.caption);
  }
  if (body.reply_markup && typeof body.reply_markup === "object") {
    try {
      const available = await getAvailablePremiumEmojiIds();
      const icons: Record<string, keyof typeof PREMIUM_EMOJI> = {
        open: "sparkles", settings: "settings", back: "back", home: "home",
        refresh: "refresh", success: "success", confirm: "success", unlock: "success",
        cancel: "cancel", help: "help", download: "download", export: "download",
        security: "lock", premium: "diamond", star: "star", upload: "upload",
        search: "search", folder: "folder", profile: "user",
      };
      const stripButtonEmoji = (value: string) => value
        .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D]/gu, "")
        .replace(/\s{2,}/g, " ").trim();
      const enrich = (rows: unknown) => Array.isArray(rows) ? rows.map((row: any) =>
        Array.isArray(row) ? row.map((button: any) => {
          if (!button || typeof button !== "object") return button;
          const cleanText = typeof button.text === "string" ? stripButtonEmoji(button.text) : button.text;
          const normalizedButton = cleanText !== button.text ? { ...button, text: cleanText || "Открыть" } : { ...button };
          const label = (String(normalizedButton.text ?? "") + " " + String(normalizedButton.callback_data ?? "")).toLowerCase();
          if (!normalizedButton.style) normalizedButton.style =
            /отмен|удалить|заблок|сбросить|ban|delete|cancel|panic_no/i.test(label) ? "danger" :
            /подтверд|да,|сохран|готово|включить|оплат|купить|success|confirm/i.test(label) ? "success" : "primary";
          if (normalizedButton.icon_custom_emoji_id) return normalizedButton;
          const key = /отмен|cancel|закрыть/.test(label) ? "cancel"
            : /назад|back/.test(label) ? "back"
            : /обнов|refresh|повтор/.test(label) ? "refresh"
            : /инструкц|помощ|help|команд|guide/.test(label) ? "help"
            : /экспорт|скач|download/.test(label) ? "download"
            : /настрой|settings/.test(label) ? "settings"
            : /домой|главн|home/.test(label) ? "home"
            : /подтверд|готово|продолж|сохран/.test(label) ? "success"
            : /профил|аккаунт/.test(label) ? "profile"
            : /оплат|stars|звезд/.test(label) ? "star"
            : /premium|тариф/.test(label) ? "diamond"
            : /выключить антимут|выключить мут|размут|unmute/.test(label) ? "unlock"
             : /включить мут|мут|mute/.test(label) ? "lock"
             : /защит|безопас|lock/.test(label) ? "security"
            : /загруз|отправ|upload/.test(label) ? "upload"
            : /поиск|найти|search/.test(label) ? "search"
            : /папк|архив/.test(label) ? "folder"
            : /открыть|запустить|старт|подключ|войти|прилож/.test(label) ? "open"
            : null;
          if (!key) return normalizedButton;
          const emoji = PREMIUM_EMOJI[icons[key] ?? key as keyof typeof PREMIUM_EMOJI];
          return emoji && available.has(emoji.id) ? { ...normalizedButton, icon_custom_emoji_id: emoji.id } : normalizedButton;
        }) : row
      ) : rows;
      const markup = body.reply_markup as Record<string, unknown>;
      const enhanced = { ...markup };
      if (markup.inline_keyboard) enhanced.inline_keyboard = enrich(markup.inline_keyboard);
      if (markup.keyboard) enhanced.keyboard = enrich(markup.keyboard);
      payload = { ...payload, reply_markup: enhanced };
    } catch (error) {
      console.warn("Telegram button emoji enrichment skipped:", (error as any)?.message ?? error);
    }
  }
  payload = sanitizeTelegramPayload(payload);
  const telegramStartedAt = Date.now();
  const response = await fetch(`${API}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(method === "getFile" ? 8000 : 15000),
  });
  const data = await response.json();
  const telegramDurationMs = Date.now() - telegramStartedAt;
  if (telegramDurationMs >= 250) {
    console.log("flamexbot telegram api slow", JSON.stringify({
      method, duration_ms: telegramDurationMs, ok: Boolean(response.ok && data.ok),
      status: response.status,
    }));
  }
  if (!response.ok || !data.ok) {
    const message = String(data.description ?? `Telegram API ${method} failed`);
    if (JSON.stringify(payload) !== JSON.stringify(body)
        && /icon_custom_emoji_id|custom emoji|BUTTON_TYPE_INVALID|BUTTON_DATA_INVALID|keyboard button|button.*invalid/i.test(message)) {
      const fallbackPayload = JSON.parse(JSON.stringify(payload)) as Record<string, any>;
      const fallbackMarkup = fallbackPayload.reply_markup;
      for (const key of ["inline_keyboard", "keyboard"]) {
        if (Array.isArray(fallbackMarkup?.[key])) {
          fallbackMarkup[key] = fallbackMarkup[key].map((row: any) => Array.isArray(row)
            ? row.map((button: any) => {
                if (!button || typeof button !== "object") return button;
                const clean = { ...button };
                delete clean.icon_custom_emoji_id;
                return clean;
              })
            : row);
        }
      }
      const fallbackResponse = await fetch(`${API}/${method}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fallbackPayload),
      });
      const fallbackData = await fallbackResponse.json();
      if (!fallbackResponse.ok || !fallbackData.ok) {
        const fallbackError = new Error(fallbackData.description ?? `Telegram API ${method} failed`);
        Object.assign(fallbackError, {
          telegramErrorCode: Number(fallbackData.error_code ?? fallbackResponse.status),
          retryAfterSeconds: Number(fallbackData.parameters?.retry_after ?? 0),
          telegramMethod: method,
        });
        throw fallbackError;
      }
      return fallbackData.result;
    }
    const telegramError = new Error(message);
    Object.assign(telegramError, {
      telegramErrorCode: Number(data.error_code ?? response.status),
      retryAfterSeconds: Number(data.parameters?.retry_after ?? 0),
      telegramMethod: method,
    });
    throw telegramError;
  }
  return data.result;
}
function explainTelegramSendError(error: unknown) {
  const raw = String((error as any)?.message ?? error ?? "ошибка Telegram API");
  const lower = raw.toLowerCase();
  if (/blocked by the user|bot was blocked|user is deactivated|chat not found|peer_id_invalid/.test(lower)) return "Telegram отклонил отправку: чат недоступен или получатель ограничил сообщения. FLAMEXBOT не может обходить блокировки.";
  if (/business_connection_invalid|business connection.*(invalid|not found|disabled)/.test(lower)) return "Telegram Business-подключение недействительно или отключено. Переподключи его в настройках Telegram.";
  if (/not enough rights|can't write|can_reply|chat_write_forbidden|have no rights/.test(lower)) return "Telegram не разрешил отправку: у Business-подключения нет нужного права или чат недоступен для ответа.";
  if (/too many requests|retry after/.test(lower)) return "Telegram временно ограничил отправку. Подожди и попробуй позже вручную.";
  return `Telegram отклонил отправку: ${raw.slice(0, 220)}`;
}
const PREMIUM_EMOJI: Record<string, { id: string; fallback: string }> = {
  back: { id: "5877536313623711363", fallback: "⬅️" },
  home: { id: "5807868868886009920", fallback: "🏠" },
  success: { id: "5920052658743283381", fallback: "✅" },
  cancel: { id: "5258226313285607065", fallback: "❌" },
  settings: { id: "5258420634785947640", fallback: "⚙️" },
  refresh: { id: "5260687119092817530", fallback: "🔄" },
  trash: { id: "5258130763148172425", fallback: "🗑" },
  diamond: { id: "5807465992363710697", fallback: "💎" },
  star: { id: "5874948844935974490", fallback: "⭐️" },
  lightning: { id: "5843553939672274145", fallback: "⚡️" },
  crown: { id: "5807868868886009920", fallback: "👑" },
  folder: { id: "5875206779196935950", fallback: "📁" },
  document: { id: "5258477770735885832", fallback: "📄" },
  download: { id: "5258336354642697821", fallback: "⬇️" },
  upload: { id: "5260652420052032852", fallback: "⬆️" },
  book: { id: "5258328383183396223", fallback: "📖" },
  search: { id: "5260341314095947411", fallback: "🔍" },
  help: { id: "5258503720928288433", fallback: "❓" },
  warning: { id: "5258474669769497337", fallback: "⚠️" },
  edit: { id: "5839380464116175529", fallback: "✏️" },
  attach: { id: "5260730055880876557", fallback: "📎" },
  lock: { id: "5258476306152038031", fallback: "🔒" },
  unlock: { id: "5258514780469075716", fallback: "🔓" },
  user: { id: "5258362837411045098", fallback: "👤" },
  users: { id: "5258513401784573443", fallback: "👥" },
  card: { id: "5258260149037965799", fallback: "💳" },
  coin: { id: "5258368777350816286", fallback: "🪙" },
  sparkles: { id: "5877318502947229960", fallback: "✨" },
  robot: { id: "5258093637450866522", fallback: "🤖" },
  calendar: { id: "5258105663359294787", fallback: "🗓" },
};
let premiumEmojiCheck: Promise<Set<string>> | null = null;
async function getAvailablePremiumEmojiIds(): Promise<Set<string>> {
  // Avoid a separate Telegram API round-trip on every cold isolate. Telegram validates
  // the IDs on send; sendRichTelegramMessage/telegram retry with fallback emoji if needed.
  if (!premiumEmojiCheck) {
    premiumEmojiCheck = Promise.resolve(new Set(Object.values(PREMIUM_EMOJI).map(item => item.id)));
  }
  return premiumEmojiCheck;
}
function tgEmoji(name: keyof typeof PREMIUM_EMOJI, fallback?: string) {
  const item = PREMIUM_EMOJI[name] ?? PREMIUM_EMOJI.sparkles;
  return `<tg-emoji emoji-id="${item.id}">${fallback ?? item.fallback}</tg-emoji>`;
}
function normalizeTelegramText(value: string) {
  return value.replace(/\n/g, "\n").replace(/(^|\s)\/n(?=\s|$)/g, "$1\n");
}
function stripStandardEmojiOutsidePremiumTags(value: string) {
  const normalized = normalizeTelegramText(value);
  return normalized.split(/(<tg-emoji[^>]*>[^<]*<\/tg-emoji>)/g).map(part =>
    part.startsWith("<tg-emoji ") ? part : part.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D]/gu, "")
  ).join("");
}
function sanitizeTelegramUtf8(value: string): string {
  return Array.from(value).map(char => {
    const point = char.codePointAt(0) ?? 0;
    return point >= 0xD800 && point <= 0xDFFF ? "\uFFFD" : char;
  }).join("");
}
function sanitizeTelegramPayload(value: any): any {
  if (typeof value === "string") return sanitizeTelegramUtf8(value);
  if (Array.isArray(value)) return value.map(sanitizeTelegramPayload);
  if (value && typeof value === "object") {
    const clean: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) clean[key] = sanitizeTelegramPayload(item);
    return clean;
  }
  return value;
}
function truncateTelegramText(value: unknown, max: number): string {
  return Array.from(sanitizeTelegramUtf8(String(value ?? "")).normalize("NFC")).slice(0, max).join("");
}
async function sendRichTelegramMessage(
  chatId: number | string,
  body: string,
  parseMode?: string,
  replyMarkup?: Record<string, unknown>,
  connectionId?: string,
  archiveInbox = true,
) {
  const available = await getAvailablePremiumEmojiIds();
  const emojiPattern = new RegExp('<tg-emoji emoji-id="([0-9]+)">([^<]*)</tg-emoji>', 'g');
  const effectiveParseMode = parseMode || "HTML";
  const emojiCleanBody = stripStandardEmojiOutsidePremiumTags(body);
  const sourceBody = parseMode ? emojiCleanBody : emojiCleanBody.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const richBody = effectiveParseMode === "HTML"
    ? sourceBody.split(/(<tg-emoji[^>]*>[^<]*<\/tg-emoji>)/g).map(part => {
        if (part.startsWith("<tg-emoji ")) return part;
        let output = part;
        const known = Object.values(PREMIUM_EMOJI).filter(item => available.has(item.id))
          .sort((a, b) => b.fallback.length - a.fallback.length);
        for (const item of known) {
          output = output.split(item.fallback).join('<tg-emoji emoji-id="' + item.id + '">' + item.fallback + '</tg-emoji>');
        }
        return output;
      }).join("")
    : sourceBody;
  const prepared = richBody.replace(emojiPattern, (_match, id, fallback) =>
    available.has(String(id)) ? '<tg-emoji emoji-id="' + id + '">' + fallback + '</tg-emoji>' : "");
  const payload: Record<string, unknown> = {
    ...(connectionId ? { business_connection_id: connectionId } : {}),
    chat_id: chatId,
    text: prepared,
    ...(effectiveParseMode ? { parse_mode: effectiveParseMode } : {}),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };
  try {
    const sent = await telegram("sendMessage", payload);
    if (archiveInbox && !connectionId && admin && /^\d+$/.test(String(chatId)) && sent?.message_id) {
      try {
        const { data: supportChat } = await admin.from("flamexbot_bot_inbox_chats")
          .select("id").eq("telegram_chat_id", String(chatId)).maybeSingle();
        if (supportChat?.id) {
          const readable = String(body).replace(/<tg-emoji[^>]*>(.*?)<\/tg-emoji>/g, "$1")
            .replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
          const createdAt = new Date((sent.date ?? Math.floor(Date.now() / 1000)) * 1000).toISOString();
          const [archiveResult, chatUpdateResult] = await Promise.all([
            admin.from("flamexbot_bot_inbox_messages").upsert({
              inbox_chat_id: supportChat.id, telegram_message_id: sent.message_id,
              direction: "outgoing", content: readable, message_type: "text", created_at: createdAt,
            }, { onConflict: "inbox_chat_id,telegram_message_id" }),
            admin.from("flamexbot_bot_inbox_chats").update({
              last_message_preview: readable.slice(0, 240), last_message_at: createdAt, updated_at: new Date().toISOString(),
            }).eq("id", supportChat.id),
          ]);
          if (archiveResult.error) throw archiveResult.error;
          if (chatUpdateResult.error) throw chatUpdateResult.error;
        }
      } catch (logError) {
        console.warn("Bot inbox outgoing message archive skipped:", (logError as any)?.message ?? logError);
      }
    }
    return sent;
  } catch (error) {
    const reason = String((error as any)?.message ?? error).toLowerCase();
    if (/<tg-emoji/.test(prepared) && /custom emoji|can't parse entities|unsupported start tag/.test(reason)) {
      const fallbackPattern = new RegExp('<tg-emoji emoji-id="[0-9]+">([^<]*)</tg-emoji>', 'g');
      return await telegram("sendMessage", { ...payload, text: prepared.replace(fallbackPattern, "$1") });
    }
    throw error;
  }
}
async function sendBusinessReply(
  connectionId: string,
  chatId: number | string,
  body: string,
  parseMode?: string,
  replyMarkup?: Record<string, unknown>,
) {
  return sendRichTelegramMessage(chatId, body, parseMode, replyMarkup, connectionId);
}
function mergeFlamexAllowedUpdates(existing: unknown) {
  const required = ["message", "callback_query", "pre_checkout_query", "my_chat_member", "business_connection", "business_message", "edited_business_message", "deleted_business_messages"];
  // Preserve supported Telegram subscriptions, but remove retired Inline Mode and Guest Mode updates.
  const previous = Array.isArray(existing)
    ? existing.filter((value): value is string => typeof value === "string" && value !== "guest_message" && value !== "inline_query")
    : [];
  return [...new Set([...previous, ...required])];
}

async function ensureFlamexBotFeaturesEnabled(currentMe?: any) {
  // Disable Inline Mode and Guest Mode while preserving normal callback buttons.
  await telegram("setMySettings", { supports_inline_queries: false, supports_guest_queries: false });
  const verified = await telegram("getMe", {});
  if (verified?.supports_guest_queries === true || verified?.supports_inline_queries === true) {
    throw new Error("Telegram did not confirm that Inline Mode and Guest Mode are disabled");
  }
  return verified;
}

async function enableBusinessUpdates() {
  const [webhook, me] = await Promise.all([
    telegram("getWebhookInfo", {}),
    telegram("getMe", {}),
  ]);
  await ensureFlamexBotFeaturesEnabled(me);
  const allowedUpdates = mergeFlamexAllowedUpdates(webhook?.allowed_updates);
  const webhookSecret = await getTelegramWebhookSecret();
  await telegram("setWebhook", {
    url: WEBHOOK_URL,
    secret_token: webhookSecret,
    allowed_updates: allowedUpdates,
    drop_pending_updates: false,
  });
  await retireLegacyTelegramWebhookSecret();
  console.info("FLAMEXBOT_TELEGRAM_WEBHOOK_SECRET_ROTATED_FROM_VAULT");
  console.info("FLAMEXBOT_INLINE_MODE_DISABLED", JSON.stringify({
    supports_inline_queries: false,
    allowed_updates: allowedUpdates,
  }));
}
async function handleManagedGroupBotStatus(update: any) {
  const change = update?.my_chat_member;
  const chat = change?.chat;
  const actor = change?.from;
  const botMember = change?.new_chat_member;
  if (!admin || !chat?.id || !["group", "supergroup"].includes(String(chat.type)) || !actor?.id || !botMember?.status) return false;

  const chatId = String(chat.id);
  const actorId = String(actor.id);
  const botStatus = String(botMember.status);
  const botPermissions = {
    can_manage_chat: botMember.can_manage_chat === true,
    can_delete_messages: botMember.can_delete_messages === true,
    can_restrict_members: botMember.can_restrict_members === true,
    can_invite_users: botMember.can_invite_users === true,
    can_pin_messages: botMember.can_pin_messages === true,
    can_manage_topics: botMember.can_manage_topics === true,
  };
  const { data: existing, error: existingError } = await admin.from("flamexbot_managed_groups")
    .select("id,owner_profile_id").eq("telegram_chat_id", chatId).maybeSingle();
  if (existingError) throw existingError;

  if (botStatus !== "administrator") {
    if (existing?.id) {
      const { error } = await admin.from("flamexbot_managed_groups")
        .update({ bot_status: botStatus === "left" || botStatus === "kicked" ? botStatus : "member",
          bot_permissions: botPermissions, updated_at: new Date().toISOString() })
        .eq("id", existing.id);
      if (error) throw error;
      await admin.from("flamexbot_group_events").insert({
        group_id: existing.id, event_type: "bot_permissions_lost",
        actor_telegram_id: actorId, details: { bot_status: botStatus, permissions: botPermissions },
      });
    }
    return true;
  }

  const actorMembership = await telegram("getChatMember", { chat_id: Number(chatId), user_id: Number(actorId) });
  if (!["creator", "administrator"].includes(String(actorMembership?.status || ""))) {
    console.warn("FLAMEXBOT_GROUP_LINK_REJECTED", JSON.stringify({ chat_id: chatId, actor_id: actorId, reason: "actor_not_admin" }));
    return true;
  }
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("id").eq("telegram_id", actorId).maybeSingle();
  if (profileError) throw profileError;
  if (!profile?.id) {
    await telegram("sendMessage", {
      chat_id: Number(chatId),
      text: "Чтобы подключить эту группу к FLAMEXBOT, администратору нужно сначала зарегистрироваться в боте и открыть Mini App. После регистрации повторно добавьте бота администратором.",
    }).catch(() => null);
    return true;
  }
  if (existing?.id && existing.owner_profile_id !== profile.id) {
    console.warn("FLAMEXBOT_GROUP_RELINK_BLOCKED", JSON.stringify({ chat_id: chatId, actor_id: actorId }));
    await telegram("sendMessage", {
      chat_id: Number(chatId),
      text: "Эта группа уже связана с другим аккаунтом FLAMEXBOT. Повторное подключение может выполнить только владелец существующей связи.",
    }).catch(() => null);
    return true;
  }

  const now = new Date().toISOString();
  const { data: group, error: groupError } = await admin.from("flamexbot_managed_groups").upsert({
    telegram_chat_id: chatId, chat_type: String(chat.type), title: String(chat.title || "Telegram-группа"),
    username: chat.username || null, owner_profile_id: profile.id, connected_by_telegram_id: actorId,
    bot_status: "administrator", bot_permissions: botPermissions,
    member_count: Number.isSafeInteger(chat.members_count) ? chat.members_count : null,
    last_event_at: now, updated_at: now, last_error: null,
  }, { onConflict: "telegram_chat_id" }).select("id").single();
  if (groupError) throw groupError;
  const { error: settingsError } = await admin.from("flamexbot_group_settings")
    .upsert({ group_id: group.id }, { onConflict: "group_id", ignoreDuplicates: true });
  if (settingsError) throw settingsError;
  const { error: eventError } = await admin.from("flamexbot_group_events").insert({
    group_id: group.id, event_type: existing?.id ? "bot_reconnected" : "group_connected",
    actor_telegram_id: actorId, details: { title: String(chat.title || ""), permissions: botPermissions },
  });
  if (eventError) throw eventError;
  await telegram("sendMessage", {
    chat_id: Number(chatId),
    text: "FLAMEXBOT подключён. Управление группой доступно владельцу подключения в Mini App → «Группы».",
  }).catch((sendError: any) => console.warn("FLAMEXBOT_GROUP_WELCOME_FAILED", sendError?.message || sendError));
  return true;
}

async function handleManagedGroupMessage(message: any) {
  if (!admin || !message?.chat?.id || !["group", "supergroup"].includes(String(message.chat.type))) return false;
  const chatId = String(message.chat.id);
  const { data: group, error: groupError } = await admin.from("flamexbot_managed_groups")
    .select("id,telegram_chat_id,bot_permissions,moderation_enabled").eq("telegram_chat_id", chatId).maybeSingle();
  if (groupError) throw groupError;
  if (!group) return false;
  const { data: settings, error: settingsError } = await admin.from("flamexbot_group_settings")
    .select("moderation,welcome,goodbye,rules_text,raid_protection").eq("group_id", group.id).maybeSingle();
  if (settingsError) throw settingsError;
  if (message.from?.id && !message.from.is_bot) {
    const { error: memberError } = await admin.rpc("record_flamexbot_group_member", {
      p_group_id: group.id, p_telegram_user_id: String(message.from.id),
      p_username: message.from.username || null, p_first_name: message.from.first_name || null,
      p_last_name: message.from.last_name || null,
    });
    if (memberError) console.warn("GROUP_MEMBER_DIRECTORY_UPDATE_FAILED", memberError.message);
  }

  const safeHtml = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const joinedMembers = Array.isArray(message.new_chat_members) ? message.new_chat_members.filter((member: any) => member?.id && !member.is_bot) : [];
  if (joinedMembers.length && settings?.raid_protection?.enabled === true) {
    const threshold = Math.max(2, Number(settings.raid_protection.join_threshold) || 8);
    const windowSeconds = Math.min(120, Math.max(5, Number(settings.raid_protection.window_seconds) || 20));
    const joinedAt = new Date().toISOString();
    const { error: raidMembersError } = await admin.from("flamexbot_group_raid_members").upsert(
      joinedMembers.map((member: any) => ({ group_id: group.id, telegram_user_id: String(member.id), joined_at: joinedAt })),
      { onConflict: "group_id,telegram_user_id" },
    );
    if (raidMembersError) throw raidMembersError;
    const { data: joinCount, error: raidError } = await admin.rpc("record_flamexbot_group_join_batch", {
      p_group_id: group.id, p_message_id: Number(message.message_id), p_join_count: joinedMembers.length, p_window_seconds: windowSeconds,
    });
    if (raidError) throw raidError;
    if (Number(joinCount || 0) >= threshold) {
      if (group.bot_permissions?.can_restrict_members === true) {
        const now = new Date();
        const until = Math.floor(now.getTime() / 1000) + 600;
        const untilIso = new Date(until * 1000).toISOString();
        const windowStart = new Date(now.getTime() - windowSeconds * 1000).toISOString();
        const permissions = { can_send_messages: false, can_send_audios: false, can_send_documents: false, can_send_photos: false,
          can_send_videos: false, can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false,
          can_send_other_messages: false, can_add_web_page_previews: false };
        const { data: raidMembers, error: raidMembersQueryError } = await admin.from("flamexbot_group_raid_members")
          .select("telegram_user_id").eq("group_id", group.id).gte("joined_at", windowStart)
          .or("restricted_until.is.null,restricted_until.lt." + now.toISOString()).limit(100);
        if (raidMembersQueryError) throw raidMembersQueryError;
        let restrictedCount = 0;
        for (const member of raidMembers || []) {
          try {
            await telegram("restrictChatMember", { chat_id: Number(chatId), user_id: Number(member.telegram_user_id), permissions, until_date: until, use_independent_chat_permissions: true });
            const { error: markError } = await admin.from("flamexbot_group_raid_members")
              .update({ restricted_until: untilIso }).eq("group_id", group.id).eq("telegram_user_id", member.telegram_user_id);
            if (markError) throw markError;
            await admin.from("flamexbot_group_restrictions").insert({
              group_id: group.id, telegram_user_id: String(member.telegram_user_id), restriction_type: "mute",
              reason: "Автоматическая защита от рейда", actor_telegram_id: "FLAMEXBOT",
              ends_at: untilIso, telegram_applied: true,
            });
            restrictedCount++;
          } catch (error) {
            console.warn("GROUP_RAID_RESTRICTION_FAILED", JSON.stringify({ chat_id: chatId, user_id: String(member.telegram_user_id), error: (error as any)?.message || error }));
          }
        }
        await admin.from("flamexbot_group_events").update({ event_type: "raid_protection_triggered", details: { join_count: Number(joinCount), restricted_count: restrictedCount, threshold, window_seconds: windowSeconds } })
          .eq("group_id", group.id).eq("telegram_message_id", Number(message.message_id));
        await telegram("sendMessage", { chat_id: Number(chatId), text: "⚠️ Обнаружен резкий приток новых участников. Временное ограничение отправки сообщений включено для новых участников за последние " + windowSeconds + " секунд на 10 минут." }).catch(() => null);
      } else {
        await telegram("sendMessage", { chat_id: Number(chatId), text: "⚠️ Обнаружен резкий приток новых участников, но у FLAMEXBOT нет права ограничивать участников." }).catch(() => null);
      }
    }
  }
  if (Array.isArray(message.new_chat_members) && settings?.welcome?.enabled === true) {
    for (const member of message.new_chat_members) {
      if (member.is_bot) continue;
      const name = safeHtml([member.first_name, member.last_name].filter(Boolean).join(" ") || member.username || "участник");
      const text = String(settings.welcome.text || "Добро пожаловать, {name}!").replace(/\{name\}/g, name).slice(0, 1000);
      await telegram("sendMessage", { chat_id: Number(chatId), text, parse_mode: "HTML" }).catch((error: any) => console.warn("GROUP_WELCOME_FAILED", error?.message || error));
    }
  }
  if (message.left_chat_member && settings?.goodbye?.enabled === true && !message.left_chat_member.is_bot) {
    const member = message.left_chat_member;
    const name = safeHtml([member.first_name, member.last_name].filter(Boolean).join(" ") || member.username || "участник");
    const text = String(settings.goodbye.text || "Участник {name} покинул группу.").replace(/\{name\}/g, name).slice(0, 1000);
    await telegram("sendMessage", { chat_id: Number(chatId), text, parse_mode: "HTML" }).catch((error: any) => console.warn("GROUP_GOODBYE_FAILED", error?.message || error));
  }
  if (typeof message.text === "string" && /^\/rules(?:@\w+)?(?:\s|$)/i.test(message.text.trim())) {
    const rules = String(settings?.rules_text || "").trim();
    if (rules) await telegram("sendMessage", { chat_id: Number(chatId), text: rules.slice(0, 4000), reply_to_message_id: message.message_id }).catch(() => null);
    return true;
  }
  const sender = message.from;
  const incomingText = String(message.text || message.caption || "").trim();
  if (sender?.id && !sender.is_bot && incomingText) {
    const { data: rules, error: rulesError } = await admin.from("flamexbot_group_automation_rules")
      .select("id,name,trigger_type,keywords,reply_text,schedule_enabled,active_start,active_end,cooldown_seconds,delete_after_seconds,enabled")
      .eq("group_id", group.id).eq("enabled", true).order("priority", { ascending: true }).limit(50);
    if (rulesError) throw rulesError;
    const now = new Date();
    const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    for (const rule of rules || []) {
      const normalized = incomingText.toLocaleLowerCase();
      const matches = rule.trigger_type === "any" ||
        (Array.isArray(rule.keywords) && rule.keywords.some((keyword: unknown) => {
          const value = String(keyword || "").trim().toLocaleLowerCase();
          return value.length >= 2 && normalized.includes(value);
        }));
      if (!matches) continue;
      if (rule.schedule_enabled === true) {
        const toMinutes = (value: unknown) => {
          const match = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(String(value || ""));
          return match ? Number(match[1]) * 60 + Number(match[2]) : -1;
        };
        const start = toMinutes(rule.active_start), end = toMinutes(rule.active_end);
        if (start < 0 || end < 0 || (start !== end && (start < end ? utcMinutes < start || utcMinutes > end : utcMinutes < start && utcMinutes > end))) continue;
      }
      const cooldownSeconds = Math.max(0, Math.min(86400, Number(rule.cooldown_seconds) || 0));
      if (cooldownSeconds > 0) {
        const since = new Date(now.getTime() - cooldownSeconds * 1000).toISOString();
        const { data: recent, error: recentError } = await admin.from("flamexbot_group_automation_events")
          .select("id").eq("rule_id", rule.id).eq("telegram_chat_id", chatId).gte("created_at", since).limit(1);
        if (recentError) throw recentError;
        if (recent?.length) continue;
      }
      const { error: claimError } = await admin.from("flamexbot_group_automation_events").insert({
        group_id: group.id, rule_id: rule.id, telegram_chat_id: chatId,
        telegram_message_id: Number(message.message_id), telegram_user_id: String(sender.id), status: "processing",
      });
      if (claimError?.code === "23505") continue;
      if (claimError) throw claimError;
      const name = safeHtml([sender.first_name, sender.last_name].filter(Boolean).join(" ") || sender.username || "участник");
      const responseText = String(rule.reply_text || "").replace(/\\{name\\}/g, name)
        .replace(/\\{username\\}/g, sender.username ? "@" + safeHtml(sender.username) : name).slice(0, 4000);
      try {
        const sentMessage = await telegram("sendMessage", { chat_id: Number(chatId), text: responseText, reply_to_message_id: message.message_id });
        const deleteAfterSeconds = Math.max(0, Math.min(169200, Number(rule.delete_after_seconds) || 0));
        if (deleteAfterSeconds > 0 && Number.isSafeInteger(Number(sentMessage?.message_id))) {
          const createdAt = new Date();
          const { error: cleanupError } = await admin.from("flamexbot_group_message_cleanup").insert({
            group_id: group.id, telegram_chat_id: chatId, telegram_message_id: Number(sentMessage.message_id),
            delete_at: new Date(createdAt.getTime() + deleteAfterSeconds * 1000).toISOString(),
            next_attempt_at: new Date(createdAt.getTime() + deleteAfterSeconds * 1000).toISOString(),
          });
          if (cleanupError) console.error("GROUP_AUTOMATION_CLEANUP_QUEUE_FAILED", cleanupError.message);
        }
        await admin.from("flamexbot_group_automation_events").update({ status: "sent" })
          .eq("rule_id", rule.id).eq("telegram_chat_id", chatId).eq("telegram_message_id", Number(message.message_id));
      } catch (error) {
        await admin.from("flamexbot_group_automation_events").update({ status: "failed", error_message: String((error as any)?.message || error).slice(0, 300) })
          .eq("rule_id", rule.id).eq("telegram_chat_id", chatId).eq("telegram_message_id", Number(message.message_id));
        console.warn("GROUP_AUTOMATION_SEND_FAILED", (error as any)?.message || error);
      }
    }
  }
  if (!sender?.id || sender.is_bot || settings?.moderation?.enabled !== true || group.bot_permissions?.can_delete_messages !== true) return false;
  const moderation = settings.moderation || {};
  const { data: userExceptions, error: exceptionError } = await admin.from("flamexbot_group_moderation_exceptions")
    .select("exception_type").eq("group_id", group.id).eq("telegram_user_id", String(sender.id));
  if (exceptionError) throw exceptionError;
  const exceptionTypes = new Set((userExceptions || []).map((item: any) => String(item.exception_type)));
  if (exceptionTypes.has("all_moderation")) return false;
  if (moderation.admin_exempt !== false) {
    try {
      const member = await telegram("getChatMember", { chat_id: Number(chatId), user_id: Number(sender.id) });
      if (["creator", "administrator"].includes(String(member?.status || ""))) return false;
    } catch (error) {
      console.warn("GROUP_MEMBER_ROLE_CHECK_FAILED", (error as any)?.message || error);
      return false;
    }
  }

  const text = String(message.text || message.caption || "");
  const invitePattern = /(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:joinchat\/|\+)[A-Za-z0-9_-]+/i;
  const linkPattern = /(?:https?:\/\/|www\.)\S+/i;
  let reason = "";
  if (moderation.invites === true && !exceptionTypes.has("link_filter") && invitePattern.test(text)) reason = "Telegram-приглашения запрещены";
  else if (moderation.links === true && !exceptionTypes.has("link_filter") && linkPattern.test(text)) reason = "Ссылки запрещены";
  else if (moderation.forwards === true && !exceptionTypes.has("forward_filter") && (message.forward_origin || message.forward_from || message.forward_from_chat)) reason = "Пересылки запрещены";
  else if (!exceptionTypes.has("word_filter") && Array.isArray(moderation.bad_words) && moderation.bad_words.some((word: unknown) => {
    const normalized = String(word || "").trim().toLocaleLowerCase();
    return normalized.length >= 2 && text.toLocaleLowerCase().includes(normalized);
  })) reason = "Запрещённое слово";

  if (!reason && moderation.anti_flood === true && !exceptionTypes.has("anti_flood") && text.trim()) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text.trim().toLocaleLowerCase())));
    const hash = Array.from(digest, value => value.toString(16).padStart(2, "0")).join("");
    const { data: flood, error: floodError } = await admin.rpc("record_flamexbot_group_message", {
      p_group_id: group.id, p_telegram_user_id: String(sender.id), p_message_hash: hash, p_window_seconds: 10,
    });
    if (floodError) throw floodError;
    const counter = Array.isArray(flood) ? flood[0] : flood;
    if (Number(counter?.message_count || 0) > 6) reason = "Слишком частые сообщения";
    else if (Number(counter?.repeated_count || 0) >= 2) reason = "Повторяющиеся сообщения";
  }
  if (!reason) return false;

  const { data: moderationClaim, error: moderationClaimError } = await admin.from("flamexbot_group_events").insert({
    group_id: group.id, event_type: "moderation_processing", telegram_message_id: Number(message.message_id),
    actor_telegram_id: "FLAMEXBOT", target_telegram_id: String(sender.id), details: { reason },
  }).select("id").single();
  if (moderationClaimError?.code === "23505") return true;
  if (moderationClaimError) throw moderationClaimError;

  await telegram("deleteMessage", { chat_id: Number(chatId), message_id: message.message_id }).catch((error: any) => {
    console.warn("GROUP_MODERATION_DELETE_FAILED", JSON.stringify({ chat_id: chatId, message_id: message.message_id, error: error?.message || error }));
  });
  const now = new Date();
  const expiresAt = new Date(now.getTime() + Math.max(1, Number(moderation.warning_expiry_hours) || 168) * 3600000).toISOString();
  const { error: warningError } = await admin.from("flamexbot_group_warnings").insert({
    group_id: group.id, telegram_user_id: String(sender.id), reason, actor_telegram_id: "FLAMEXBOT", expires_at: expiresAt,
  });
  if (warningError) throw warningError;
  const { count, error: countError } = await admin.from("flamexbot_group_warnings")
    .select("id", { count: "exact", head: true }).eq("group_id", group.id).eq("telegram_user_id", String(sender.id)).gt("expires_at", now.toISOString());
  if (countError) throw countError;
  const violations = Number(count || 0);
  const muteAt = Math.max(1, Number(moderation.warnings_before_mute) || 3);
  const banAt = Math.max(muteAt + 1, Number(moderation.warnings_before_ban) || 4);
  let punishment = "";
  if (violations >= banAt && group.bot_permissions?.can_restrict_members === true) {
    const until = Math.floor(Date.now() / 1000) + 86400;
    await telegram("banChatMember", { chat_id: Number(chatId), user_id: Number(sender.id), until_date: until, revoke_messages: false });
    punishment = "Бан на 24 часа";
    await admin.from("flamexbot_group_restrictions").insert({
      group_id: group.id, telegram_user_id: String(sender.id), restriction_type: "ban", reason,
      actor_telegram_id: "FLAMEXBOT", ends_at: new Date(until * 1000).toISOString(), telegram_applied: true,
    });
  } else if (violations >= muteAt && group.bot_permissions?.can_restrict_members === true) {
    const until = Math.floor(Date.now() / 1000) + 3600;
    const permissions = { can_send_messages: false, can_send_audios: false, can_send_documents: false, can_send_photos: false,
      can_send_videos: false, can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false,
      can_send_other_messages: false, can_add_web_page_previews: false };
    await telegram("restrictChatMember", { chat_id: Number(chatId), user_id: Number(sender.id), permissions, until_date: until, use_independent_chat_permissions: true });
    punishment = "Мут на 1 час";
    await admin.from("flamexbot_group_restrictions").insert({
      group_id: group.id, telegram_user_id: String(sender.id), restriction_type: "mute", reason,
      actor_telegram_id: "FLAMEXBOT", ends_at: new Date(until * 1000).toISOString(), telegram_applied: true,
    });
  }
  await admin.from("flamexbot_group_events").update({
    event_type: punishment ? "member_punished" : "message_removed",
    target_telegram_id: String(sender.id), details: { reason, violations, punishment },
  }).eq("id", moderationClaim.id);
  const warningText = punishment
    ? "⛔ Нарушение: " + reason + ". " + punishment + "."
    : "⚠️ " + safeHtml(sender.first_name || "Участник") + ", " + reason + ". Предупреждение " + violations + "/" + banAt + ".";
  await telegram("sendMessage", { chat_id: Number(chatId), text: warningText, parse_mode: "HTML" }).catch(() => null);
  return true;
}

const SUPPORT_CATEGORIES: Record<string, string> = {
  account: "Аккаунт и профиль",
  business: "Telegram Business",
  groups: "Управление группами",
  payments: "Оплата и подписка",
  bug: "Ошибка или неисправность",
  other: "Другое",
};
async function getSupportCategories() {
  if (!admin) return Object.entries(SUPPORT_CATEGORIES).map(([slug,title])=>({slug,title}));
  const {data,error}=await admin.from("flamexbot_support_categories").select("slug,title")
    .eq("is_active",true).order("sort_order",{ascending:true}).order("title",{ascending:true}).limit(20);
  if(error) {
    console.warn("SUPPORT_CATEGORIES_LOAD_FAILED",error.message);
    return Object.entries(SUPPORT_CATEGORIES).map(([slug,title])=>({slug,title}));
  }
  return data?.length ? data : Object.entries(SUPPORT_CATEGORIES).map(([slug,title])=>({slug,title}));
}
function supportDraftSummary(session: any, categories: Array<{slug:string;title:string}>) {
  const category = categories.find(item=>item.slug===String(session?.category||""))?.title || "Другое";
  const safe = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return "<b>Проверь обращение</b>\n\n<b>Категория:</b> " + safe(category) +
    "\n<b>Тема:</b> " + safe(session?.subject) + "\n\n<b>Описание:</b>\n" + safe(session?.description) +
    "\n\n<b>Вложения:</b> " + (Array.isArray(session?.attachments) && session.attachments.length ? "1 файл" : "нет");
}
async function sendSupportDraft(chatId: number, session: any) {
  const categories=await getSupportCategories();
  await sendRichTelegramMessage(chatId, supportDraftSummary(session,categories), "HTML", {
    inline_keyboard: [
      [{ text: "Отправить обращение", callback_data: "fx:support:confirm" }],
      [{ text: "Отменить", callback_data: "fx:support:cancel" }],
    ],
  });
}
async function notifySupportStaff(text: string) {
  if (!admin) return;
  await ensureFounderIdentity();
  const ids = new Set<string>();
  if (FOUNDER_TELEGRAM_ID) ids.add(FOUNDER_TELEGRAM_ID);
  const { data: staffRows, error } = await admin.from("flamexbot_support_staff")
    .select("profiles(telegram_id)").eq("is_active", true);
  if (error) console.warn("Support staff notification lookup failed:", error.message);
  for (const row of staffRows || []) {
    const id = String((row as any)?.profiles?.telegram_id || "");
    if (/^\d{5,20}$/.test(id)) ids.add(id);
  }
  await Promise.allSettled([...ids].map(id => sendRichTelegramMessage(Number(id), text)));
}
async function handleSupportIntakeMessage(message: any) {
  if (!admin || message?.chat?.type !== "private" || !message?.from?.id || message.from.is_bot) return false;
  const telegramUserId = String(message.from.id);
  const { data: session, error } = await admin.from("flamexbot_support_intake_sessions")
    .select("*").eq("telegram_user_id", telegramUserId).maybeSingle();
  if (error) throw error;
  if (!session) return false;
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    await admin.from("flamexbot_support_intake_sessions").delete().eq("telegram_user_id", telegramUserId);
    await sendRichTelegramMessage(message.chat.id, "Черновик обращения истёк. Нажми «Техническая поддержка», чтобы начать заново.");
    return true;
  }
  const text = String(message.text || message.caption || "").trim();
  const now = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  if (session.step === "subject") {
    if (text.length < 3 || text.length > 160) {
      await sendRichTelegramMessage(message.chat.id, "Тема должна содержать от 3 до 160 символов. Отправь тему одним сообщением.");
      return true;
    }
    const { error: saveError } = await admin.from("flamexbot_support_intake_sessions")
      .update({ subject: text, step: "description", updated_at: new Date().toISOString(), expires_at: now })
      .eq("telegram_user_id", telegramUserId);
    if (saveError) throw saveError;
    await sendRichTelegramMessage(message.chat.id, "Теперь подробно опиши проблему. Укажи, что произошло и что ты ожидал получить.");
    return true;
  }
  if (session.step === "description") {
    if (text.length < 5 || text.length > 10000) {
      await sendRichTelegramMessage(message.chat.id, "Описание должно содержать от 5 до 10 000 символов. Попробуй ещё раз.");
      return true;
    }
    const { data: updated, error: saveError } = await admin.from("flamexbot_support_intake_sessions")
      .update({ description: text, step: "attachment", updated_at: new Date().toISOString(), expires_at: now })
      .eq("telegram_user_id", telegramUserId).select("*").single();
    if (saveError) throw saveError;
    await sendRichTelegramMessage(message.chat.id, "Можешь приложить скриншот или документ одним сообщением. Если вложение не нужно, нажми «Пропустить».", "HTML", {
      inline_keyboard: [[{ text: "Пропустить вложение", callback_data: "fx:support:skip_attachment" }], [{ text: "Отменить", callback_data: "fx:support:cancel" }]],
    });
    return true;
  }
  if (session.step === "attachment") {
    let attachment: any = null;
    if (Array.isArray(message.photo) && message.photo.length) {
      const largest = message.photo[message.photo.length - 1];
      attachment = { type: "photo", file_id: largest.file_id, file_unique_id: largest.file_unique_id, file_size: largest.file_size || null };
    } else if (message.document?.file_id) {
      const doc = message.document;
      if (Number(doc.file_size || 0) > 10 * 1024 * 1024) {
        await sendRichTelegramMessage(message.chat.id, "Файл слишком большой. Максимальный размер вложения — 10 МБ.");
        return true;
      }
      attachment = { type: "document", file_id: doc.file_id, file_unique_id: doc.file_unique_id, file_name: doc.file_name || "document", mime_type: doc.mime_type || null, file_size: doc.file_size || null };
    } else if (/^(?:\/skip|пропустить|без вложения)$/i.test(text)) {
      attachment = null;
    } else {
      await sendRichTelegramMessage(message.chat.id, "Отправь фотографию или документ либо нажми «Пропустить вложение».");
      return true;
    }
    const { data: updated, error: saveError } = await admin.from("flamexbot_support_intake_sessions")
      .update({ attachments: attachment ? [attachment] : [], step: "confirm", updated_at: new Date().toISOString(), expires_at: now })
      .eq("telegram_user_id", telegramUserId).select("*").single();
    if (saveError) throw saveError;
    await sendSupportDraft(message.chat.id, updated);
    return true;
  }
  if (session.step === "confirm") {
    await sendSupportDraft(message.chat.id, session);
    return true;
  }
  if (session.step === "reply_ticket" && session.reply_ticket_id) {
    if (!text || text.length > 10000) {
      await sendRichTelegramMessage(message.chat.id, "Ответ должен содержать от 1 до 10 000 символов.");
      return true;
    }
    const { data: ticket, error: ticketError } = await admin.from("flamexbot_support_tickets")
      .select("id,ticket_number,profile_id,telegram_user_id,status").eq("id", session.reply_ticket_id)
      .eq("telegram_user_id", telegramUserId).maybeSingle();
    if (ticketError) throw ticketError;
    if (!ticket || ticket.status === "closed") {
      await admin.from("flamexbot_support_intake_sessions").delete().eq("telegram_user_id", telegramUserId);
      await sendRichTelegramMessage(message.chat.id, "Обращение не найдено или уже закрыто. Создай новое обращение через меню поддержки.");
      return true;
    }
    const { error: messageError } = await admin.from("flamexbot_support_messages").insert({
      ticket_id: ticket.id, author_profile_id: ticket.profile_id, author_telegram_id: telegramUserId,
      author_role: "user", message_text: text, attachments: [], telegram_message_id: Number(message.message_id),
    });
    if (messageError && messageError.code !== "23505") throw messageError;
    await admin.from("flamexbot_support_tickets").update({ status: "open", updated_at: new Date().toISOString() }).eq("id", ticket.id);
    await admin.from("flamexbot_support_intake_sessions").delete().eq("telegram_user_id", telegramUserId);
    await sendRichTelegramMessage(message.chat.id, "Ответ добавлен в обращение #" + ticket.ticket_number + ". Сотрудник поддержки получит уведомление.");
    await notifySupportStaff("Новое сообщение в обращении #" + ticket.ticket_number + ".");
    return true;
  }
  return false;
}
async function handleSupportCallback(callback: any) {
  if (!admin || !callback?.from?.id || callback.message?.chat?.type !== "private") return false;
  const telegramUserId = String(callback.from.id);
  const chatId = Number(callback.message.chat.id);
  const data = String(callback.data || "");
  await telegram("answerCallbackQuery", { callback_query_id: callback.id });
  if (data === "fx:support:start") {
    const { data: profile, error } = await admin.from("profiles").select("id,telegram_id,is_banned")
      .eq("telegram_id", telegramUserId).maybeSingle();
    if (error) throw error;
    if (!profile || profile.is_banned) {
      await sendRichTelegramMessage(chatId, "Сначала зарегистрируйся в FLAMEXBOT и привяжи Telegram к аккаунту.");
      return true;
    }
    const { error: sessionError } = await admin.from("flamexbot_support_intake_sessions").upsert({
      telegram_user_id: telegramUserId, profile_id: profile.id, step: "category", category: null,
      subject: null, description: null, attachments: [], reply_ticket_id: null,
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(), updated_at: new Date().toISOString(),
    }, { onConflict: "telegram_user_id" });
    if (sessionError) throw sessionError;
    const categories=await getSupportCategories();
    await sendRichTelegramMessage(chatId, "<b>Техническая поддержка</b>\\nВыбери категорию обращения:", "HTML", {
      inline_keyboard: [
        ...categories.map(category=>[{text:category.title,callback_data:"fx:support:category:"+category.slug}]),
        [{ text: "Отменить", callback_data: "fx:support:cancel" }],
      ],
    });
    return true;
  }
  if (data.startsWith("fx:support:category:")) {
    const category = data.slice("fx:support:category:".length);
    const categories=await getSupportCategories();
    if (!categories.some(item=>item.slug===category)) return true;
    const { data: session, error } = await admin.from("flamexbot_support_intake_sessions").select("step")
      .eq("telegram_user_id", telegramUserId).maybeSingle();
    if (error) throw error;
    if (session?.step !== "category") {
      await sendRichTelegramMessage(chatId, "Сессия обращения истекла. Нажми «Техническая поддержка» ещё раз.");
      return true;
    }
    const { error: updateError } = await admin.from("flamexbot_support_intake_sessions")
      .update({ category, step: "subject", updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3600000).toISOString() })
      .eq("telegram_user_id", telegramUserId);
    if (updateError) throw updateError;
    await sendRichTelegramMessage(chatId, "Укажи краткую тему обращения (от 3 до 160 символов).");
    return true;
  }
  if (data === "fx:support:skip_attachment") {
    const { data: session, error } = await admin.from("flamexbot_support_intake_sessions").select("*")
      .eq("telegram_user_id", telegramUserId).eq("step", "attachment").maybeSingle();
    if (error) throw error;
    if (!session) { await sendRichTelegramMessage(chatId, "Сессия обращения истекла. Начни заново через меню поддержки."); return true; }
    const { data: updated, error: updateError } = await admin.from("flamexbot_support_intake_sessions")
      .update({ attachments: [], step: "confirm", updated_at: new Date().toISOString() })
      .eq("telegram_user_id", telegramUserId).select("*").single();
    if (updateError) throw updateError;
    await sendSupportDraft(chatId, updated);
    return true;
  }
  if (data === "fx:support:cancel") {
    await admin.from("flamexbot_support_intake_sessions").delete().eq("telegram_user_id", telegramUserId);
    await sendRichTelegramMessage(chatId, "Создание обращения отменено.");
    return true;
  }
  if (data === "fx:support:confirm") {
    const { data: session, error } = await admin.from("flamexbot_support_intake_sessions").select("*")
      .eq("telegram_user_id", telegramUserId).eq("step", "confirm").maybeSingle();
    if (error) throw error;
    if (!session || new Date(session.expires_at).getTime() <= Date.now()) {
      await sendRichTelegramMessage(chatId, "Черновик обращения истёк. Начни заново через меню поддержки.");
      return true;
    }
    const user = callback.from;
    let ticket: any = null;
    let createdNow = false;
    const { data: insertedTicket, error: ticketError } = await admin.from("flamexbot_support_tickets").insert({
      profile_id: session.profile_id, telegram_user_id: telegramUserId, intake_submission_id: session.submission_id,
      telegram_username: user.username || null,
      display_name: [user.first_name, user.last_name].filter(Boolean).join(" ") || "Пользователь",
      category: SUPPORT_CATEGORIES[session.category] || "Другое",
      subject: session.subject, description: session.description, status: "open",
    }).select("id,ticket_number").single();
    if (ticketError?.code === "23505") {
      const { data: existingTicket, error: existingTicketError } = await admin.from("flamexbot_support_tickets")
        .select("id,ticket_number").eq("intake_submission_id", session.submission_id).single();
      if (existingTicketError) throw existingTicketError;
      ticket = existingTicket;
    } else if (ticketError) throw ticketError;
    else { ticket = insertedTicket; createdNow = true; }
    const { error: messageError } = await admin.from("flamexbot_support_messages").insert({
      ticket_id: ticket.id, intake_submission_id: session.submission_id,
      author_profile_id: session.profile_id, author_telegram_id: telegramUserId,
      author_role: "user", message_text: session.description, attachments: session.attachments || [],
    });
    if (messageError && messageError.code !== "23505") throw messageError;
    if (createdNow) await admin.from("flamexbot_support_audit").insert({ ticket_id: ticket.id, action: "ticket_created", details: { category: session.category } });
    await sendRichTelegramMessage(chatId, "Обращение #" + ticket.ticket_number + " принято. Ответ поддержки придёт сюда в Telegram.", "HTML", {
      inline_keyboard: [[{ text: "Ответить в обращении", callback_data: "fx:support:reply:" + ticket.id }]],
    });
    if (createdNow) await notifySupportStaff("Новое обращение #" + ticket.ticket_number + "\n" + String(session.subject || "").slice(0, 150));
    await admin.from("flamexbot_support_intake_sessions").delete().eq("telegram_user_id", telegramUserId);
    return true;
  }
  if (data.startsWith("fx:support:reply:")) {
    const ticketId = data.slice("fx:support:reply:".length);
    const { data: ticket, error } = await admin.from("flamexbot_support_tickets").select("id,status,profile_id")
      .eq("id", ticketId).eq("telegram_user_id", telegramUserId).maybeSingle();
    if (error) throw error;
    if (!ticket || ticket.status === "closed") {
      await sendRichTelegramMessage(chatId, "Обращение не найдено или закрыто.");
      return true;
    }
    await admin.from("flamexbot_support_intake_sessions").upsert({
      telegram_user_id: telegramUserId, profile_id: ticket.profile_id,
      step: "reply_ticket", reply_ticket_id: ticket.id, expires_at: new Date(Date.now() + 3600000).toISOString(), updated_at: new Date().toISOString(),
    }, { onConflict: "telegram_user_id" });
    await sendRichTelegramMessage(chatId, "Напиши ответ для обращения. Сообщение будет добавлено в историю тикета.");
    return true;
  }
  return false;
}

async function processPersonalAutoReplies(message: any, connection: any) {
  if (!admin || !connection?.profile_id || connection?.is_enabled !== true || connection?.rights?.can_reply !== true) return;
  const senderId = String(message?.from?.id || "");
  const ownerId = String(connection.telegram_user_id || "");
  const chatId = String(message?.chat?.id || "");
  if (!senderId || !chatId || senderId === ownerId || message?.from?.is_bot || message?.sender_business_bot?.id) return;
  const incoming = String(message.text || message.caption || "").trim();
  const hasContent = Boolean(incoming || message.photo || message.document || message.video || message.voice || message.audio || message.sticker || message.animation);
  if (!hasContent) return;
  const { data: rules, error: rulesError } = await admin.from("flamexbot_personal_auto_reply_rules")
    .select("*").eq("profile_id", connection.profile_id).eq("enabled", true).order("priority", { ascending: true }).limit(30);
  if (rulesError) throw rulesError;
  if (!rules?.length) return;
  const { data: preferences } = await admin.from("flamexbot_user_preferences")
    .select("timezone_offset").eq("profile_id", connection.profile_id).maybeSingle();
  const offset = Number.isFinite(Number(preferences?.timezone_offset)) ? Number(preferences.timezone_offset) : 3;
  const localNow = new Date(Date.now() + offset * 3600000);
  const localTime = localNow.toISOString().slice(11, 16);
  const normalized = incoming.toLocaleLowerCase();
  for (const rule of rules) {
    const excluded = Array.isArray(rule.excluded_telegram_ids) && rule.excluded_telegram_ids.map(String).includes(senderId);
    if (excluded) continue;
    if (rule.trigger_type === "keyword") {
      if (!incoming) continue;
      const keywords = Array.isArray(rule.keywords) ? rule.keywords.map((word: any) => String(word).trim().toLocaleLowerCase()).filter(Boolean) : [];
      if (!keywords.some((word: string) => normalized.includes(word))) continue;
    } else if (rule.trigger_type === "phrase") {
      if (!incoming) continue;
      const phrases = Array.isArray(rule.keywords) ? rule.keywords.map((word: any) => String(word).trim().toLocaleLowerCase()).filter(Boolean) : [];
      if (!phrases.some((phrase: string) => normalized === phrase)) continue;
    } else if (rule.trigger_type === "user") {
      const allowedUsers = Array.isArray(rule.target_telegram_ids) ? rule.target_telegram_ids.map(String) : [];
      if (!allowedUsers.includes(senderId)) continue;
    } else if (rule.trigger_type === "absence") {
      if (rule.schedule_enabled !== true) continue;
    } else if (rule.trigger_type !== "any") {
      continue;
    }
    if (rule.schedule_enabled === true) {
      const start = String(rule.active_start || "").slice(0, 5);
      const end = String(rule.active_end || "").slice(0, 5);
      if (!start || !end) continue;
      const inSchedule = start <= end ? localTime >= start && localTime <= end : localTime >= start || localTime <= end;
      if (!inSchedule) continue;
    }
    const { count: totalSent, error: totalError } = await admin.from("flamexbot_personal_automation_events")
      .select("id", { count: "exact", head: true }).eq("profile_id", connection.profile_id)
      .eq("rule_id", rule.id).eq("telegram_chat_id", chatId).eq("status", "sent");
    if (totalError) throw totalError;
    if (Number(totalSent || 0) >= Math.max(1, Number(rule.max_replies_per_chat) || 1)) continue;
    const cooldown = Math.max(0, Number(rule.cooldown_seconds) || 0);
    if (cooldown > 0) {
      const since = new Date(Date.now() - cooldown * 1000).toISOString();
      const { count: recent, error: recentError } = await admin.from("flamexbot_personal_automation_events")
        .select("id", { count: "exact", head: true }).eq("profile_id", connection.profile_id)
        .eq("rule_id", rule.id).eq("telegram_chat_id", chatId).eq("status", "sent").gte("created_at", since);
      if (recentError) throw recentError;
      if (Number(recent || 0) > 0) continue;
    }
    const { data: claim, error: claimError } = await admin.from("flamexbot_personal_automation_events").insert({
      profile_id: connection.profile_id, rule_id: rule.id, telegram_chat_id: chatId,
      telegram_user_id: senderId, message_id: message.message_id, trigger_type: rule.trigger_type,
      status: "skipped", reason: "processing",
    }).select("id").single();
    if (claimError?.code === "23505") return;
    if (claimError) throw claimError;
    const delay = Math.min(30, Math.max(0, Number(rule.delay_seconds) || 0));
    if (delay) await new Promise(resolve => setTimeout(resolve, delay * 1000));
    try {
      await sendBusinessReply(message.business_connection_id, message.chat.id, String(rule.reply_text || "").slice(0, 2000));
      const { error: eventError } = await admin.from("flamexbot_personal_automation_events")
        .update({ status: "sent", reason: null }).eq("id", claim.id);
      if (eventError) throw eventError;
    } catch (error) {
      await admin.from("flamexbot_personal_automation_events").update({
        status: "failed", reason: String((error as any)?.message || error).slice(0, 300),
      }).eq("id", claim.id);
      console.warn("FLAMEXBOT_PERSONAL_AUTO_REPLY_FAILED", (error as any)?.message || error);
    }
    return;
  }
}

let telegramGlobalSetupPromise: Promise<void> | null = null;
const telegramChatMenuSetup = new Map<string, Promise<void>>();

async function ensureTelegramGlobalSetup() {
  if (!telegramGlobalSetupPromise) {
    telegramGlobalSetupPromise = (async () => {
      await Promise.all([
        enableBusinessUpdates(),
        telegram("setMyCommands", {
          scope: { type: "all_private_chats" },
          language_code: "ru",
          commands: [
            { command: "start", description: "Запустить FLAMEXBOT" },
            { command: "app", description: "Открыть Mini App" },
            { command: "ping", description: "Проверить связь с ботом" },
            { command: "status", description: "Статус Telegram Business" },
            { command: "help", description: "Справка и команды" },
            { command: "commands", description: "Список доступных команд" },
            { command: "premium", description: "Купить или продлить Premium" },
          ],
        }),
      ]);
    })().catch((error) => {
      telegramGlobalSetupPromise = null;
      throw error;
    });
  }
  return telegramGlobalSetupPromise;
}

async function ensureTelegramChatMenuButton(chatId: number | string) {
  const key = String(chatId);
  let pending = telegramChatMenuSetup.get(key);
  if (!pending) {
    pending = telegram("setChatMenuButton", {
      chat_id: chatId,
      menu_button: { type: "web_app", text: "Открыть FLAMEXBOT", web_app: { url: APP_URL } },
    }).then(() => undefined).catch((error) => {
      telegramChatMenuSetup.delete(key);
      throw error;
    });
    telegramChatMenuSetup.set(key, pending);
  }
  return pending;
}

async function saveBusinessConnection(connection: any) {
  if (!admin || !connection?.user?.id || !connection?.id) throw new Error("Business connection payload is incomplete or Supabase service is unavailable");
  businessConnectionCache.delete(String(connection.id));
  const telegramUserId = String(connection.user.id);
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("id").eq("telegram_id", telegramUserId).maybeSingle();
  if (profileError) throw profileError;
  const { data: previous, error: previousError } = await admin.from("flamexbot_business_connections")
    .select("connection_id,is_enabled,original_first_name,original_last_name,time_name_enabled,reconnected_welcome_pending")
    .eq("telegram_user_id", telegramUserId).maybeSingle();
  if (previousError) throw previousError;
  const enabled = Boolean(connection.is_enabled);
  const shouldNotify = !previous || previous.connection_id !== connection.id || previous.is_enabled !== enabled;
  const { error } = await admin.from("flamexbot_business_connections").upsert({
    telegram_user_id: telegramUserId, profile_id: profile?.id ?? null,
    connection_id: connection.id,
    user_chat_id: connection.user_chat_id != null ? String(connection.user_chat_id) : null,
    is_enabled: enabled, rights: connection.rights ?? {},
    original_first_name: previous?.connection_id === connection.id && previous?.original_first_name
      ? previous.original_first_name : (connection.user.first_name ?? null),
    original_last_name: previous?.connection_id === connection.id && previous?.original_last_name != null
      ? previous.original_last_name : (connection.user.last_name ?? null),
    time_name_enabled: previous?.connection_id === connection.id ? (previous?.time_name_enabled ?? false) : false,
    reconnected_welcome_pending: previous && previous.is_enabled === false && enabled
      ? true : (enabled ? Boolean(previous?.reconnected_welcome_pending) : false),
    connected_at: connection.date ? new Date(connection.date * 1000).toISOString() : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, { onConflict: "telegram_user_id" });
  if (error) throw error;
  if (profile?.id && shouldNotify) {
    const type = enabled ? "business_connected" : "business_disconnected";
    const title = enabled ? "Telegram Business подключён" : "Telegram Business отключён";
    const body = enabled
      ? "Бизнес-аккаунт Telegram подключён к FLAMEXBOT. Теперь входящие бизнес-переписки могут отображаться в приложении."
      : "Подключение Telegram Business отключено. Получение новых бизнес-сообщений приостановлено.";
    const { error: noticeError } = await admin.from("notifications").insert({
      user_id: profile.id, type, title, body,
      data: { connection_id: connection.id, telegram_user_id: telegramUserId, rights: connection.rights ?? {} },
    });
    if (noticeError) throw noticeError;
    try {
      await sendRichTelegramMessage(Number(telegramUserId),
        `${tgEmoji(enabled ? "success" : "warning")} <b>${title}</b>\n\n${body}`,
        "HTML",
        { inline_keyboard: [[{ text: "Открыть FLAMEXBOT", web_app: { url: APP_URL } }], [{ text: "🖼 Управление стикер-паком", callback_data: "fx:stickerpacks:list" }]] },
      );
    } catch (deliveryError) {
      // Telegram does not allow bot DMs before the user starts the bot; keep the in-app notice either way.
      console.warn("Business connection notice could not be sent to bot DM:", (deliveryError as any)?.message ?? deliveryError);
    }
  }
}
function messageContent(message: any) {
  return String(message?.text ?? message?.caption ?? "");
}
function messageMedia(message: any) {
  if (message?.photo?.length) return { type: "photo", fileId: message.photo[message.photo.length - 1].file_id };
  for (const key of ["video", "document", "audio", "voice", "video_note", "animation", "sticker"]) {
    if (message?.[key]?.file_id) return { type: key, fileId: message[key].file_id };
  }
  return { type: "text", fileId: null };
}
function isOwnerAuthoredBusinessMessage(message: any, connection: any) {
  return Boolean(
    message?.from?.id != null &&
    String(message.from.id) === String(connection?.telegram_user_id ?? "") &&
    !message?.sender_business_bot?.id
  );
}
const ANTIMUT_MAX_RESTORES = 1;
async function getActiveAntimutActivation(connection: any, chatId: string | number, messageDateMs: number, expectedActivationAt?: string | null) {
  if (!admin || !connection?.is_enabled || connection?.rights?.can_reply !== true) return null;
  const { data: prefs, error } = await admin.from("flamexbot_business_chat_settings")
    .select("antimut_enabled,antimut_enabled_at")
    .eq("profile_id", connection.profile_id)
    .eq("business_chat_id", chatId)
    .maybeSingle();
  if (error) throw error;
  if (prefs?.antimut_enabled !== true || !prefs.antimut_enabled_at) return null;
  const activationAt = String(prefs.antimut_enabled_at);
  if (expectedActivationAt && activationAt !== expectedActivationAt) return null;
  const activationMs = new Date(activationAt).getTime();
  if (!Number.isFinite(activationMs)) return null;
  // Telegram message.date has one-second precision. Compare at the same precision.
  if (!Number.isFinite(messageDateMs) || messageDateMs < Math.floor(activationMs / 1000) * 1000) return null;
  return activationAt;
}
function buildAntimutRestorePayload(original: any, connectionId: string, chatId: number | string) {
  const media = messageMedia(original);
  const body = String(original?.text ?? original?.caption ?? "").trim();
  const payload: Record<string, unknown> = {
    business_connection_id: connectionId,
    chat_id: chatId,
    preserve_plain_emoji: true,
  };
  let method = "sendMessage";
  if (media.fileId) {
    const map: Record<string, { method: string; field: string }> = {
      photo: { method: "sendPhoto", field: "photo" },
      video: { method: "sendVideo", field: "video" },
      animation: { method: "sendAnimation", field: "animation" },
      document: { method: "sendDocument", field: "document" },
      audio: { method: "sendAudio", field: "audio" },
      voice: { method: "sendVoice", field: "voice" },
      sticker: { method: "sendSticker", field: "sticker" },
      video_note: { method: "sendVideoNote", field: "video_note" },
    };
    const selected = map[media.type];
    if (!selected) return null;
    method = selected.method;
    payload[selected.field] = media.fileId;
    if (body && selected.field !== "sticker" && selected.field !== "video_note") payload.caption = body;
    if (original.caption_entities?.length) payload.caption_entities = original.caption_entities;
  } else if (original?.contact) {
    method = "sendContact";
    Object.assign(payload, {
      phone_number: original.contact.phone_number,
      first_name: original.contact.first_name,
      last_name: original.contact.last_name,
      vcard: original.contact.vcard,
    });
  } else if (original?.location) {
    method = "sendLocation";
    Object.assign(payload, {
      latitude: original.location.latitude,
      longitude: original.location.longitude,
    });
  } else if (body) {
    payload.text = body;
    if (original.entities?.length) payload.entities = original.entities;
  } else {
    return null;
  }
  return { method, payload, media, body };
}
async function sendAntimutRestore(args: {
  original: any;
  originalMessageId: number;
  previousAttempt: number;
  activationAt: string;
  connection: any;
  chatId: string | number;
  businessChatId: string;
  sourceMessageId: number;
}) {
  const { original, originalMessageId, previousAttempt, activationAt, connection, chatId, businessChatId, sourceMessageId } = args;
  if (!admin) throw new Error("Supabase client unavailable during antimut restore");
  const messageDateMs = Number(original?.date) * 1000;
  // Re-read the setting immediately before sending. Disabling or re-enabling antimut
  // invalidates work claimed by an older handler.
  const stillActive = await getActiveAntimutActivation(connection, businessChatId, messageDateMs, activationAt);
  if (!stillActive) {
    console.log("Antimut restore cancelled because the setting is now off or has changed", JSON.stringify({
      chat_id: String(chatId), original_message_id: originalMessageId,
    }));
    return null;
  }
  const nextAttempt = previousAttempt + 1;
  if (nextAttempt > ANTIMUT_MAX_RESTORES) return null;
  const prepared = buildAntimutRestorePayload(original, connection.connection_id, chatId);
  if (!prepared) {
    console.warn("Antimut restore skipped: unsupported or empty message", JSON.stringify({
      chat_id: String(chatId), original_message_id: originalMessageId,
    }));
    return null;
  }
  console.log("Antimut restore sending", JSON.stringify({
    chat_id: String(chatId), original_message_id: originalMessageId, attempt: nextAttempt,
  }));
  let resent: any;
  try {
    resent = await telegram(prepared.method, prepared.payload);
    if (!resent?.message_id) throw new Error("Antimut restore failed: Telegram returned no message id");
  } catch (sendError) {
    const { error: releaseClaimError } = await admin.from("flamexbot_business_messages")
      .update({ antimut_restore_claimed_at: null })
      .eq("business_chat_id", businessChatId).eq("telegram_message_id", sourceMessageId);
    if (releaseClaimError) console.error("Could not release failed antimut restore claim:", releaseClaimError.message);
    throw sendError;
  }
  const sentMedia = resent.photo?.at(-1) ?? resent.video ?? resent.animation ?? resent.document ?? resent.audio ?? resent.voice ?? resent.sticker ?? null;
  const sentAt = new Date((resent.date ?? Math.floor(Date.now() / 1000)) * 1000).toISOString();
  const { error: saveError } = await admin.from("flamexbot_business_messages").upsert({
    business_chat_id: businessChatId,
    telegram_message_id: resent.message_id,
    direction: "outbound",
    sender_profile_id: connection.profile_id,
    content: resent.text ?? resent.caption ?? prepared.body,
    message_type: prepared.media.type,
    media_file_id: sentMedia?.file_id ?? prepared.media.fileId ?? null,
    media_url: null,
    reply_to_message_id: original.reply_to_message?.message_id ?? null,
    created_at: sentAt,
    raw: {
      ...resent,
      _flamexbot_antimut_resent: true,
      _flamexbot_antimut_attempt: nextAttempt,
      _flamexbot_antimut_activation_at: activationAt,
      _flamexbot_restored_from: originalMessageId,
      _flamexbot_antimut_original_message: original,
    },
  }, { onConflict: "business_chat_id,telegram_message_id" });
  if (saveError) throw saveError;
  console.log("Antimut restore succeeded", JSON.stringify({
    chat_id: String(chatId), original_message_id: originalMessageId,
    restored_message_id: resent.message_id, attempt: nextAttempt,
  }));
  return resent.message_id;
}
const telegramFileInfoCache = new Map<string, { value: any; expiresAt: number }>();
async function getTelegramFileInfo(fileId: string) {
  const cached = telegramFileInfoCache.get(fileId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const value = await telegram("getFile", { file_id: fileId });
  telegramFileInfoCache.set(fileId, { value, expiresAt: Date.now() + 15 * 60 * 1000 });
  if (telegramFileInfoCache.size > 300) {
    const first = telegramFileInfoCache.keys().next().value;
    if (first) telegramFileInfoCache.delete(first);
  }
  return value;
}
async function downloadTelegramProfilePhoto(fileId: string) {
  const info = await getTelegramFileInfo(fileId);
  if (!info?.file_path || Number(info.file_size || 0) > 10 * 1024 * 1024) throw new Error("Аватарка отсутствует или превышает лимит 10 МБ.");
  const response = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${info.file_path}`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("Не удалось скачать аватарку из Telegram.");
  const blob = await response.blob();
  if (!blob.size || blob.size > 10 * 1024 * 1024) throw new Error("Размер аватарки недопустим.");
  return blob;
}
async function setBusinessProfilePhotoFromBlob(connectionId: string, blob: Blob, fileName = "profile.jpg") {
  const form = new FormData();
  form.set("business_connection_id", connectionId);
  form.set("photo", JSON.stringify({ type: "static", photo: "attach://profile_photo" }));
  form.set("profile_photo", new File([blob], fileName, { type: "image/jpeg" }));
  const response = await fetch(`${API}/setBusinessAccountProfilePhoto`, { method: "POST", body: form });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(String(result.description || "Telegram не принял новую аватарку."));
  return result.result;
}
async function removeBusinessProfilePhoto(connectionId: string) {
  return await telegram("removeBusinessAccountProfilePhoto", { business_connection_id: connectionId });
}

async function archiveBusinessMedia(fileId: string, profileId: string, chatId: string, messageId: number, originalName?: string) {
  try {
    const fileInfo = await telegram("getFile", { file_id: fileId });
    if (!fileInfo?.file_path || (fileInfo.file_size && fileInfo.file_size > 20 * 1024 * 1024)) return null;
    const response = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${fileInfo.file_path}`);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (blob.size > 20 * 1024 * 1024) return null;
    const fallbackName = fileInfo.file_path.split("/").pop() || `${messageId}.bin`;
    const safeName = (originalName || fallbackName).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
    const storagePath = `${profileId}/${chatId}/in-${messageId}-${safeName}`;
    const { error } = await admin!.storage.from("flamex-business-media").upload(storagePath, blob, {
      contentType: blob.type || "application/octet-stream",
      upsert: true,
    });
    if (error) throw error;
    return storagePath;
  } catch (error) {
    console.warn("Business media archive skipped:", error?.message ?? error);
    return null;
  }
}

async function ensureBusinessConnection(connectionId: string) {
  if (!admin || !connectionId) throw new Error("Business connection id is missing");
  const now = Date.now();
  const cached = businessConnectionCache.get(connectionId);
  if (cached && cached.expiresAt > now) return cached.value;
  const selectConnection = () => admin.from("flamexbot_business_connections")
    .select("profile_id,telegram_user_id,connection_id,is_enabled,rights")
    .eq("connection_id", connectionId).maybeSingle();
  const { data: existing, error } = await selectConnection();
  if (error) throw error;
  if (existing) {
    businessConnectionCache.set(connectionId, { value: existing, expiresAt: now + BUSINESS_CONNECTION_CACHE_TTL_MS });
    if (businessConnectionCache.size > 500) {
      const oldest = businessConnectionCache.keys().next().value;
      if (oldest !== undefined) businessConnectionCache.delete(oldest);
    }
    return existing;
  }
  // Telegram may deliver business_message without a preceding business_connection update.
  // Resolve and persist it only for this first-message fallback.
  const connection = await telegram("getBusinessConnection", { business_connection_id: connectionId });
  await saveBusinessConnection(connection);
  const { data: saved, error: savedError } = await selectConnection();
  if (savedError) throw savedError;
  if (saved) businessConnectionCache.set(connectionId, { value: saved, expiresAt: Date.now() + BUSINESS_CONNECTION_CACHE_TTL_MS });
  return saved;
}
function containsBusinessProfanity(value: string) {
  return /(^|[^а-яёa-z0-9_])(?:бля[а-яё]*|хуй[а-яё]*|хуе[а-яё]*|пизд[а-яё]*|еб[а-яё]*|муд[а-яё]*|сука[а-яё]*|пидор[а-яё]*|fuck[a-z]*|shit[a-z]*|bitch[a-z]*|asshole[a-z]*)(?=$|[^а-яёa-z0-9_])/i.test(value);
}
function calculateBusinessExpression(input: string): number | null {
  const source = String(input ?? "").replace(/\s+/g, "");
  if (!source || source.length > 120 || !/^[0-9.+*\/%()\-]+$/.test(source)) return null;
  let index = 0;
  const parsePrimary = (): number => {
    if (source[index] === "+") { index++; return parsePrimary(); }
    if (source[index] === "-") { index++; return -parsePrimary(); }
    if (source[index] === "(") {
      index++;
      const value = parseExpression();
      if (source[index] !== ")") throw new Error("parenthesis");
      index++;
      return value;
    }
    const match = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(source.slice(index));
    if (!match) throw new Error("number");
    index += match[0].length;
    return Number(match[0]);
  };
  const parseTerm = (): number => {
    let value = parsePrimary();
    while (["*", "/", "%"].includes(source[index] ?? "")) {
      const operator = source[index++];
      const right = parsePrimary();
      if ((operator === "/" || operator === "%") && right === 0) throw new Error("zero");
      value = operator === "*" ? value * right : operator === "/" ? value / right : value % right;
    }
    return value;
  };
  const parseExpression = (): number => {
    let value = parseTerm();
    while (source[index] === "+" || source[index] === "-") {
      const operator = source[index++];
      const right = parseTerm();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  };
  try {
    const result = parseExpression();
    return index === source.length && Number.isFinite(result) ? result : null;
  } catch {
    return null;
  }
}
async function saveBusinessMessage(message: any, connectionOverride?: any, captureOnly = false): Promise<string | null> {
  if (!admin || !message?.business_connection_id || !message?.chat?.id || !message?.message_id) {
    throw new Error("Business message payload is incomplete");
  }
  let connection = connectionOverride;
  if (!connection) {
    const { data, error } = await admin.from("flamexbot_business_connections")
      .select("profile_id,telegram_user_id,connection_id,is_enabled,rights")
      .eq("connection_id", message.business_connection_id).maybeSingle();
    if (error) throw error;
    connection = data;
  }
  if (!connection?.profile_id || !connection.is_enabled) return null;
  const senderId = message.from?.id != null ? String(message.from.id) : null;
  // Telegram explicitly marks messages sent by the connected Business bot.
  // Treat them as outbound even if Message.from is absent or does not match the account owner.
  const sentByBusinessBot = Boolean(message.sender_business_bot?.id);
  const direction = sentByBusinessBot || (senderId && senderId === String(connection.telegram_user_id)) ? "outbound" : "inbound";
  const chatId = String(message.chat.id);
  const sender = direction === "inbound" ? message.from : message.chat;
  const { data: chat, error: chatError } = await admin.from("flamexbot_business_chats").upsert({
    profile_id: connection.profile_id,
    telegram_chat_id: chatId,
    ...(direction === "inbound" && senderId ? { telegram_user_id: senderId } : {}),
    username: sender?.username ?? null,
    first_name: sender?.first_name ?? null,
    last_name: sender?.last_name ?? null,
    business_connection_id: connection.connection_id,
    last_message_at: new Date((message.date ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  }, { onConflict: "profile_id,telegram_chat_id" }).select("id").single();
  if (chatError) throw chatError;
  const media = messageMedia(message);
  const content = messageContent(message) || (media.type === "text" ? "" : `[${media.type}]`);
  const originalName = message.document?.file_name ?? message.audio?.file_name ?? message.video?.file_name ?? undefined;
  let mediaUrl: string | null = null; // Archive media only after mute/filter checks.
  const { error: messageError } = await admin.from("flamexbot_business_messages").upsert({
    business_chat_id: chat.id,
    telegram_message_id: message.message_id,
    direction,
    sender_profile_id: direction === "outbound" ? connection.profile_id : null,
    content,
    message_type: media.type,
    media_file_id: media.fileId,
    media_url: mediaUrl,
    reply_to_message_id: message.reply_to_message?.message_id ?? null,
    created_at: new Date((message.date ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(),
    raw: message,
  }, { onConflict: "business_chat_id,telegram_message_id" });
  if (messageError) throw messageError;
  if (direction === "outbound") {
    const {error:warnResetError}=await admin.from("flamexbot_business_chat_settings")
      .update({warn_count:0,updated_at:new Date().toISOString()})
      .eq("profile_id",connection.profile_id).eq("business_chat_id",chat.id).eq("warn_enabled",true);
    if(warnResetError)throw warnResetError;
  }
  if (direction === "outbound") {
    // Telegram may deliver deleted_business_messages before business_message.
    // Reconcile the placeholder and restore the owner's message here, otherwise
    // the deletion handler cannot find the message in the archive.
    const placeholder = "[Текст не был сохранён до получения события об удалении]";
    const { data: pendingDeletion, error: pendingDeletionError } = await admin.from("flamexbot_business_message_events")
      .select("id,occurred_at").eq("business_chat_id", chat.id).eq("telegram_message_id", message.message_id)
      .eq("event_type", "deleted").eq("original_content", placeholder)
      .order("occurred_at", { ascending: false }).limit(1).maybeSingle();
    if (pendingDeletionError) throw pendingDeletionError;
    if (pendingDeletion) {
      const archivedUrl = media.fileId
        ? await archiveBusinessMedia(media.fileId, connection.profile_id, chat.id, message.message_id, originalName)
        : null;
      const { error: reconcileError } = await admin.from("flamexbot_business_message_events")
        .update({
          original_content: content, message_type: media.type, media_file_id: media.fileId,
          media_url: archivedUrl, original_raw: message,
        }).eq("id", pendingDeletion.id);
      if (reconcileError) throw reconcileError;
      const { error: markLateDeleteError } = await admin.from("flamexbot_business_messages")
        .update({ deleted_at: pendingDeletion.occurred_at })
        .eq("business_chat_id", chat.id).eq("telegram_message_id", message.message_id);
      if (markLateDeleteError) throw markLateDeleteError;

      const originalCreatedAt = new Date((message.date ?? Math.floor(Date.now() / 1000)) * 1000).getTime();
      if (isOwnerAuthoredBusinessMessage(message, connection)) {
        const activationAt = await getActiveAntimutActivation(connection, chat.id, originalCreatedAt);
        if (activationAt) {
          const { data: lateRestoreClaim, error: lateRestoreClaimError } = await admin.from("flamexbot_business_messages")
            .update({ antimut_restore_claimed_at: new Date().toISOString() })
            .eq("business_chat_id", chat.id).eq("telegram_message_id", message.message_id)
            .is("antimut_restore_claimed_at", null).select("telegram_message_id").maybeSingle();
          if (lateRestoreClaimError) throw lateRestoreClaimError;
          if (lateRestoreClaim) {
            console.log("Antimut late archive race detected", JSON.stringify({
              chat_id: String(message.chat.id), original_message_id: message.message_id,
            }));
            await sendAntimutRestore({
              original: message,
              originalMessageId: Number(message.message_id),
              previousAttempt: 0,
              activationAt,
              connection,
              chatId: message.chat.id,
              businessChatId: chat.id,
              sourceMessageId: Number(message.message_id),
            });
          }
        }
      }
    }
  }
  if (direction === "inbound") {
    const placeholder = "[Текст не был сохранён до получения события об удалении]";
    const { data: pendingDeletion, error: pendingDeletionError } = await admin.from("flamexbot_business_message_events")
      .select("id,occurred_at").eq("business_chat_id", chat.id).eq("telegram_message_id", message.message_id)
      .eq("event_type", "deleted").eq("original_content", placeholder)
      .order("occurred_at", { ascending: false }).limit(1).maybeSingle();
    if (pendingDeletionError) throw pendingDeletionError;
    if (pendingDeletion) {
      const archivedUrl = media.fileId
        ? await archiveBusinessMedia(media.fileId, connection.profile_id, chat.id, message.message_id, originalName)
        : null;
      const { error: reconcileError } = await admin.from("flamexbot_business_message_events")
        .update({
          original_content: content, message_type: media.type, media_file_id: media.fileId,
          media_url: archivedUrl, original_raw: message,
        }).eq("id", pendingDeletion.id);
      if (reconcileError) throw reconcileError;
      const { error: markLateDeleteError } = await admin.from("flamexbot_business_messages")
        .update({ deleted_at: pendingDeletion.occurred_at })
        .eq("business_chat_id", chat.id).eq("telegram_message_id", message.message_id);
      if (markLateDeleteError) throw markLateDeleteError;
    }
    if (captureOnly) {
      // Apply an already-enabled mute immediately at webhook ingress. Do not wait for
      // the later subscription/notification/automation pipeline to reach moderation.
      if (direction === "inbound" && !isFounderTarget(chatId) &&
          senderId !== String(connection.telegram_user_id) &&
          ALLOW_BUSINESS_MESSAGE_DELETION && connection.rights?.can_delete_all_messages === true) {
        const { data: ingressPrefs, error: ingressPrefsError } = await admin.from("flamexbot_business_chat_settings")
          .select("is_muted,auto_flood_muted")
          .eq("profile_id", connection.profile_id).eq("business_chat_id", chat.id).maybeSingle();
        if (ingressPrefsError) throw ingressPrefsError;
        if (ingressPrefs?.is_muted || ingressPrefs?.auto_flood_muted) {
          try {
            await deleteBusinessMessageBatched(
              connection.connection_id, chatId, Number(message.message_id),
            );
            const deletedAt = new Date().toISOString();
            const [eventResult, markDeletedResult] = await Promise.all([
              admin.from("flamexbot_business_message_events").upsert({
                profile_id: connection.profile_id, business_chat_id: chat.id,
                telegram_message_id: message.message_id, event_type: "deleted",
                original_content: content, message_type: media.type,
                media_file_id: media.fileId, media_url: null, original_raw: message,
                occurred_at: deletedAt,
              }, { onConflict: "business_chat_id,telegram_message_id,event_type,occurred_at", ignoreDuplicates: true }),
              admin.from("flamexbot_business_messages").update({ deleted_at: deletedAt })
                .eq("business_chat_id", chat.id).eq("telegram_message_id", message.message_id),
            ]);
            if (eventResult.error) throw eventResult.error;
            if (markDeletedResult.error) throw markDeletedResult.error;
            rememberEarlyMutedMessage(connection.connection_id, chatId, message.message_id);
            console.info("FLAMEXBOT_MUTE_INGRESS_DELETE", JSON.stringify({
              chat_id: chatId, message_id: message.message_id,
            }));
          } catch (deleteError) {
            console.warn("Business ingress mute deletion failed:", (deleteError as any)?.message ?? deleteError);
            if (isRetryableTelegramError(deleteError)) throw deleteError;
          }
        }
      }
      return chat.id;
    }
    const { data: currentPrefs, error: currentPrefsError } = await admin.from("flamexbot_business_chat_settings")
      .select("is_muted,auto_flood_muted,warn_enabled,warn_threshold,warn_count").eq("profile_id", connection.profile_id).eq("business_chat_id", chat.id).maybeSingle();
    if (currentPrefsError) throw currentPrefsError;
    if(currentPrefs?.warn_enabled&&!currentPrefs?.is_muted&&!currentPrefs?.auto_flood_muted&&!isFounderTarget(chatId)){
      const nextCount=Number(currentPrefs.warn_count||0)+1;
      const threshold=Math.max(2,Number(currentPrefs.warn_threshold||0));
      const reached=nextCount>=threshold;
      const {error:warnUpdateError}=await admin.from("flamexbot_business_chat_settings").update({
        warn_count:reached?0:nextCount,
        ...(reached?{is_muted:true,auto_flood_muted:false,warn_enabled:false}:{}),
        updated_at:new Date().toISOString()
      }).eq("profile_id",connection.profile_id).eq("business_chat_id",chat.id);
      if(warnUpdateError)throw warnUpdateError;
      if(reached){
        try{await sendRichTelegramMessage(connection.telegram_user_id,
          `${tgEmoji("warning")} <b>Автомут по .warn сработал</b>\nСобеседник отправил ${threshold} сообщений подряд. Мут включён в этом диалоге.`,"HTML");}
        catch(notifyError){console.warn("Could not notify owner about .warn automute:",notifyError?.message??notifyError);}
      }
    }
    if (!currentPrefs?.is_muted && !currentPrefs?.auto_flood_muted && senderId && !isFounderTarget(chatId)) {
      const { data: floodData, error: floodError } = await admin.rpc("record_flamexbot_business_flood", {
        p_profile_id: connection.profile_id,
        p_business_chat_id: chat.id,
        p_sender_telegram_id: senderId,
      });
      if (floodError) throw floodError;
      const flood = Array.isArray(floodData) ? floodData[0] : floodData;
      if (flood?.triggered) {
        const { error: autoMuteError } = await admin.from("flamexbot_business_chat_settings").upsert({
          profile_id: connection.profile_id, business_chat_id: chat.id, is_muted: true, auto_flood_muted: true,
        }, { onConflict: "profile_id,business_chat_id" });
        if (autoMuteError) throw autoMuteError;
        const canDeleteIncoming = connection.rights?.can_delete_all_messages === true;
        const notice = `${tgEmoji("warning")} <b>FLAMEXBOT · защита от флуда сработала</b>\nВ этом диалоге получено 10 или более сообщений за 2 секунды.\n${canDeleteIncoming
          ? "Автоматический мут включён, но удаление сообщений отключено защитой FLAMEXBOT."
          : "Диалог помечен мутом; автоматическое удаление сообщений отключено защитой FLAMEXBOT."}\nОткрой FLAMEXBOT и нажми «Размут», когда будешь готов продолжить общение.`;
        try {
          await sendRichTelegramMessage(connection.telegram_user_id, notice, "HTML");
        } catch (notifyError) {
          console.warn("Could not notify business owner about incoming flood:", (notifyError as any)?.message ?? notifyError);
        }
      }
    }
    if (isFounderTarget(chatId)) return;
    const { data: chatPrefs, error: chatSettingsError } = await admin.from("flamexbot_business_chat_settings")
      .select("is_muted,auto_flood_muted,antimut_enabled,afk_enabled,afk_message,autoread_enabled,autotyping_enabled,autovoice_enabled,mutestick_enabled,antimat_enabled")
      .eq("profile_id", connection.profile_id).eq("business_chat_id", chat.id).maybeSingle();
    if (chatSettingsError) throw chatSettingsError;
    const isFounderChat = chatId === FOUNDER_TELEGRAM_ID;
    if (consumeEarlyMutedMessage(connection.connection_id, chatId, message.message_id)) {
      // The message was already deleted by the ingress fast path.
      return chat.id;
    }
    const hasCommandAutomations = Boolean(
      chatPrefs?.is_muted || chatPrefs?.auto_flood_muted || chatPrefs?.antimut_enabled || chatPrefs?.afk_enabled ||
      chatPrefs?.autoread_enabled || chatPrefs?.autotyping_enabled || chatPrefs?.autovoice_enabled ||
      chatPrefs?.mutestick_enabled || chatPrefs?.antimat_enabled
    );
    if (hasCommandAutomations && !chatPrefs?.auto_flood_muted && connection.telegram_user_id !== FOUNDER_TELEGRAM_ID) {
      const { data: targetProtection, error: targetProtectionError } = await admin.from("profiles")
        .select("command_protection_expires_at,command_protection_disabled").eq("telegram_id", chatId).maybeSingle();
      if (targetProtectionError) throw targetProtectionError;
      const protectedUntil = targetProtection?.command_protection_expires_at
        ? new Date(targetProtection.command_protection_expires_at).getTime() : 0;
      if (protectedUntil > Date.now() && targetProtection?.command_protection_disabled !== true) return;
    }
    const shouldHardMute = !isFounderChat && Boolean(chatPrefs?.is_muted || chatPrefs?.auto_flood_muted);
    const shouldDeleteSticker = media.type === "sticker" && Boolean(chatPrefs?.mutestick_enabled);
    const shouldDeleteProfanity = Boolean(chatPrefs?.antimat_enabled) && containsBusinessProfanity(content);
    const shouldFilter = shouldDeleteSticker || shouldDeleteProfanity;
    // HARD SAFETY: moderation may delete incoming messages only; never delete messages authored by the connected Business account owner.
    // Never delete outgoing messages: Telegram's sender_business_bot marks messages sent by this Business bot.
    if (ALLOW_BUSINESS_MESSAGE_DELETION && direction === "inbound" && !message.sender_business_bot?.id && senderId !== String(connection.telegram_user_id) && (shouldHardMute || shouldFilter)) {
      if (connection.rights?.can_delete_all_messages) {
        try {
          await deleteBusinessMessageBatched(
            connection.connection_id, String(message.chat.id), Number(message.message_id),
          );
          const deletedAt = new Date().toISOString();
          const [eventResult,markDeletedResult] = await Promise.all([
            admin.from("flamexbot_business_message_events").upsert({
              profile_id: connection.profile_id, business_chat_id: chat.id, telegram_message_id: message.message_id,
              event_type: "deleted", original_content: content, message_type: media.type,
              media_file_id: media.fileId, media_url: null, original_raw: message, occurred_at: deletedAt,
            }, { onConflict: "business_chat_id,telegram_message_id,event_type,occurred_at", ignoreDuplicates: true }),
            admin.from("flamexbot_business_messages").update({ deleted_at: deletedAt })
              .eq("business_chat_id", chat.id).eq("telegram_message_id", message.message_id)
          ]);
          if (eventResult.error) throw eventResult.error;
          if (markDeletedResult.error) throw markDeletedResult.error;
          // Delete first so Telegram removal is not delayed by file downloads.
          // Preserve media in the archive afterwards for the deleted-message page.
          if (media.fileId) {
            try {
              const archivedUrl = await archiveBusinessMedia(media.fileId, connection.profile_id, chat.id, message.message_id, originalName);
              if (archivedUrl) {
                const { error: mediaEventError } = await admin.from("flamexbot_business_message_events")
                  .update({ media_url: archivedUrl })
                  .eq("business_chat_id", chat.id).eq("telegram_message_id", message.message_id).eq("event_type", "deleted").eq("occurred_at", deletedAt);
                if (mediaEventError) throw mediaEventError;
              }
            } catch (mediaError) {
              console.warn("Deleted Business media archive skipped:", mediaError?.message ?? mediaError);
            }
          }
          return;
        } catch (deleteError) {
          console.warn("Business incoming message deletion failed:", deleteError?.message ?? deleteError);
          // A Telegram 429/5xx/network failure must fail the webhook update so Telegram
          // can redeliver it. Previously this was swallowed and the update was marked
          // complete, silently leaving muted messages visible.
          if (isRetryableTelegramError(deleteError)) throw deleteError;
        }
      } else {
        console.warn("Mute/filter is enabled but can_delete_all_messages permission is missing");
      }
      if (shouldHardMute) return;
    }
    if (media.fileId) {
      mediaUrl = await archiveBusinessMedia(media.fileId, connection.profile_id, chat.id, message.message_id, originalName);
      if (mediaUrl) {
        const { error: mediaUpdateError } = await admin.from("flamexbot_business_messages")
          .update({ media_url: mediaUrl }).eq("business_chat_id", chat.id).eq("telegram_message_id", message.message_id);
        if (mediaUpdateError) throw mediaUpdateError;
      }
    }
    if (!shouldHardMute && !(shouldFilter && connection.rights?.can_delete_all_messages)) {
      const senderName = [message.from?.first_name, message.from?.last_name].filter(Boolean).join(" ") || "Новый контакт";
      const preview = content ? content.slice(0, 180) : `Получено сообщение: ${media.type}`;
      const { error: noticeError } = await admin.from("notifications").insert({
        user_id: connection.profile_id,
        type: "business_message",
        title: `Сообщение от ${senderName}`,
        body: preview,
        data: { business_chat_id: chat.id, telegram_chat_id: chatId, telegram_message_id: message.message_id },
      });
      if (noticeError) throw noticeError;
    }
    if (chatPrefs?.autoread_enabled) {
      try { await telegram("readBusinessMessage", { business_connection_id: connection.connection_id, chat_id: Number(chatId), message_id: message.message_id }); }
      catch (error) { console.warn("Business auto-read skipped:", error?.message ?? error); }
    }
    if (chatPrefs?.autovoice_enabled || chatPrefs?.autotyping_enabled) {
      try { await telegram("sendChatAction", { business_connection_id: connection.connection_id, chat_id: Number(chatId), action: chatPrefs.autovoice_enabled ? "record_voice" : "typing" }); }
      catch (error) { console.warn("Business chat action skipped:", error?.message ?? error); }
    }
    if (chatPrefs?.afk_enabled) {
      const { data: lastReply, error: lastReplyError } = await admin.from("flamexbot_business_chat_settings")
        .select("last_afk_reply_at").eq("profile_id", connection.profile_id).eq("business_chat_id", chat.id).maybeSingle();
      if (lastReplyError) throw lastReplyError;
      const lastAt = lastReply?.last_afk_reply_at ? new Date(lastReply.last_afk_reply_at).getTime() : 0;
      if (Date.now() - lastAt > 60 * 60 * 1000) {
        await telegram("sendMessage", { business_connection_id: connection.connection_id, chat_id: Number(chatId), text: `🌙 Автоответ: ${chatPrefs.afk_message || "Сейчас отошёл, отвечу позже."}` });
        const { error: markError } = await admin.from("flamexbot_business_chat_settings").upsert({
          profile_id: connection.profile_id, business_chat_id: chat.id, last_afk_reply_at: new Date().toISOString(),
        }, { onConflict: "profile_id,business_chat_id" });
        if (markError) throw markError;
      }
    }
  }
}
async function updateBusinessMessage(message: any) {
  if (!admin || !message?.business_connection_id || !message?.chat?.id || !message?.message_id) return;
  const { data: connection, error } = await admin.from("flamexbot_business_connections").select("profile_id,telegram_user_id").eq("connection_id", message.business_connection_id).maybeSingle();
  if (error) throw error; if (!connection?.profile_id) return;
  const { data: chat, error: chatError } = await admin.from("flamexbot_business_chats").select("id").eq("profile_id", connection.profile_id).eq("telegram_chat_id", String(message.chat.id)).maybeSingle();
  if (chatError) throw chatError; if (!chat) return;
  const { data: existing, error: existingError } = await admin.from("flamexbot_business_messages").select("direction,content,message_type,media_file_id,media_url,raw").eq("business_chat_id", chat.id).eq("telegram_message_id", message.message_id).maybeSingle();
  if (existingError) throw existingError;
  const editAt = message.edit_date ? new Date(Number(message.edit_date) * 1000).toISOString() : new Date().toISOString();
  {
    const originalRaw=existing?.raw??{};
    const originalName=originalRaw.document?.file_name??originalRaw.audio?.file_name??originalRaw.video?.file_name??undefined;
    const originalMediaUrl=existing?.media_url||(existing?.media_file_id
      ? await archiveBusinessMedia(existing.media_file_id,connection.profile_id,chat.id,message.message_id,originalName)
      : null);
    const { error: eventError } = await admin.from("flamexbot_business_message_events").upsert({
      profile_id: connection.profile_id, business_chat_id: chat.id, telegram_message_id: message.message_id, event_type: "edited",
      original_content: existing?.content ?? "[Предыдущая версия не была сохранена до включения архива]", message_type: existing?.message_type ?? "text", media_file_id: existing?.media_file_id ?? null, media_url: originalMediaUrl, original_raw: originalRaw, occurred_at: editAt,
    }, { onConflict: "business_chat_id,telegram_message_id,event_type,occurred_at", ignoreDuplicates: true });
    if (eventError) throw eventError;
  }
  const media = messageMedia(message);
  const originalName = message.document?.file_name ?? message.audio?.file_name ?? message.video?.file_name ?? undefined;
  const mediaUrl = media.fileId ? await archiveBusinessMedia(media.fileId, connection.profile_id, chat.id, message.message_id, originalName) : null;
  const direction = String(message.from?.id ?? "") === String(connection.telegram_user_id ?? "") ? "outbound" : "inbound";
  const { error: updateError } = await admin.from("flamexbot_business_messages").upsert({
    business_chat_id: chat.id, telegram_message_id: message.message_id, direction,
    sender_profile_id: direction === "outbound" ? connection.profile_id : null,
    content: messageContent(message), message_type: media.type, media_file_id: media.fileId,
    media_url: mediaUrl, edited_at: editAt, raw: message,
  }, { onConflict: "business_chat_id,telegram_message_id" });
  if (updateError) throw updateError;
}
async function deleteBusinessMessages(update: any) {
  if (!admin || !update?.business_connection_id || !update?.chat?.id || !Array.isArray(update.message_ids)) return;
  const { data: connection, error } = await admin.from("flamexbot_business_connections")
    .select("profile_id,telegram_user_id,connection_id,is_enabled,rights")
    .eq("connection_id", update.business_connection_id).maybeSingle();
  if (error) throw error;
  if (!connection?.profile_id) return;
  const { data: chat, error: chatError } = await admin.from("flamexbot_business_chats")
    .select("id").eq("profile_id", connection.profile_id)
    .eq("telegram_chat_id", String(update.chat.id)).maybeSingle();
  if (chatError) throw chatError;
  if (!chat) return;

  const { data: messages, error: messagesError } = await admin.from("flamexbot_business_messages")
    .select("telegram_message_id,direction,content,message_type,media_file_id,media_url,raw,deleted_at,created_at,antimut_restore_claimed_at")
    .eq("business_chat_id", chat.id).in("telegram_message_id", update.message_ids);
  if (messagesError) throw messagesError;
  const deletedAt = new Date().toISOString();
  console.warn("Telegram reported deleted Business messages; the update does not identify the deleting actor",
    JSON.stringify({ chat_id: String(update.chat.id), message_ids: update.message_ids }));

  const { data: prefs, error: prefsError } = await admin.from("flamexbot_business_chat_settings")
    .select("antimut_enabled,antimut_enabled_at")
    .eq("profile_id", connection.profile_id).eq("business_chat_id", chat.id).maybeSingle();
  if (prefsError) throw prefsError;
  const currentActivationAt = prefs?.antimut_enabled_at ? String(prefs.antimut_enabled_at) : null;
  const currentActivationMs = currentActivationAt ? new Date(currentActivationAt).getTime() : Number.POSITIVE_INFINITY;

  const restoreCandidates = (connection.is_enabled && connection.rights?.can_reply === true &&
    prefs?.antimut_enabled === true && currentActivationAt && Number.isFinite(currentActivationMs))
    ? (messages || []).flatMap((item: any) => {
        const raw = item.raw ?? {};
        const isOurPreviousRestore = raw._flamexbot_antimut_resent === true;
        // A restored copy is never eligible for another restore. This prevents
        // antimut from chasing an external bot that deletes every replacement.
        if (isOurPreviousRestore) {
          console.warn("Antimut ignored deletion of its own restored message", JSON.stringify({
            chat_id: String(update.chat.id),
            message_id: item.telegram_message_id,
            original_message_id: raw._flamexbot_restored_from ?? item.telegram_message_id,
          }));
          return [];
        }
        const original = raw;
        const previousAttempt = 0;
        const activationForChain = isOurPreviousRestore
          ? String(raw._flamexbot_antimut_activation_at ?? "")
          : currentActivationAt;
        const ownerAuthored = original && String(original.from?.id ?? "") === String(connection.telegram_user_id);
        const externalBusinessBotMessage = !isOurPreviousRestore && Boolean(raw.sender_business_bot?.id);
        const originalDateMs = Number(original?.date) * 1000;
        const sameActivation = activationForChain === currentActivationAt;
        const insideActivationWindow = Number.isFinite(originalDateMs) &&
          originalDateMs >= Math.floor(currentActivationMs / 1000) * 1000;
        if (item.direction !== "outbound" || item.deleted_at || item.antimut_restore_claimed_at ||
            !ownerAuthored || externalBusinessBotMessage || !sameActivation || !insideActivationWindow) return [];
        if (previousAttempt >= ANTIMUT_MAX_RESTORES) {
          console.warn("Antimut retry limit reached; another actor keeps deleting restored messages", JSON.stringify({
            chat_id: String(update.chat.id),
            original_message_id: raw._flamexbot_restored_from ?? item.telegram_message_id,
            last_message_id: item.telegram_message_id,
            attempts: previousAttempt,
          }));
          return [];
        }
        return [{
          ...item,
          antimutOriginalMessage: original,
          antimutOriginalMessageId: Number(raw._flamexbot_restored_from ?? item.telegram_message_id),
          antimutPreviousAttempt: previousAttempt,
          antimutActivationAt: activationForChain,
        }];
      })
    : [];

  const restoreClaimedIds = new Set<number>();
  if (restoreCandidates.length) {
    const { data: claimed, error: claimError } = await admin.from("flamexbot_business_messages")
      .update({ antimut_restore_claimed_at: deletedAt })
      .eq("business_chat_id", chat.id)
      .in("telegram_message_id", restoreCandidates.map((item: any) => item.telegram_message_id))
      .is("antimut_restore_claimed_at", null).is("deleted_at", null)
      .select("telegram_message_id");
    if (claimError) throw claimError;
    for (const row of claimed || []) restoreClaimedIds.add(Number(row.telegram_message_id));
  }

  const events = await Promise.all((messages || []).filter((item: any) => !item.deleted_at).map(async (item: any) => {
    const raw = item.raw ?? {};
    const originalName = raw.document?.file_name ?? raw.audio?.file_name ?? raw.video?.file_name ?? raw.animation?.file_name;
    const archivedUrl = item.media_url || (item.media_file_id
      ? await archiveBusinessMedia(item.media_file_id, connection.profile_id, chat.id, item.telegram_message_id, originalName)
      : null);
    return {
      profile_id: connection.profile_id, business_chat_id: chat.id,
      telegram_message_id: item.telegram_message_id, event_type: "deleted",
      original_content: item.content ?? "", message_type: item.message_type ?? "text",
      media_file_id: item.media_file_id ?? null, media_url: archivedUrl,
      original_raw: raw, occurred_at: deletedAt,
    };
  }));
  const known = new Set((messages || []).map((item: any) => Number(item.telegram_message_id)));
  const missing = update.message_ids
    .filter((id: number) => !known.has(Number(id)))
    .map((id: number) => ({
      profile_id: connection.profile_id, business_chat_id: chat.id,
      telegram_message_id: id, event_type: "deleted",
      original_content: "[Текст не был сохранён до получения события об удалении]",
      message_type: "unknown", media_file_id: null, media_url: null,
      original_raw: {}, occurred_at: deletedAt,
    }));
  if (events.length || missing.length) {
    const { error: eventError } = await admin.from("flamexbot_business_message_events")
      .upsert([...events, ...missing], {
        onConflict: "business_chat_id,telegram_message_id,event_type,occurred_at",
        ignoreDuplicates: true,
      });
    if (eventError) throw eventError;
  }
  const { error: markError } = await admin.from("flamexbot_business_messages")
    .update({ deleted_at: deletedAt })
    .eq("business_chat_id", chat.id).in("telegram_message_id", update.message_ids).is("deleted_at", null);
  if (markError) throw markError;

  if (restoreClaimedIds.size) {
    for (const item of restoreCandidates) {
      if (!restoreClaimedIds.has(Number(item.telegram_message_id))) continue;
      await sendAntimutRestore({
        original: item.antimutOriginalMessage,
        originalMessageId: item.antimutOriginalMessageId,
        previousAttempt: item.antimutPreviousAttempt,
        activationAt: item.antimutActivationAt,
        connection,
        chatId: update.chat.id,
        businessChatId: chat.id,
        sourceMessageId: Number(item.telegram_message_id),
      });
    }
  }
  return chat.id;
}

async function postBusinessStoryFromReply(message: any, businessConnectionId: string, connectionOverride: any) {
  if (connectionOverride?.rights?.can_manage_stories !== true) {
    throw new Error("Для публикации историй включи право «Управлять историями» в настройках подключения Telegram Business.");
  }
  const source = message.reply_to_message;
  if (!source) throw new Error("Ответь командой .history на сообщение с фото или видео.");
  const media = messageMedia(source);
  let fileId = "";
  let content: Record<string, unknown>;
  let fileName = "story-media.bin";
  if (media.type === "photo") {
    fileId = media.fileId;
    fileName = "story-photo.jpg";
    content = { type: "photo", photo: "attach://story_media" };
  } else if (media.type === "video") {
    const video = source.video;
    if (!video || video.width !== 720 || video.height !== 1280 || Number(video.duration || 0) > 60) {
      throw new Error("Для истории нужно видео 720×1280 длительностью до 60 секунд.");
    }
    if (video.supports_streaming !== true) {
      throw new Error("Видео должно поддерживать потоковое воспроизведение. Подготовь вертикальный MP4 для историй и повтори команду.");
    }
    fileId = media.fileId;
    fileName = "story-video.mp4";
    content = { type: "video", video: "attach://story_media", duration: Number(video.duration || 0) };
  } else {
    throw new Error("Поддерживаются только фото и видео. Ответь .history на нужное медиа.");
  }
  const info = await getTelegramFileInfo(fileId);
  if (!info?.file_path || Number(info.file_size || 0) > 30 * 1024 * 1024) {
    throw new Error("Файл не найден или превышает лимит 30 МБ.");
  }
  const download = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${info.file_path}`, { signal: AbortSignal.timeout(12000) });
  if (!download.ok) throw new Error("Не удалось скачать исходный файл из Telegram.");
  const blob = await download.blob();
  if (blob.size > 30 * 1024 * 1024) throw new Error("Файл превышает лимит 30 МБ.");
  let storyBlob = blob;
  if (media.type === "photo") {
    try {
      const { Image } = await import("npm:imagescript@3.20.3");
      const image = await Image.decode(new Uint8Array(await blob.arrayBuffer()));
      image.cover(1080, 1920);
      let resizedBytes = await image.encodeJPEG(88);
      if (resizedBytes.byteLength > 10 * 1024 * 1024) resizedBytes = await image.encodeJPEG(72);
      if (resizedBytes.byteLength > 10 * 1024 * 1024) throw new Error("После изменения размера фото всё ещё превышает лимит 10 МБ.");
      storyBlob = new Blob([resizedBytes], { type: "image/jpeg" });
    } catch (resizeError) {
      throw new Error("Не удалось подготовить фото для Telegram Stories: " + String((resizeError as any)?.message ?? resizeError));
    }
  }
  const form = new FormData();
  form.set("business_connection_id", businessConnectionId);
  form.set("content", JSON.stringify(content));
  form.set("active_period", "86400");
  const caption = String(source.caption || "").trim();
  if (caption) form.set("caption", caption.slice(0, 2048));
  form.set("story_media", storyBlob, fileName);
  const response = await fetch(`${API}/postStory`, { method: "POST", body: form });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(String(result.description || "Telegram не принял историю."));
  return result.result;
}

async function handleBusinessChatCommand(message: any, businessConnectionId: string, connectionOverride?: any) {
  if (!admin || !businessConnectionId || message?.chat?.type !== "private" || !message?.from?.id || typeof message.text !== "string") return false;
  const text = message.text.trim();
  if (!/^[./][a-zа-яё0-9]/i.test(text)) return false;
  const [rawCommand, ...parts] = text.slice(1).split(/\s+/);
  const command = String(rawCommand ?? "").replace(/@\w+$/,"").toLowerCase();
  const args = parts;
  const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const reply = async (body: string, parseMode?: string, replyMarkup?: Record<string, unknown>) => {
    const formatted = parseMode === "HTML" || body.includes("<tg-emoji")
      ? body
      : `${tgEmoji("sparkles")} ${escapeHtml(body)}`;
    return sendBusinessReply(businessConnectionId, message.chat.id, formatted, "HTML", replyMarkup);
  };
  if (isFounderTarget(message.chat.id)) {
    await reply(`${tgEmoji("lock")} <b>Этот диалог защищён</b>\nКоманды FLAMEXBOT не применяются к владельцу проекта.`, "HTML");
    return true;
  }
  if (String(message.from.id) !== FOUNDER_TELEGRAM_ID) {
    const targetTelegramId = String(message.chat.id);
    if (await isBusinessCommandProtected(targetTelegramId)) {
      await reply(`${tgEmoji("lock")} <b>Защита от команд включена</b>\nВладелец этого аккаунта запретил применение команд FLAMEXBOT. Использовать команды на защищённом аккаунте может только Основатель проекта.`, "HTML");
      return true;
    }
  }

  if (["crop","resize","rotate","compress","round","wanted","stories","sticker"].includes(command)) {
    const source = message.reply_to_message;
    const sourceMedia = messageMedia(source);
    if (!source || sourceMedia.type !== "photo") {
      await reply("Ответь командой на фотографию. Доступны .crop, .round, .wanted, .stories, .sticker, .resize ШИРИНА ВЫСОТА, .rotate УГОЛ и .compress.");
      return true;
    }
    try {
      const info = await getTelegramFileInfo(sourceMedia.fileId);
      if (!info?.file_path || Number(info.file_size || 0) > 20 * 1024 * 1024) throw new Error("Фото отсутствует или превышает 20 МБ.");
      const download = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${info.file_path}`, { signal: AbortSignal.timeout(12000) });
      if (!download.ok) throw new Error("Не удалось скачать фото.");
      const bytes = new Uint8Array(await download.arrayBuffer());
      if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error("Размер фото превышает лимит 20 МБ.");
      const { Image } = await import("npm:imagescript@3.20.3");
      const image = await Image.decode(bytes);
      if (command === "crop" || command === "round") {
        const side = Math.min(image.width, image.height);
        image.crop(Math.floor((image.width-side)/2), Math.floor((image.height-side)/2), side, side);
        if (command === "round") image.cropCircle();
      } else if (command === "resize") {
        const width = Number(args[0]), height = Number(args[1]);
        if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 || width > 2048 || height > 2048) {
          await reply("Формат: .resize 1080 1080 (каждая сторона от 64 до 2048 px).");
          return true;
        }
        image.resize(width, height);
      } else if (command === "rotate") {
        const angle = Number(args[0] ?? 90);
        if (![90,180,270,-90,-180,-270].includes(angle)) {
          await reply("Укажи угол: .rotate 90, .rotate 180 или .rotate 270.");
          return true;
        }
        image.rotate(angle);
      }
      if (command === "sticker") {
        const owner = message.from ?? {};
        const ownerId = Number(owner.id);
        if (!Number.isSafeInteger(ownerId) || ownerId <= 0) throw new Error("Не удалось определить владельца набора.");
        const ownerUsername = String(owner.username ?? "").replace(/^@/, "").trim();
        const ownerDisplayName = [owner.first_name, owner.last_name].filter(Boolean).join(" ").trim() || "Пользователь";
        const setName = getFlamexStickerSetName(ownerId, "flamexgame");
        let expectedTitle = buildFlamexStickerSetTitle({
          username: ownerUsername,
          first_name: owner.first_name,
          last_name: owner.last_name,
        });
        const side = Math.min(image.width, image.height);
        image.crop(Math.floor((image.width-side)/2), Math.floor((image.height-side)/2), side, side).resize(512, 512);
        let stickerBytes = new Uint8Array();
        for (const colors of [256, 192, 128, 96, 64, 48, 32, 16]) {
          stickerBytes = await image.encodePNG({ colors, compression: 9, dither: "none" });
          if (stickerBytes.byteLength <= 512 * 1024) break;
        }
        if (!stickerBytes.byteLength || stickerBytes.byteLength > 512 * 1024) {
          throw new Error("Не удалось уменьшить PNG до 512 КБ. Попробуй другое фото.");
        }

        const { data: registeredPack, error: registeredPackError } = await admin.from("flamexbot_sticker_packs")
          .select("sticker_set_name,expected_title,remove_bot_attribution").eq("telegram_user_id", String(ownerId))
          .eq("sticker_set_name", setName).maybeSingle();
        if (registeredPackError) throw registeredPackError;
        if (registeredPack?.remove_bot_attribution === true) {
          expectedTitle = expectedTitle.replace(/\s*\|\s*by\s+@flamexgame$/i, "").trim();
        }

        const stickerUpload = async (method: "createNewStickerSet" | "addStickerToSet") => {
          const form = new FormData();
          form.set("user_id", String(ownerId));
          form.set("name", setName);
          form.set("sticker_file", new File([stickerBytes], "flamex-sticker.png", { type: "image/png" }));
          if (method === "createNewStickerSet") {
            form.set("title", expectedTitle);
            form.set("stickers", JSON.stringify([{ sticker: "attach://sticker_file", format: "static", emoji_list: ["✨"] }]));
          } else {
            form.set("sticker", JSON.stringify({ sticker: "attach://sticker_file", format: "static", emoji_list: ["✨"] }));
          }
          const response = await fetch(`${API}/${method}`, {
            method: "POST", body: form, signal: AbortSignal.timeout(20000),
          });
          const result = await response.json();
          if (!response.ok || !result.ok) {
            throw new Error(String(result.description || `Telegram не выполнил ${method}.`));
          }
          return result.result;
        };

        let existingSet = Boolean(registeredPack);
        if (!existingSet) {
          try {
            await telegram("getStickerSet", { name: setName });
            existingSet = true;
          } catch (lookupError) {
            const lookupMessage = String((lookupError as any)?.message ?? lookupError);
            if (!/STICKERSET_INVALID|sticker.?set.*not found/i.test(lookupMessage)) throw lookupError;
          }
        }

        if (existingSet) {
          try {
            await telegram("setStickerSetTitle", { name: setName, title: expectedTitle });
            await stickerUpload("addStickerToSet");
          } catch (packError) {
            const packMessage = String((packError as any)?.message ?? packError);
            if (!/STICKERSET_INVALID|sticker.?set.*not found/i.test(packMessage)) throw packError;
            await stickerUpload("createNewStickerSet");
          }
        } else {
          await stickerUpload("createNewStickerSet");
        }

        const now = new Date().toISOString();
        const { error: registryError } = await admin.from("flamexbot_sticker_packs").upsert({
          telegram_user_id: String(ownerId),
          owner_username: ownerUsername || null,
          owner_display_name: ownerDisplayName,
          sticker_set_name: setName,
          expected_title: expectedTitle,
          is_active: true,
          last_checked_at: now,
          last_error: null,
          updated_at: now,
        }, { onConflict: "sticker_set_name" });
        if (registryError) {
          console.error("Sticker pack registry update failed:", registryError.message);
          await reply("Стикер создан, но не удалось включить автоматическую защиту названия. Обратись в поддержку FLAMEXBOT.");
          return true;
        }

        await reply("Стикер добавлен в твой персональный набор: https://t.me/addstickers/" + setName);
        return true;
      }
      if (command === "stories") {
        if (image.width < 3 || image.height < 3) throw new Error("Фото слишком маленькое для нарезки.");
        let published = 0;
        for (let row = 0; row < 3; row++) {
          for (let col = 0; col < 3; col++) {
            const index = row * 3 + col + 1;
            const bounds = getStoryTileBounds(image.width, image.height, row, col);
            const tile = image.clone()
              .crop(bounds.x, bounds.y, bounds.width, bounds.height)
              .resize(1080, 1920);
            let bytes = await tile.encodeJPEG(88);
            if (bytes.byteLength > 10 * 1024 * 1024) bytes = await tile.encodeJPEG(72);
            if (bytes.byteLength > 10 * 1024 * 1024) {
              throw new Error("Фрагмент " + index + " превышает лимит Telegram 10 МБ даже после сжатия. Уже опубликовано: " + published + " из 9.");
            }
            const form = new FormData();
            form.set("business_connection_id", businessConnectionId);
            form.set("active_period", "86400");
            form.set("content", JSON.stringify({ type: "photo", photo: "attach://story_photo" }));
            form.set("story_photo", new File([bytes], "flamex-story-" + index + ".jpg", { type: "image/jpeg" }));
            const response = await fetch(`${API}/postStory`, { method: "POST", body: form, signal: AbortSignal.timeout(25000) });
            const data = await response.json();
            if (!response.ok || !data.ok) {
              throw new Error(String(data.description || "Telegram не принял фрагмент " + index) + ". Уже опубликовано: " + published + " из 9.");
            }
            published++;
          }
        }
        await reply("Опубликовано 9 фрагментов истории. Они складываются в одну картинку 3×3 в профиле.");
        return true;
      }
      const isRound = command === "round";
      const output = isRound ? await image.encodePNG() : await image.encodeJPEG(command === "compress" ? 65 : 88);
      if (output.byteLength > 9 * 1024 * 1024) throw new Error("Готовое изображение превышает лимит Telegram.");
      const form = new FormData();
      form.set("business_connection_id", businessConnectionId);
      form.set("chat_id", String(message.chat.id));
      if (command === "wanted") {
        const who = source.from?.username ? "@" + source.from.username : String([source.from?.first_name, source.from?.last_name].filter(Boolean).join(" ") || "НЕИЗВЕСТНЫЙ");
        form.set("caption", "<b>🚨 РОЗЫСК 🚨</b>\n" + who + "\n<b>Награда:</b> 1 000 000 печенек");
        form.set("parse_mode", "HTML");
      }
      form.set("photo", new File([output], isRound ? "flamexbot-round.png" : "flamexbot-edit.jpg", { type: isRound ? "image/png" : "image/jpeg" }));
      const sent = await fetch(`${API}/sendPhoto`, { method: "POST", body: form, signal: AbortSignal.timeout(20000) });
      const sentData = await sent.json();
      if (!sent.ok || !sentData.ok) throw new Error(String(sentData.description || "Telegram не принял обработанное фото."));
      await reply(command === "compress" ? "Фото сжато и отправлено." : command === "crop" ? "Фото обрезано по центру в квадрат." : command === "round" ? "Готово: круглое фото с прозрачным фоном." : command === "wanted" ? "Постер «Розыск» готов." : command === "rotate" ? "Фото повёрнуто." : "Размер фото изменён.");
    } catch (error) {
      await reply("Не удалось обработать фото: " + String((error as any)?.message ?? error).slice(0, 220));
    }
    return true;
  }

  if (command === "music") {
    const query = args.join(" ").trim();
    if (!query) {
      await reply("Формат: .music название песни или исполнитель. Например: .music Eminem Mockingbird");
      return true;
    }
    try {
      const endpoint = "https://api.deezer.com/search/track?q=" + encodeURIComponent(query) + "&limit=5";
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("Музыкальный каталог временно недоступен (HTTP " + response.status + ").");
      const payload = await response.json();
      const tracks = Array.isArray(payload?.data) ? payload.data : [];
      if (!tracks.length) {
        await reply("Ничего не найдено. Попробуй указать название песни и исполнителя.");
        return true;
      }
      const lines = tracks.slice(0, 5).map((track: any, index: number) => {
        const title = String(track?.title ?? "Без названия").slice(0, 120);
        const artist = String(track?.artist?.name ?? "Неизвестный исполнитель").slice(0, 100);
        const album = String(track?.album?.title ?? "").slice(0, 100);
        const page = String(track?.link ?? "");
        const preview = String(track?.preview ?? "");
        return (index + 1) + ". <b>" + escapeStickerHtml(title) + "</b> — " + escapeHtml(artist) +
          (album ? "\n   Альбом: " + escapeHtml(album) : "") +
          (preview ? "\n   <a href=\"" + escapeHtml(preview) + "\">▶ 30-секундный фрагмент</a>" : "\n   Фрагмент недоступен") +
          (page ? " · <a href=\"" + escapeHtml(page) + "\">Открыть в Deezer</a>" : "");
      });
      await reply("<b>FLAMEXBOT · поиск музыки</b>\n\n" + lines.join("\n\n") +
        "\n\n<i>Доступны официальные ссылки на каталог и короткие предпрослушивания, если они предоставлены Deezer.</i>", "HTML");
    } catch (error) {
      await reply("Не удалось выполнить поиск музыки: " + String((error as any)?.message ?? error).slice(0, 180));
    }
    return true;
  }

  if (command === "shazam") {
    const source = message.reply_to_message;
    const audioSource = getAudioCommandSource(source);
    if (!source || !audioSource) {
      await reply("Ответь командой .shazam на голосовое сообщение, MP3, M4A или аудиофайл.");
      return true;
    }
    if (!AUDD_API_TOKEN) {
      await reply("Распознавание музыки пока не настроено. Добавь AUDD_API_TOKEN в Supabase → Edge Functions → Secrets. Ключ хранится только на сервере.");
      return true;
    }
    try {
      const info = await getTelegramFileInfo(audioSource.fileId);
      if (!info?.file_path || Number(info.file_size || 0) > 10 * 1024 * 1024) {
        throw new Error("Для распознавания нужен аудиофайл размером до 10 МБ.");
      }
      const download = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + info.file_path, {
        signal: AbortSignal.timeout(20000),
      });
      if (!download.ok) throw new Error("Не удалось скачать аудио из Telegram.");
      const bytes = new Uint8Array(await download.arrayBuffer());
      if (!bytes.length || bytes.byteLength > 10 * 1024 * 1024) {
        throw new Error("Аудиофайл пустой или превышает лимит AudD 10 МБ.");
      }
      const form = new FormData();
      form.set("api_token", AUDD_API_TOKEN);
      form.set("return", "apple_music,spotify,deezer");
      form.set("file", new File([bytes], audioSource.fileName || "flamex-audio", {
        type: audioSource.mimeType || "application/octet-stream",
      }));
      const response = await fetch("https://api.audd.io/", {
        method: "POST", body: form, signal: AbortSignal.timeout(30000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.status === "error") {
        const errorCode = Number(payload?.error?.error_code || 0);
        if (errorCode === 900 || errorCode === 901) throw new Error("AudD отклонил API-токен или закончился доступный лимит. Проверь AUDD_API_TOKEN в Supabase.");
        throw new Error("Сервис распознавания временно не смог обработать аудио.");
      }
      const song = payload?.result;
      if (!song || typeof song !== "object") {
        await reply("Не удалось определить песню. Попробуй отправить фрагмент с более отчётливой музыкой.");
        return true;
      }
      const title = String(song.title || "Без названия").slice(0, 160);
      const artist = String(song.artist || "Исполнитель неизвестен").slice(0, 120);
      const album = String(song.album || "").slice(0, 120);
      const links = [
        ["Открыть трек", song.song_link],
        ["Apple Music", song.apple_music?.url || song.apple_music?.trackViewUrl],
        ["Spotify", song.spotify?.external_urls?.spotify || song.spotify?.url],
        ["Deezer", song.deezer?.link || song.deezer?.url],
      ].filter((item: any) => typeof item[1] === "string" && item[1].startsWith("https://"));
      const linkText = links.map((item: any) => '<a href="' + escapeHtml(item[1]) + '">' + escapeHtml(item[0]) + '</a>').join(" · ");
      await reply("<b>FLAMEXBOT · распознавание музыки</b>\n\n<b>" + escapeHtml(title) + "</b> — " + escapeHtml(artist) +
        (album ? "\nАльбом: " + escapeHtml(album) : "") +
        (song.release_date ? "\nДата релиза: " + escapeHtml(String(song.release_date).slice(0, 20)) : "") +
        (song.timecode ? "\nФрагмент начинается: " + escapeHtml(String(song.timecode)) : "") +
        (linkText ? "\n\n" + linkText : ""), "HTML");
    } catch (error) {
      await reply("Не удалось распознать аудио: " + String((error as any)?.message || error).slice(0, 200));
    }
    return true;
  }

  if (command === "save") {
    const telegramUserId = String(message.from.id);
    const query = args.join(" ").trim();
    try {
      if (/^remove\s+/i.test(query)) {
        const id = query.replace(/^remove\s+/i, "").trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
          await reply("Формат: .save remove ID_ЗАПИСИ. ID указан рядом с треком в списке.");
          return true;
        }
        const { error } = await admin.from("flamexbot_saved_music").delete()
          .eq("id", id).eq("telegram_user_id", telegramUserId);
        if (error) throw error;
        await reply("Трек удалён из твоей коллекции, если он принадлежал тебе.");
        return true;
      }
      if (!query) {
        const { data, error } = await admin.from("flamexbot_saved_music")
          .select("id,title,artist,album,track_url,preview_url,created_at")
          .eq("telegram_user_id", telegramUserId).order("created_at", { ascending: false }).limit(10);
        if (error) throw error;
        if (!Array.isArray(data) || !data.length) {
          await reply("Коллекция пока пуста. Добавь трек командой .save название или исполнитель.");
          return true;
        }
        const lines = data.map((track: any, index: number) => {
          const links = [
            track.preview_url ? '<a href="' + escapeHtml(track.preview_url) + '">▶ фрагмент</a>' : "",
            track.track_url ? '<a href="' + escapeHtml(track.track_url) + '">открыть</a>' : "",
          ].filter(Boolean).join(" · ");
          return (index + 1) + ". <b>" + escapeHtml(track.title) + "</b> — " + escapeHtml(track.artist) +
            (track.album ? "\n   Альбом: " + escapeHtml(track.album) : "") +
            (links ? "\n   " + links : "") + "\n   <code>" + escapeHtml(track.id) + "</code>";
        });
        await reply("<b>FLAMEXBOT · твоя музыкальная коллекция</b>\n\n" + lines.join("\n\n") +
          "\n\nУдалить: <code>.save remove ID</code>", "HTML");
        return true;
      }
      if (query.length < 2 || query.length > 120) {
        await reply("Запрос должен содержать от 2 до 120 символов.");
        return true;
      }
      const response = await fetch("https://api.deezer.com/search/track?" + new URLSearchParams({ q: query, limit: "1" }), {
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error("Музыкальный каталог временно недоступен.");
      const payload = await response.json();
      const track = Array.isArray(payload?.data) ? payload.data[0] : null;
      if (!track?.id) {
        await reply("Не нашёл трек для сохранения. Уточни название или исполнителя.");
        return true;
      }
      const row = {
        telegram_user_id: telegramUserId,
        track_id: String(track.id),
        title: String(track.title || "Без названия").slice(0, 200),
        artist: String(track.artist?.name || "Неизвестный исполнитель").slice(0, 160),
        album: String(track.album?.title || "").slice(0, 200),
        track_url: typeof track.link === "string" && track.link.startsWith("https://") ? track.link : "",
        preview_url: typeof track.preview === "string" && track.preview.startsWith("https://") ? track.preview : "",
        artwork_url: typeof (track.album?.cover_medium || track.album?.cover) === "string" ? String(track.album.cover_medium || track.album.cover).replace(/^http:/, "https:") : "",
        source: "Deezer",
      };
      const { error } = await admin.from("flamexbot_saved_music").upsert(row, { onConflict: "telegram_user_id,track_id" });
      if (error) throw error;
      await reply("Сохранил в твою коллекцию: <b>" + escapeHtml(row.title) + "</b> — " + escapeHtml(row.artist) +
        (row.preview_url ? '\n<a href="' + escapeHtml(row.preview_url) + '">▶ Прослушать фрагмент</a>' : ""), "HTML");
    } catch (error) {
      await reply("Не удалось обработать музыкальную коллекцию: " + String((error as any)?.message || error).slice(0, 180));
    }
    return true;
  }

  if (command === "sounds") {
    const query = args.join(" ").trim();
    const encoded = encodeURIComponent(query);
    const suffix = query ? "?q=" + encoded : "";
    const pixabay = "https://pixabay.com/sound-effects/search/" + (query ? encoded + "/" : "");
    const freesound = "https://freesound.org/search/" + suffix;
    const mixkit = "https://mixkit.co/free-sound-effects/" + (query ? "?q=" + encoded : "");
    await reply("<b>FLAMEXBOT · каталог звуков</b>\n\n" +
      (query ? "Поиск: <b>" + escapeHtml(query) + "</b>\n\n" : "") +
      '<a href="' + pixabay + '">Pixabay Sounds</a> — эффекты, атмосфера и короткие звуки\n' +
      '<a href="' + mixkit + '">Mixkit</a> — звуки для видео и интерфейсов\n' +
      '<a href="' + freesound + '">Freesound</a> — большая пользовательская библиотека\n\n' +
      "<i>Перед использованием проверяй лицензию конкретной записи. Команда открывает каталоги, а не скачивает защищённые треки.</i>", "HTML");
    return true;
  }

  if (command === "fast" || command === "volume") {
    const source = message.reply_to_message;
    const audioSource = getAudioCommandSource(source);
    if (!source || !audioSource) {
      await reply("Ответь командой на голосовое OGG/Opus. .fast [1.1–2.0] ускоряет воспроизведение, .volume [10–300] меняет громкость в процентах.");
      return true;
    }
    const extension = String(audioSource.extension || "").toLowerCase();
    const isOpusSource = audioSource.kind === "voice" || ["ogg", "oga"].includes(extension) ||
      audioSource.mimeType.includes("opus") || audioSource.mimeType === "audio/ogg";
    if (!isOpusSource) {
      await reply("Для реальной обработки сейчас поддерживается голосовое OGG/Opus. MP3/M4A можно отправить как аудио через .audio/.voice, но не изменять скорость/громкость этим обработчиком.");
      return true;
    }
    const requested = Number(args[0] || (command === "fast" ? "1.25" : "150"));
    const speed = command === "fast" ? requested : 1;
    const gain = command === "volume" ? requested / 100 : 1;
    if (command === "fast" && (!Number.isFinite(speed) || speed < 1.1 || speed > 2)) {
      await reply("Укажи скорость от 1.1 до 2.0. Например: .fast 1.5");
      return true;
    }
    if (command === "volume" && (!Number.isFinite(requested) || requested < 10 || requested > 300)) {
      await reply("Укажи громкость от 10 до 300 процентов. Например: .volume 180");
      return true;
    }
    try {
      const info = await getTelegramFileInfo(audioSource.fileId);
      if (!info?.file_path || Number(info.file_size || 0) > 20 * 1024 * 1024) {
        throw new Error("Файл отсутствует или превышает лимит 20 МБ.");
      }
      const download = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + info.file_path, {
        signal: AbortSignal.timeout(20000),
      });
      if (!download.ok) throw new Error("Не удалось скачать исходное голосовое сообщение.");
      const inputBytes = new Uint8Array(await download.arrayBuffer());
      if (!inputBytes.length || inputBytes.length > 20 * 1024 * 1024) throw new Error("Файл пустой или превышает лимит 20 МБ.");
      const { processOpusToMp3 } = await import("./audio-convert.js");
      const outputBytes = await processOpusToMp3(inputBytes, { speed, gain });
      const form = new FormData();
      form.set("business_connection_id", businessConnectionId);
      form.set("chat_id", String(message.chat.id));
      form.set("audio", new File([outputBytes], command === "fast" ? "flamex-fast.mp3" : "flamex-volume.mp3", { type: "audio/mpeg" }));
      form.set("title", command === "fast" ? "FLAMEXBOT · x" + speed : "FLAMEXBOT · volume " + requested + "%");
      form.set("caption", command === "fast" ? "Скорость воспроизведения: " + speed + "×" : "Громкость: " + requested + "%");
      const sent = await fetch(API + "/sendAudio", { method: "POST", body: form, signal: AbortSignal.timeout(40000) });
      const sentData = await sent.json();
      if (!sent.ok || !sentData.ok) throw new Error(String(sentData.description || "Telegram не принял обработанное аудио."));
      await reply(command === "fast" ? "Готово: аудио ускорено до " + speed + "× и перекодировано в MP3." : "Готово: громкость аудио изменена до " + requested + "% и файл перекодирован в MP3.");
    } catch (error) {
      await reply("Не удалось обработать аудио: " + String((error as any)?.message || error).slice(0, 180));
    }
    return true;
  }

  if (command === "audio" || command === "voice") {
    const source = message.reply_to_message;
    if (!source) {
      await reply("Ответь на аудиотрек, голосовое или аудиофайл командой ." + command + ".");
      return true;
    }
    const audioSource = getAudioCommandSource(source);
    if (!audioSource) {
      await reply("Поддерживаются MP3/M4A и голосовые OGG/Opus. Видео и другие документы не подходят.");
      return true;
    }
    const extension = String(audioSource.extension || "").toLowerCase();
    const isOpusSource = audioSource.kind === "voice" ||
      ["ogg", "oga"].includes(extension) ||
      audioSource.mimeType.includes("opus") ||
      audioSource.mimeType === "audio/ogg";
    if (command === "audio" && !isOpusSource && !["mp3", "m4a"].includes(extension)) {
      await reply("Для музыкального аудио нужен MP3 или M4A. Голосовые OGG/Opus я конвертирую автоматически.");
      return true;
    }
    if (command === "voice" && !["mp3", "m4a", "ogg", "oga"].includes(extension)) {
      await reply("Для голосового поддерживаются OGG/Opus, MP3 или M4A.");
      return true;
    }
    try {
      const shouldConvertOpus = command === "audio" && isOpusSource;
      const method = command === "audio" ? "sendAudio" : "sendVoice";
      const field = command === "audio" ? "audio" : "voice";
      const caption = String(source.caption || "").slice(0, 1024);
      const shouldUpload = shouldConvertOpus ||
        (command === "voice" && audioSource.kind !== "voice") ||
        (command === "audio" && audioSource.kind === "document");
      if (!shouldUpload) {
        await telegram(method, {
          business_connection_id: businessConnectionId,
          chat_id: message.chat.id,
          [field]: audioSource.fileId,
          ...(caption ? { caption } : {}),
        });
      } else {
        const fileInfo = await getTelegramFileInfo(audioSource.fileId);
        if (!fileInfo?.file_path || Number(fileInfo.file_size || 0) > 20 * 1024 * 1024) {
          throw new Error("Файл отсутствует или превышает лимит загрузки Telegram 20 МБ.");
        }
        const download = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + fileInfo.file_path, {
          signal: AbortSignal.timeout(20000),
        });
        if (!download.ok) throw new Error("Не удалось скачать исходный аудиофайл из Telegram.");
        const inputBytes = new Uint8Array(await download.arrayBuffer());
        if (!inputBytes.byteLength || inputBytes.byteLength > 20 * 1024 * 1024) {
          throw new Error("Аудиофайл пустой или превышает лимит 20 МБ.");
        }
        let outputBytes = inputBytes;
        let outputName = audioSource.fileName.replace(/[^\p{L}\p{N}._-]/gu, "_").slice(0, 120) || "flamex-audio";
        let mimeType = audioSource.mimeType;
        if (shouldConvertOpus) {
          const { convertOpusToMp3 } = await import("./audio-convert.js");
          outputBytes = await convertOpusToMp3(inputBytes);
          outputName = outputName.replace(/\.[^.]+$/, "") + ".mp3";
          mimeType = "audio/mpeg";
        }
        if (command === "audio" && !shouldConvertOpus && !["mp3", "m4a"].includes(extension)) {
          throw new Error("Telegram принимает как музыкальный трек только MP3 или M4A.");
        }
        const form = new FormData();
        form.set("business_connection_id", businessConnectionId);
        form.set("chat_id", String(message.chat.id));
        form.set(field, new File([outputBytes], outputName, { type: mimeType }));
        if (caption) form.set("caption", caption);
        if (command === "audio") {
          form.set("title", outputName.replace(/\.[^.]+$/, "").slice(0, 64));
        }
        const response = await fetch(API + "/" + method, {
          method: "POST", body: form, signal: AbortSignal.timeout(40000),
        });
        const result = await response.json();
        if (!response.ok || !result.ok) {
          throw new Error(String(result.description || "Telegram не принял аудиофайл."));
        }
      }
      await reply(command === "audio" ? "Голосовое преобразовано в MP3 и отправлено как аудиотрек." : "Отправлено как голосовое сообщение.");
    } catch (error) {
      await reply("Не удалось обработать аудио: " + String((error as any)?.message || error).slice(0, 180));
    }
    return true;
  }

  if (command === "font") {
    const input = text.slice(text.indexOf(rawCommand) + rawCommand.length).trim();
    if (!input) { await reply("Напиши текст после команды: .font Привет, мир!"); return true; }
    const converted = convertFlamexFont(input);
    const formatted = /[А-Яа-яЁё]/.test(converted)
      ? "<b>" + escapeHtml(converted) + "</b>"
      : escapeHtml(converted);
    await reply(formatted, "HTML");
    return true;
  }

  if (command === "ping") {
    await reply(`${tgEmoji("success")} <b>PONG!</b>\nBusiness-команды получены. Текущий диалог определён, обработчик отвечает.`, "HTML");
    return true;
  }

  if (command === "help" || command === "inf" || command === "commands") {
    await reply(`${tgEmoji("sparkles")} <b>FLAMEXBOT · команды</b>

<b>Основные</b>
<code>.ping</code> — проверить связь
<code>.mute</code> — включить/выключить мут
<code>.afk причина</code> — автоответ при отсутствии
<code>.autoread</code> / <code>.autotyping</code> — статусы
<code>.monitor</code> / <code>.stopmonitor</code> — журнал активности
<code>.monitorlog</code> — показать журнал

<b>Интерактивные сообщения</b>
<code>.poll вопрос | да | нет</code> — нативный опрос
<code>.checklist список | задача 1 | задача 2</code> — общий чек-лист
<code>.location широта долгота</code> — точка на карте
<code>.venue широта долгота | место | адрес</code> — карточка места
<code>.contact телефон | имя | фамилия</code> — отправить контакт
<code>.pin</code> — закрепить сообщение (ответом)
<code>.unpin</code> — открепить сообщение (ответом)
<code>.dice 🎯</code> — анимированный кубик (🎲 🎯 🏀 ⚽ 🎳 🎰)

<b>Медиа</b>
<code>.sticker</code> — стикер из фото
<code>.stories</code> — история 3×3
<code>.wanted</code> — постер «Розыск»
<code>.audio</code> / <code>.voice</code> — формат аудио
<code>.shazam</code> — распознать песню из аудио
<code>.fast 1.5</code> / <code>.volume 150</code> — изменить скорость и громкость голосового
<code>.music</code> / <code>.sounds</code> / <code>.save</code> — музыка, звуки и коллекция
<code>.crop</code> / <code>.round</code> / <code>.compress</code> — обработка фото

<b>Оформление и утилиты</b>
<code>.font текст</code> / <code>.bold текст</code> / <code>.dumb текст</code>
<code>.qr текст</code> / <code>.calc выражение</code>
<code>.id</code> / <code>.chatid</code> / <code>.date</code>
<code>.upper</code> / <code>.lower</code> / <code>.reverse</code>

<b>Подписка</b>
<code>/premium</code> — купить или продлить Premium

Отправляй команды прямо в Business-переписке. Полный каталог команд и условия доступа доступны в Mini App → «Команды».`, "HTML");
    return true;
  }
  let profile = connectionOverride?.profile_id
    ? { id: connectionOverride.profile_id, telegram_id: String(connectionOverride.telegram_user_id ?? message.from.id) }
    : null;
  if (!profile) {
    const { data, error } = await admin.from("profiles")
      .select("id,telegram_id").eq("telegram_id", String(message.from.id)).maybeSingle();
    if (error) throw error;
    profile = data;
  }
  if (!profile) { await reply("Сначала открой FLAMEXBOT и войди через Telegram."); return true; }

  // Lazily resolve the current Business chat once and reuse it across chat-scoped commands.
  let currentBusinessChatPromise: Promise<any> | null = null;
  const getCurrentBusinessChat = async () => {
    if (!currentBusinessChatPromise) {
      currentBusinessChatPromise = (async () => {
        const { data, error } = await admin.from("flamexbot_business_chats")
          .select("id,telegram_chat_id,telegram_user_id,business_connection_id,username,first_name,last_name,photo_url")
          .eq("profile_id", profile.id)
          .eq("telegram_chat_id", String(message.chat.id))
          .eq("business_connection_id", businessConnectionId)
          .maybeSingle();
        if (error) throw error;
        return data;
      })();
    }
    return currentBusinessChatPromise;
  };

  const adminCommands = new Set(["adminhelp","admhelp","stats","botstats","user","userinfo","grantpremium","givepremium","revokepremium","delpremium","banuser","unbanuser","addadmin","deladmin","admins","audit","broadcast","setperm","myrights"]);
  if (adminCommands.has(command)) {
    const actorTelegramId = String(message.from.id);
    const isFounder = actorTelegramId === FOUNDER_TELEGRAM_ID;
    let staffRole: string | null = null;
    let staffPermissions: Record<string, boolean> = {};
    if (!isFounder) {
      const { data: staff, error: staffError } = await admin.from("flamexbot_admin_roles").select("role,permissions").eq("telegram_id", actorTelegramId).maybeSingle();
      if (staffError) throw staffError;
      staffRole = staff?.role || null;
      staffPermissions = (staff?.permissions && typeof staff.permissions === "object" ? staff.permissions : {}) as Record<string, boolean>;
    }
    if (!isFounder && !staffRole) {
      await reply(tgEmoji("lock")+" <b>Доступ запрещён</b>\nКоманды доступны только персоналу FLAMEXBOT.", "HTML");
      return true;
    }
    const founderOnly = ["grantpremium","givepremium","revokepremium","delpremium","addadmin","deladmin","broadcast","setperm"];
    if (!isFounder && founderOnly.includes(command)) {
      await reply(tgEmoji("lock")+" Эта команда доступна только Основателю.");
      return true;
    }
    const roleDefaults: Record<string,string[]> = {
      moderator: ["user_lookup"],
      admin: ["user_lookup","view_stats","manage_bans","view_audit"],
      senior_admin: ["user_lookup","view_stats","manage_bans","view_audit","manage_staff"]
    };
    const hasPermission = (permission: string) => isFounder || (staffPermissions[permission] !== undefined ? staffPermissions[permission] === true : (roleDefaults[staffRole||""]||[]).includes(permission));
    const permissionByCommand: Record<string,string> = {stats:"view_stats",botstats:"view_stats",user:"user_lookup",userinfo:"user_lookup",banuser:"manage_bans",unbanuser:"manage_bans",audit:"view_audit",admins:"manage_staff"};
    if (command === "myrights") {
      const all = ["user_lookup","view_stats","manage_bans","view_audit","manage_staff"];
      await reply(tgEmoji("lock")+" <b>Твои права</b>\nРоль: <b>"+(isFounder?"founder":escapeHtml(staffRole||"staff"))+"</b>\n"+
        all.map(p=>(hasPermission(p)?"✅ ":"❌ ")+escapeHtml(p)).join("\n"),"HTML");
      return true;
    }
    const neededPermission = permissionByCommand[command];
    if (neededPermission && !hasPermission(neededPermission)) {
      await reply(tgEmoji("lock")+" Недостаточно прав. Требуется разрешение: <code>"+neededPermission+"</code>","HTML");
      return true;
    }
    const writeAdminAudit = async (action: string, targetTelegramId: string | null = null, details: Record<string, unknown> = {}) => {
      const { error } = await admin.from("flamexbot_admin_audit").insert({ actor_telegram_id: actorTelegramId, action, target_telegram_id: targetTelegramId, details });
      if (error) console.error("admin audit insert failed", error);
    };
    if (command === "adminhelp" || command === "admhelp") {
      await reply(tgEmoji("lock")+" <b>FLAMEXBOT · команды Основателя</b>\n\n"+
        "<code>.stats</code> — статистика пользователей и Premium\n"+
        "<code>.user TELEGRAM_ID</code> — информация об аккаунте\n"+
        "<code>.grantpremium TELEGRAM_ID ДНИ</code> — выдать Premium на указанное число дней\n"+
        "<code>.revokepremium TELEGRAM_ID</code> — снять Premium\n"+
        "<code>.banuser TELEGRAM_ID причина</code> — заблокировать аккаунт FLAMEXBOT\n"+
        "<code>.unbanuser TELEGRAM_ID</code> — снять блокировку\n"+
        "<code>.addadmin ID admin|moderator</code> — назначить персонал\n"+
        "<code>.deladmin ID</code> — снять роль персонала\n"+
        "<code>.admins</code> — список персонала\n"+
        "<code>.audit</code> — последние действия администрации\n"+
        "<code>.broadcast текст</code> — рассылка пользователям (только Основатель)\n"+
        "<code>.setperm ID permission on|off</code> — настроить право сотрудника\n"+
        "<code>.myrights</code> — посмотреть свои права\n\n"+
        "Основатель управляет ролями и рассылкой; администраторы и модераторы имеют ограниченные права.", "HTML");
      return true;
    }
    if (command === "stats" || command === "botstats") {
      const [users,banned,subs] = await Promise.all([
        admin.from("profiles").select("id",{count:"exact",head:true}),
        admin.from("profiles").select("id",{count:"exact",head:true}).eq("is_banned",true),
        admin.from("user_subscriptions").select("user_id",{count:"exact",head:true}).in("plan",["premium","founder"])
      ]);
      if(users.error||banned.error||subs.error) throw users.error||banned.error||subs.error;
      await writeAdminAudit("view_stats");
      await reply(tgEmoji("diamond")+" <b>Статистика FLAMEXBOT</b>\n\n"+
        "Всего аккаунтов: <b>"+(users.count??0)+"</b>\n"+
        "Заблокировано: <b>"+(banned.count??0)+"</b>\n"+
        "Подписок Premium/Founder: <b>"+(subs.count??0)+"</b>", "HTML");
      return true;
    }

    if (command === "setperm") {
      const id=String(args[0]||"");
      const permission=String(args[1]||"");
      const value=String(args[2]||"").toLowerCase();
      const allowed=["user_lookup","view_stats","manage_bans","view_audit","manage_staff"];
      if(!/^\d{5,20}$/.test(id)||id===FOUNDER_TELEGRAM_ID||!allowed.includes(permission)||!["on","off"].includes(value)){
        await reply("Формат: <code>.setperm ID user_lookup|view_stats|manage_bans|view_audit|manage_staff on|off</code>","HTML");return true;
      }
      const {data:staff,error}=await admin.from("flamexbot_admin_roles").select("permissions").eq("telegram_id",id).maybeSingle();
      if(error)throw error;
      if(!staff){await reply("Сотрудник не найден. Сначала назначь его через .addadmin.");return true;}
      const updated={...(staff.permissions||{}),[permission]:value==="on"};
      const {error:updateError}=await admin.from("flamexbot_admin_roles").update({permissions:updated}).eq("telegram_id",id);
      if(updateError)throw updateError;
      await writeAdminAudit("set_staff_permission",id,{permission,enabled:value==="on"});
      await reply(tgEmoji("success")+" Право <code>"+permission+"</code> для <code>"+id+"</code>: <b>"+(value==="on"?"включено":"выключено")+"</b>.","HTML");
      return true;
    }
    if (command === "admins") {
      const { data: staffList, error } = await admin.from("flamexbot_admin_roles").select("telegram_id,role,created_at").order("created_at",{ascending:false}).limit(100);
      if (error) throw error;
      const lines = (staffList||[]).map((x:any)=>"<code>"+escapeHtml(x.telegram_id)+"</code> — <b>"+escapeHtml(x.role)+"</b>");
      await reply(tgEmoji("user")+" <b>Персонал FLAMEXBOT</b>\n"+(lines.length?lines.join("\n"):"Список пока пуст."), "HTML");
      await writeAdminAudit("list_staff");
      return true;
    }
    if (command === "addadmin") {
      const id=String(args[0]||"");
      const role=String(args[1]||"moderator").toLowerCase();
      if (!/^\\d{5,20}$/.test(id) || !["admin","moderator","senior_admin"].includes(role)) {
        await reply("Формат: <code>.addadmin TELEGRAM_ID admin|moderator|senior_admin</code>","HTML"); return true;
      }
      if (id===FOUNDER_TELEGRAM_ID) { await reply("Основатель уже имеет максимальные права."); return true; }
      const {error}=await admin.from("flamexbot_admin_roles").upsert({telegram_id:id,role,granted_by:actorTelegramId},{onConflict:"telegram_id"});
      if(error)throw error;
      await writeAdminAudit("grant_staff_role",id,{role});
      await reply(tgEmoji("success")+" Пользователю <code>"+escapeHtml(id)+"</code> назначена роль <b>"+role+"</b>.","HTML");
      return true;
    }
    if (command === "deladmin") {
      const id=String(args[0]||"");
      if (!/^\\d{5,20}$/.test(id) || id===FOUNDER_TELEGRAM_ID) { await reply("Укажи корректный Telegram ID персонала."); return true; }
      const {data:removed,error}=await admin.from("flamexbot_admin_roles").delete().eq("telegram_id",id).select("telegram_id");
      if(error)throw error;
      await writeAdminAudit("revoke_staff_role",id);
      await reply(removed?.length?"Роль персонала снята с <code>"+escapeHtml(id)+"</code>.":"Этот пользователь не был в персонале.","HTML");
      return true;
    }
    if (command === "audit") {
      const {data:logs,error}=await admin.from("flamexbot_admin_audit").select("actor_telegram_id,action,target_telegram_id,created_at").order("created_at",{ascending:false}).limit(12);
      if(error)throw error;
      const lines=(logs||[]).map((x:any)=>"<code>"+escapeHtml(x.actor_telegram_id)+"</code> · <b>"+escapeHtml(x.action)+"</b>"+(x.target_telegram_id?" → <code>"+escapeHtml(x.target_telegram_id)+"</code>":"")+"\n<small>"+escapeHtml(new Date(x.created_at).toLocaleString("ru-RU"))+"</small>");
      await reply(tgEmoji("diamond")+" <b>Журнал администрации</b>\n"+(lines.length?lines.join("\n\n"):"Записей пока нет."),"HTML");
      await writeAdminAudit("view_audit");
      return true;
    }
    if (command === "broadcast") {
      const body=args.join(" ").trim();
      if(!body){await reply("Формат: <code>.broadcast Текст рассылки</code>","HTML");return true;}
      if(body.length>3500){await reply("Сообщение слишком длинное (максимум 3500 символов).");return true;}
      const {data:recipients,error}=await admin.from("profiles").select("telegram_id").not("telegram_id","is",null).limit(5000);
      if(error)throw error;
      let sent=0,failed=0;
      for(const recipient of recipients||[]){
        const id=String(recipient.telegram_id||"");
        if(!/^\\d{5,20}$/.test(id))continue;
        try{await telegram("sendMessage",{chat_id:id,text:tgEmoji("users")+" <b>FLAMEXBOT · Объявление</b>\n\n"+escapeHtml(body),parse_mode:"HTML",disable_web_page_preview:true});sent++;}
        catch(e){failed++;console.error("broadcast delivery failed",id,e);}
      }
      await writeAdminAudit("broadcast",null,{sent,failed,requested:(recipients||[]).length});
      await reply(tgEmoji("success")+" Рассылка завершена.\nДоставлено: <b>"+sent+"</b>\nОшибок: <b>"+failed+"</b>","HTML");
      return true;
    }
    const targetId=String(args[0]||"").replace(/^@/,"");
    if (!/^\d{5,20}$/.test(targetId)) {
      await reply("Укажи Telegram ID числом. Пример: <code>.user 123456789</code>", "HTML");
      return true;
    }
    const {data:target,error:targetError}=await admin.from("profiles")
      .select("id,telegram_id,telegram_username,display_name,is_banned,ban_reason,created_at")
      .eq("telegram_id",targetId).maybeSingle();
    if(targetError)throw targetError;
    if(!target){await reply("Аккаунт с таким Telegram ID не найден.");return true;}
    if(targetId===FOUNDER_TELEGRAM_ID && ["grantpremium","givepremium","revokepremium","delpremium","banuser","unbanuser"].includes(command)){
      await reply("Защищённый аккаунт Основателя нельзя изменять этими командами.");
      return true;
    }
    if(command==="user"||command==="userinfo"){
      const {data:sub,error:subError}=await admin.from("user_subscriptions").select("plan,expires_at")
        .eq("user_id",target.id).maybeSingle();
      if(subError)throw subError;
      const active=!sub?.expires_at||new Date(sub.expires_at).getTime()>Date.now();
      await reply(tgEmoji("user")+" <b>Информация об аккаунте</b>\n"+
        "ID: <code>"+escapeHtml(target.telegram_id)+"</code>\n"+
        "Username: "+(target.telegram_username?"@"+escapeHtml(target.telegram_username):"не указан")+"\n"+
        "Имя: "+escapeHtml(target.display_name||"не указано")+"\n"+
        "Тариф: <b>"+escapeHtml(sub?.plan||"free")+"</b>"+(sub?.expires_at?" до "+escapeHtml(new Date(sub.expires_at).toLocaleString("ru-RU")):"")+"\n"+
        "Статус: <b>"+(target.is_banned?"заблокирован":"активен")+"</b>"+(target.ban_reason?"\nПричина: "+escapeHtml(target.ban_reason):""), "HTML");
      return true;
    }
    if(command==="grantpremium"||command==="givepremium"){
      const days=Number(args[1]);
      if(!Number.isInteger(days)||days<1||days>3650){await reply("Формат: <code>.grantpremium TELEGRAM_ID ДНИ</code> (1–3650)", "HTML");return true;}
      const expiresAt=new Date(Date.now()+days*86400000).toISOString();
      const {error:grantError}=await admin.from("user_subscriptions").upsert({
        user_id:target.id,plan:"premium",starts_at:new Date().toISOString(),expires_at:expiresAt,granted_by:profile.id,updated_at:new Date().toISOString()
      },{onConflict:"user_id"});
      if(grantError)throw grantError;
      await writeAdminAudit("grant_premium",targetId,{days});
      await reply(tgEmoji("success")+" Premium выдан пользователю <code>"+escapeHtml(targetId)+"</code> на <b>"+days+" дн.</b>\nДо: <code>"+escapeHtml(expiresAt)+"</code>", "HTML");
      return true;
    }
    if(command==="revokepremium"||command==="delpremium"){
      const {error:revokeError}=await admin.from("user_subscriptions").delete().eq("user_id",target.id);
      if(revokeError)throw revokeError;
      await writeAdminAudit("revoke_premium",targetId);
      await reply(tgEmoji("success")+" Подписка пользователя <code>"+escapeHtml(targetId)+"</code> снята. Теперь тариф FREE.", "HTML");
      return true;
    }
    if(command==="banuser"){
      const reason=args.slice(1).join(" ").trim().slice(0,500)||"Нарушение правил FLAMEXBOT";
      if(targetId===FOUNDER_TELEGRAM_ID){await reply("Основателя нельзя заблокировать этой командой.");return true;}
      const {error:banError}=await admin.from("profiles").update({is_banned:true,ban_reason:reason,banned_at:new Date().toISOString(),banned_by:profile.id}).eq("id",target.id);
      if(banError)throw banError;
      await writeAdminAudit("ban_user",targetId,{reason});
      await reply(tgEmoji("success")+" Аккаунт <code>"+escapeHtml(targetId)+"</code> заблокирован.\nПричина: "+escapeHtml(reason), "HTML");
      return true;
    }
    if(command==="unbanuser"){
      const {error:unbanError}=await admin.from("profiles").update({is_banned:false,ban_reason:null,banned_at:null,banned_by:null}).eq("id",target.id);
      if(unbanError)throw unbanError;
      await writeAdminAudit("unban_user",targetId);
      await reply(tgEmoji("success")+" Блокировка аккаунта <code>"+escapeHtml(targetId)+"</code> снята.", "HTML");
      return true;
    }
  }

  let warnChatId: string | null = null;
  if(command==="warn"){
    const {data:warnChat,error:warnChatError}=await admin.from("flamexbot_business_chats")
      .select("id").eq("profile_id",profile.id).eq("telegram_chat_id",String(message.chat.id))
      .eq("business_connection_id",businessConnectionId).maybeSingle();
    if(warnChatError)throw warnChatError;
    if(!warnChat){await reply("Не удалось определить текущий Business-диалог.");return true;}
    warnChatId=warnChat.id;
  }
  if (command === "advertising") {
    const {data:existingCode,error:codeError}=await admin.from("flamexbot_referral_codes").select("code").eq("user_id",profile.id).maybeSingle();
    if(codeError)throw codeError;
    let referralCode=existingCode?.code;
    if(!referralCode){
      const generated=crypto.randomUUID().replace(/-/g,"").slice(0,10).toUpperCase();
      const {error:insertError}=await admin.from("flamexbot_referral_codes").upsert({user_id:profile.id,code:generated},{onConflict:"user_id",ignoreDuplicates:true});
      if(insertError)throw insertError;
      const {data:created,error:createdError}=await admin.from("flamexbot_referral_codes").select("code").eq("user_id",profile.id).single();
      if(createdError)throw createdError;
      referralCode=created.code;
    }
    const referralLink=`https://t.me/Flamexgame?start=ref_${referralCode}`;
    await reply(`Я использую @Flamexgame, и я очень рад его использовать. Используй мою реферальную ссылку и получи premium на 3 дня бесплатно!\n\n${referralLink}`);
    return true;
  }
  if (command === "history") {
    const progress = await sendBusinessReply(businessConnectionId, message.chat.id,
      tgEmoji("upload") + " <b>FLAMEXBOT · публикация истории</b>\n\nПроверяю медиа и подготавливаю вертикальный формат…", "HTML");
    try {
      const story = await postBusinessStoryFromReply(message, businessConnectionId, connectionOverride);
      await telegram("editMessageText", {
        business_connection_id: businessConnectionId, chat_id: message.chat.id, message_id: progress.message_id,
        text: tgEmoji("success") + " <b>История опубликована</b>\n\nID: <code>" + escapeHtml(String(story?.id ?? "—")) + "</code>",
        parse_mode: "HTML",
      });
    } catch (error) {
      const reason = String((error as any)?.message ?? error);
      await telegram("editMessageText", {
        business_connection_id: businessConnectionId, chat_id: message.chat.id, message_id: progress.message_id,
        text: tgEmoji("warning") + " <b>Не удалось опубликовать историю</b>\n\n" + escapeStickerHtml(reason),
        parse_mode: "HTML",
      });
    }
    return true;
  }
  if(command==="clone"){
    const source=message.reply_to_message;
    if(!source||String(source.from?.id??"")===String(message.from.id)){
      await reply("Ответь командой .clone на сообщение собеседника, которое нужно скопировать.");
      return true;
    }
    const sourceMedia=messageMedia(source);
    const sourceText=String(source.text??source.caption??"").trim();
    const attribution="📋 Копия сообщения собеседника:\n";
    if(sourceMedia.fileId){
      const methods:Record<string,{method:string;field:string}>={photo:{method:"sendPhoto",field:"photo"},video:{method:"sendVideo",field:"video"},animation:{method:"sendAnimation",field:"animation"},document:{method:"sendDocument",field:"document"},audio:{method:"sendAudio",field:"audio"},voice:{method:"sendVoice",field:"voice"}};
      const selected=methods[sourceMedia.type];
      if(!selected){await reply("Этот тип медиа пока нельзя скопировать.");return true;}
      const payload:Record<string,unknown>={business_connection_id:businessConnectionId,chat_id:message.chat.id,[selected.field]:sourceMedia.fileId};
      if(sourceText)payload.caption=(attribution+sourceText).slice(0,1024);
      await telegram(selected.method,payload);
      if(!sourceText)await reply("📋 Копия медиа собеседника.");
    }else if(sourceText){
      await telegram("sendMessage",{business_connection_id:businessConnectionId,chat_id:message.chat.id,text:attribution+sourceText});
    }else{
      await reply("В сообщении нет текста или поддерживаемого медиа для копирования.");
    }
    return true;
  }
  if(command==="panic"){
    const {data:panicChat,error:panicChatError}=await admin.from("flamexbot_business_chats").select("id").eq("profile_id",profile.id).eq("telegram_chat_id",String(message.chat.id)).eq("business_connection_id",businessConnectionId).maybeSingle();
    if(panicChatError)throw panicChatError;
    if(!panicChat){await reply("Не удалось определить текущий диалог.");return true;}
    if(connectionOverride?.rights?.can_delete_all_messages!==true){
      await reply("Для удаления переписки у обоих Telegram Business должен выдать право «Удалять все сообщения».");
      return true;
    }
    await reply("⚠️ <b>Удалить переписку у обоих?</b>\nБудут удалены доступные Telegram сообщения за последние 48 часов. Это действие нельзя отменить.", "HTML", {
      inline_keyboard:[[{text:"🗑 Да, удалить переписку",callback_data:`fb:panic_yes:${panicChat.id}`}],[{text:"Отмена",callback_data:`fb:panic_no:${panicChat.id}`}]]
    });
    return true;
  }
  if(command==="warn"){
    const {data:currentWarn,error:currentWarnError}=await admin.from("flamexbot_business_chat_settings")
      .select("warn_enabled,warn_threshold").eq("profile_id",profile.id).eq("business_chat_id",warnChatId).maybeSingle();
    if(currentWarnError)throw currentWarnError;
    const hasArg=args[0]!=null&&String(args[0]).trim()!=="";
    const threshold=hasArg?Number(args[0]):Number(currentWarn?.warn_threshold||0);
    if(!hasArg&&!currentWarn?.warn_enabled){
      await reply("Формат: .warn N — включить автомут после 2–100 сообщений. Повтори .warn с тем же числом или отправь .warn ещё раз без числа, чтобы выключить.");
      return true;
    }
    if(hasArg&&(!Number.isInteger(threshold)||threshold<2||threshold>100)){
      await reply("Формат: .warn N — допустимо от 2 до 100. Например: .warn 5");
      return true;
    }
    const enabled=!(Boolean(currentWarn?.warn_enabled)&&(!hasArg||Number(currentWarn?.warn_threshold)===threshold));
    if(enabled&&connectionOverride?.rights?.can_delete_all_messages!==true){
      await reply("Для автомутa Telegram Business должен выдать право «Удалять все сообщения».");
      return true;
    }
    const {error:warnError}=await admin.from("flamexbot_business_chat_settings").upsert({
      profile_id:profile.id,business_chat_id:warnChatId,warn_enabled:enabled,
      warn_threshold:enabled?threshold:0,warn_count:0,updated_at:new Date().toISOString()
    },{onConflict:"profile_id,business_chat_id"});
    if(warnError)throw warnError;
    await reply(enabled
      ? `Автомут включён: после ${threshold} сообщений собеседника подряд FLAMEXBOT включит мут. Повтори .warn ${threshold}, чтобы выключить.`
      : "Автомут выключен повторной командой .warn.");
    return true;
  }
  if (command === "streak") {
    const { data: adminBadge, error: adminBadgeError } = await admin.from("profile_badges")
      .select("badge_code").eq("user_id",profile.id).eq("badge_code","administrator").limit(1).maybeSingle();
    if (adminBadgeError) throw adminBadgeError;
    const canManage = String(message.from.id) === FOUNDER_TELEGRAM_ID || Boolean(adminBadge);
    if (!canManage) {
      await reply("⛔ Команда .streak доступна только владельцу и администраторам FLAMEXBOT.");
      return true;
    }
    const days = Number(args[0] ?? 1);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      await reply("Формат: .streak 1-3650. Например, .streak 7 — установить серию на 7 дней.");
      return true;
    }
    const { error: streakError } = await admin.rpc("admin_set_flamexbot_streak", {
      p_admin_telegram_id: String(message.from.id),
      p_target_telegram_id: String(message.chat.id),
      p_days: days,
    });
    if (streakError) {
      await reply(`Не удалось установить огонёк: ${escapeHtml(streakError.message)}`, "HTML");
      return true;
    }
    await reply(`${tgEmoji("sparkles")} <b>Огонёк установлен мгновенно!</b>\nСерия: <b>${days} дн.</b>\nПользователь добавлен в друзья, если вы ещё не были друзьями. Дальше огонёк будет продлеваться обычной взаимной перепиской.`, "HTML");
    return true;
  }
  const commandNeedsPremium = ["afk","timeprofile","bold","dumb","link","time","autoread","autotyping","autovoice","mutestick","antimat","uncopyp","dox","snos","hack","ddos","ban","burger","stab","shoot","kill","bury","burn","choke","tie","slapbutt","пырнуть","выстрелить","убить","закопать","сжечь","удушить","задушить","отшлепать","связать","aura","fortune","mood"].includes(command);
  let premium = false;
  if (commandNeedsPremium) {
    const { data: subscription, error: subscriptionError } = await admin.from("user_subscriptions")
      .select("plan,expires_at").eq("user_id", profile.id).maybeSingle();
    if (subscriptionError) throw subscriptionError;
    const active = !subscription?.expires_at || new Date(subscription.expires_at).getTime() > Date.now();
    premium = ["premium","founder"].includes(subscription?.plan) && active;
  }
  if (!premium && commandNeedsPremium) {
    await reply(`${tgEmoji("star")} Для этой команды нужна активная подписка <b>Premium</b>. Команды отключения и размут доступны и без неё.`, "HTML");
    return true;
  }

  if (command === "dice" || command === "кубик") {
    const allowedDice = ["🎲", "🎯", "🏀", "⚽", "🎳", "🎰"];
    const diceEmoji = allowedDice.includes(String(args[0] || "")) ? String(args[0]) : "🎲";
    try {
      await telegram("sendDice", {
        business_connection_id: businessConnectionId,
        chat_id: message.chat.id,
        emoji: diceEmoji,
      });
    } catch (error) {
      await reply("Telegram не смог отправить анимированный кубик: " + String((error as any)?.message || error));
    }
    return true;
  }

  if (command === "poll") {
    const parts = args.join(" ").split("|").map((part) => part.trim());
    const question = parts.shift() || "";
    const options = parts.filter(Boolean);
    if (question.length < 1 || question.length > 300 || options.length < 2 || options.length > 12 ||
        options.some((option) => Array.from(option).length > 100)) {
      await reply("Формат: .poll Вопрос | Вариант 1 | Вариант 2. Вопрос — до 300 символов, вариантов — от 2 до 12.");
      return true;
    }
    try {
      await telegram("sendPoll", {
        business_connection_id: businessConnectionId,
        chat_id: message.chat.id,
        question,
        options: options.map((option) => ({ text: option })),
        is_anonymous: true,
        type: "regular",
        allows_multiple_answers: false,
        allows_revoting: true,
      });
    } catch (error) {
      await reply("Не удалось создать опрос: " + String((error as any)?.message || error));
    }
    return true;
  }

  if (command === "checklist") {
    const parts = args.join(" ").split("|").map((part) => part.trim());
    const title = parts.shift() || "";
    const tasks = parts.filter(Boolean);
    if (title.length < 1 || Array.from(title).length > 255 || tasks.length < 1 || tasks.length > 30 ||
        tasks.some((task) => Array.from(task).length > 100)) {
      await reply("Формат: .checklist Покупки | Хлеб | Молоко | Яйца. Название — до 255 символов, задач — от 1 до 30.");
      return true;
    }
    try {
      await telegram("sendChecklist", {
        business_connection_id: businessConnectionId,
        chat_id: message.chat.id,
        checklist: {
          title,
          tasks: tasks.map((text, index) => ({ id: index + 1, text })),
          others_can_add_tasks: false,
          others_can_mark_tasks_as_done: true,
        },
      });
    } catch (error) {
      await reply("Не удалось отправить список дел: " + String((error as any)?.message || error));
    }
    return true;
  }

  if (command === "location") {
    const latitude = Number(args[0]);
    const longitude = Number(args[1]);
    if (args.length !== 2 || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      await reply("Формат: .location 52.3676 4.9041 — широта от −90 до 90, долгота от −180 до 180.");
      return true;
    }
    try {
      await telegram("sendLocation", {
        business_connection_id: businessConnectionId,
        chat_id: message.chat.id,
        latitude,
        longitude,
      });
    } catch (error) {
      await reply("Не удалось отправить геопозицию: " + String((error as any)?.message || error));
    }
    return true;
  }

  if (command === "venue") {
    const parts = args.join(" ").split("|").map((part) => part.trim());
    const coordinates = (parts[0] || "").split(/\s+/).map(Number);
    const title = parts[1] || "";
    const address = parts[2] || "";
    const [latitude, longitude] = coordinates;
    if (coordinates.length !== 2 || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 ||
        !title || Array.from(title).length > 255 || !address || Array.from(address).length > 300 || parts.length !== 3) {
      await reply("Формат: .venue 52.3676 4.9041 | Название места | Адрес.");
      return true;
    }
    try {
      await telegram("sendVenue", {
        business_connection_id: businessConnectionId,
        chat_id: message.chat.id,
        latitude,
        longitude,
        title,
        address,
      });
    } catch (error) {
      await reply("Не удалось отправить место: " + String((error as any)?.message || error));
    }
    return true;
  }

  if (command === "pin" || command === "unpin") {
    const targetMessageId = Number(message.reply_to_message?.message_id || 0);
    if (!Number.isSafeInteger(targetMessageId) || targetMessageId <= 0) {
      await reply(command === "pin"
        ? "Ответь командой .pin на сообщение, которое нужно закрепить."
        : "Ответь командой .unpin на закреплённое сообщение, которое нужно открепить.");
      return true;
    }
    try {
      if (command === "pin") {
        await telegram("pinChatMessage", {
          business_connection_id: businessConnectionId,
          chat_id: message.chat.id,
          message_id: targetMessageId,
          disable_notification: true,
        });
        await reply("Сообщение закреплено.");
      } else {
        await telegram("unpinChatMessage", {
          business_connection_id: businessConnectionId,
          chat_id: message.chat.id,
          message_id: targetMessageId,
        });
        await reply("Сообщение откреплено.");
      }
    } catch (error) {
      await reply("Не удалось изменить закреплённое сообщение: " + String((error as any)?.message || error));
    }
    return true;
  }

  if (command === "contact") {
    const parts = args.join(" ").split("|").map((part) => part.trim());
    const phone = parts[0] || "";
    const firstName = parts[1] || "";
    const lastName = parts[2] || "";
    const normalizedPhone = phone.replace(/[\s()\-]/g, "");
    if (!/^\+?[0-9]{7,20}$/.test(normalizedPhone) || firstName.length < 1 || firstName.length > 64 ||
        lastName.length > 64 || parts.length > 3) {
      await reply("Формат: .contact +79991234567 | Имя | Фамилия. Имя обязательно; телефон и имя проверь перед отправкой.");
      return true;
    }
    try {
      await telegram("sendContact", {
        business_connection_id: businessConnectionId,
        chat_id: message.chat.id,
        phone_number: normalizedPhone,
        first_name: firstName,
        ...(lastName ? { last_name: lastName } : {}),
      });
    } catch (error) {
      await reply("Не удалось отправить контакт: " + String((error as any)?.message || error));
    }
    return true;
  }
  if (command === "rps" || command === "кнб") {
    const choice = String(args[0]||"").toLowerCase();
    const valid = ["камень","ножницы","бумага","rock","paper","scissors"];
    if (!valid.includes(choice)) { await reply("Формат: .кнб камень / ножницы / бумага"); return true; }
    const map:Record<string,string>={rock:"камень",paper:"бумага",scissors:"ножницы"};
    const userChoice=map[choice]||choice;
    const botChoice=["камень","ножницы","бумага"][Math.floor(Math.random()*3)];
    const win=userChoice===botChoice?"Ничья!":((userChoice==="камень"&&botChoice==="ножницы")||(userChoice==="ножницы"&&botChoice==="бумага")||(userChoice==="бумага"&&botChoice==="камень"))?"Ты победил!":"Победил FLAMEXBOT!";
    await reply(tgEmoji("success")+" <b>Камень · Ножницы · Бумага</b>\nТвой выбор: <b>"+userChoice+"</b>\nFLAMEXBOT: <b>"+botChoice+"</b>\n\n<b>"+win+"</b>","HTML");
    return true;
  }
  if (command === "rate" || command === "оценить") {
    const value=Math.floor(Math.random()*101);
    const filled=Math.round(value/10);
    await reply(tgEmoji("success")+" <b>Оценка собеседника</b>\n<code>"+"▰".repeat(filled)+"▱".repeat(10-filled)+"</code>\n<b>"+value+"/100</b>\n<i>Результат шуточный, не серьёзный рейтинг.</i>","HTML");
    return true;
  }
  if (command === "aura" || command === "fortune" || command === "mood") {
    const pools:Record<string,string[]>={aura:["Легендарная аура","Спокойная аура","Энергия лидера","Загадочная аура"],fortune:["Сегодня тебя ждёт приятный сюрприз","Не торопись с решениями","Удача на твоей стороне","Впереди интересное знакомство"],mood:["Отличное настроение","Немного грустное","На максимальной энергии","Спокойное и тёплое"]};
    const pool=pools[command]; const value=pool[Math.floor(Math.random()*pool.length)];
    await reply(tgEmoji("success")+" <b>FLAMEXBOT · "+command.toUpperCase()+"</b>\n\n"+escapeHtml(value)+"\n\n<i>Шуточный результат для настроения.</i>","HTML");
    return true;
  }
  if (command === "coin" || command === "монетка") {
    const side = Math.random() < 0.5 ? "Орёл" : "Решка";
    await reply(tgEmoji("success")+" <b>FLAMEXBOT · монетка</b>\n\nВыпало: <b>"+side+"</b>","HTML");
    return true;
  }
  if (command === "8ball" || command === "шар") {
    const question = args.join(" ").trim();
    if (!question) { await reply("Формат: .8ball твой вопрос"); return true; }
    const answers = ["Определённо да","Похоже, да","Скорее всего","Пока неясно","Спроси позже","Скорее нет","Определённо нет"];
    const answer = answers[Math.floor(Math.random()*answers.length)];
    await reply(tgEmoji("diamond")+" <b>Магический шар отвечает</b>\n\n"+escapeHtml(question)+"\n\n<b>"+answer+"</b>","HTML");
    return true;
  }
  if (command === "ship" || command === "совместимость") {
    const percent = Math.floor(Math.random()*101);
    const filled=Math.round(percent/10);
    await reply(tgEmoji("success")+" <b>Совместимость</b>\n<code>"+"▰".repeat(filled)+"▱".repeat(10-filled)+"</code>\n<b>"+percent+"%</b>\n<i>Результат исключительно шуточный.</i>","HTML");
    return true;
  }

  if (command === "afk") {
    const currentBusinessChat = await getCurrentBusinessChat();
    if (!currentBusinessChat) { await reply("Не удалось определить текущий Business-диалог."); return true; }
    const { data: currentAfk, error: currentAfkError } = await admin.from("flamexbot_business_chat_settings")
      .select("afk_enabled").eq("profile_id", profile.id).eq("business_chat_id", currentBusinessChat.id).maybeSingle();
    if (currentAfkError) throw currentAfkError;
    const enabled = !Boolean(currentAfk?.afk_enabled);
    const reason = args.join(" ").trim().slice(0, 300) || "Сейчас отошёл, отвечу позже.";
    const { error: afkError } = await admin.from("flamexbot_business_chat_settings").upsert({
      profile_id: profile.id, business_chat_id: currentBusinessChat.id, afk_enabled: enabled,
      ...(enabled ? { afk_message: reason, last_afk_reply_at: null } : {}),
      updated_at: new Date().toISOString(),
    }, { onConflict: "profile_id,business_chat_id" });
    if (afkError) throw afkError;
    await reply(enabled ? "🌙 AFK включён только в этом диалоге." : "AFK выключен в этом диалоге.");
    return true;
  }
  const preferenceCommands: Record<string, { key: string; label: string }> = {
    autoread: { key: "autoread_enabled", label: "Автопрочтение" },
    autotyping: { key: "autotyping_enabled", label: "Статус «печатает…»" },
    autovoice: { key: "autovoice_enabled", label: "Статус записи голосового" },
    mutestick: { key: "mutestick_enabled", label: "Фильтр стикеров" },
    antimat: { key: "antimat_enabled", label: "Антимат" },
  };
  const preferenceCommand = preferenceCommands[command];
  if (preferenceCommand) {
    const currentBusinessChat = await getCurrentBusinessChat();
    if (!currentBusinessChat) { await reply("Не удалось определить текущий Business-диалог."); return true; }
    const { data: currentPreference, error: currentPreferenceError } = await admin.from("flamexbot_business_chat_settings")
      .select(preferenceCommand.key).eq("profile_id", profile.id).eq("business_chat_id", currentBusinessChat.id).maybeSingle();
    if (currentPreferenceError) throw currentPreferenceError;
    const enabled = !Boolean(currentPreference?.[preferenceCommand.key]);
    if (enabled && ["mutestick_enabled","antimat_enabled"].includes(preferenceCommand.key) &&
        connectionOverride?.rights?.can_delete_all_messages !== true) {
      await reply("⛔ Для включения фильтра Telegram Business должен выдать право «Удалять все сообщения».");
      return true;
    }
    const { error: chatPreferenceError } = await admin.from("flamexbot_business_chat_settings").upsert({
      profile_id: profile.id, business_chat_id: currentBusinessChat.id,
      [preferenceCommand.key]: enabled, updated_at: new Date().toISOString(),
    }, { onConflict: "profile_id,business_chat_id" });
    if (chatPreferenceError) throw chatPreferenceError;
    await reply((enabled ? tgEmoji("success") + " <b>" : tgEmoji("lock") + " <b>") +
      escapeHtml(preferenceCommand.label) + (enabled ? " включён.</b>" : " выключен.</b>"), "HTML");
    return true;
  }
  if (command === "antimute" || command === "antimut") {
    if (!businessConnectionId) { await reply("Команда работает только внутри подключённого Business-чата."); return true; }
    const currentBusinessChat = await getCurrentBusinessChat();
    if (!currentBusinessChat) { await reply("Не удалось определить этот Business-чат."); return true; }
    if (isFounderTarget(currentBusinessChat.telegram_chat_id, currentBusinessChat.telegram_user_id)) {
      await reply(tgEmoji("lock") + " <b>Владелец FLAMEXBOT защищён.</b> Режимы управления для этого диалога отключены.", "HTML");
      return true;
    }
    const { data: currentAnti, error: currentAntiError } = await admin.from("flamexbot_business_chat_settings")
      .select("antimut_enabled,antimut_enabled_at").eq("profile_id", profile.id).eq("business_chat_id", currentBusinessChat.id).maybeSingle();
    if (currentAntiError) throw currentAntiError;
    const enabled = !Boolean(currentAnti?.antimut_enabled);
    if (enabled) {
      const { data: antiSubscription, error: antiSubscriptionError } = await admin.from("user_subscriptions").select("plan,expires_at").eq("user_id", profile.id).maybeSingle();
      if (antiSubscriptionError) throw antiSubscriptionError;
      const antiPremium = ["premium","founder"].includes(antiSubscription?.plan) && (!antiSubscription.expires_at || new Date(antiSubscription.expires_at).getTime() > Date.now());
      if (!antiPremium) { await reply(tgEmoji("star") + " <b>Для включения антимута нужна активная подписка Premium.</b> Выключение бесплатно.", "HTML"); return true; }
    }
    if (enabled && connectionOverride?.rights?.can_reply !== true) {
      await reply(tgEmoji("warning") + " <b>Для антимута нужно право «Отправлять сообщения» в настройках Telegram Business.</b>", "HTML");
      return true;
    }
    const { error: settingError } = await admin.from("flamexbot_business_chat_settings").upsert({ profile_id: profile.id, business_chat_id: currentBusinessChat.id, antimut_enabled: enabled, antimut_enabled_at: enabled ? new Date(Math.floor(Date.now() / 1000) * 1000).toISOString() : null, updated_at: new Date().toISOString() }, { onConflict: "profile_id,business_chat_id" });
    if (settingError) throw settingError;
    const antimutMarkup = { inline_keyboard: [[{
      text: enabled ? "Выключить антимут" : "Включить антимут",
      callback_data: `fb:antimut_${enabled ? "off" : "on"}:${currentBusinessChat.id}`,
    }]] };
    await reply(
      enabled
        ? `${tgEmoji("diamond")} <b>Антимут включён</b>\n\nЕсли другой бот удалит ваше сообщение, FLAMEXBOT восстановит его до 3 раз, пока антимут включён.\n\nРежим можно отключить кнопкой ниже или повторной командой <code>.antimute</code>.`
        : `${tgEmoji("lock")} <b>Антимут выключен</b>\nПовторная отправка ваших сообщений остановлена. Включить режим снова можно кнопкой ниже или командой <code>.antimute</code>.`,
      "HTML",
      antimutMarkup,
    );
    return true;
  }
  if (command === "timeprofile") {
    const rawOffset = args[0] == null || args[0] === "" ? "3" : String(args[0]).trim();
    if (!/^(?:\+?(?:0|[1-9]|1[0-4])|-(?:[1-9]|1[0-2]))$/.test(rawOffset)) {
      await reply("Формат: .timeprofile +3 или .timeprofile -5. Допустимый диапазон: UTC−12…UTC+14.");
      return true;
    }
    const offset = Number(rawOffset);
    await savePreference({ timezone_offset: offset });
    await reply("Часовой пояс FLAMEXBOT установлен: UTC" + (offset >= 0 ? "+" : "") + offset + ". Повтори команду с другим смещением, чтобы изменить его.");
    return true;
  }
  if (command === "bold" || command === "dumb") {
    const value = args.join(" ").trim();
    if (!value) { await reply(`Формат: .${command} текст`); return true; }
    if (command === "bold") {
      const escaped = value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      await reply(`<b>${escaped}</b>`, "HTML");
    } else {
      const silly = value.replace(/привет/gi, "превед").replace(/что/gi, "што").replace(/ч/gi, "4");
      await reply(silly);
    }
    return true;
  }
  if (command === "link") {
    const linkText = args.join(" ").trim();
    const username = message.chat.username;
    const url = username
      ? `https://t.me/${username}${linkText ? `?text=${encodeURIComponent(linkText)}` : ""}`
      : `tg://user?id=${message.chat.id}`;
    await reply(url);
    return true;
  }
  if (command === "time") {
    if (!businessConnectionId) {
      await reply("Команду .time отправь в личной переписке Telegram Business. Она изменяет имя подключённого аккаунта Telegram.");
      return true;
    }
    const { data: business, error: businessError } = await admin.from("flamexbot_business_connections")
      .select("connection_id,rights,is_enabled,original_first_name,original_last_name,time_name_enabled")
      .eq("profile_id", profile.id).eq("connection_id", businessConnectionId).maybeSingle();
    if (businessError) throw businessError;
    if (!business?.is_enabled) {
      await reply("Telegram Business не подключён или соединение отключено.");
      return true;
    }
    if (business.rights?.can_edit_name !== true) {
      await reply("⛔ Для .time выдай FLAMEXBOT право Telegram Business «Изменять имя профиля» и повтори команду.");
      return true;
    }
    let originalFirstName = business.original_first_name;
    let originalLastName = business.original_last_name ?? "";
    if (!originalFirstName) {
      const currentConnection = await telegram("getBusinessConnection", { business_connection_id: businessConnectionId });
      originalFirstName = String(currentConnection?.user?.first_name || "").trim();
      originalLastName = String(currentConnection?.user?.last_name || "");
      if (!originalFirstName) {
        await reply("Telegram не вернул исходное имя аккаунта. Переподключи Telegram Business и попробуй снова.");
        return true;
      }
    }
    const enabled = !Boolean(business.time_name_enabled);
    let firstName = originalFirstName;
    if (enabled) {
      const clock = new Intl.DateTimeFormat("ru-RU", {
        timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }).format(new Date());
      const suffix = " · " + clock;
      firstName = originalFirstName.slice(0, Math.max(1, 64 - suffix.length)) + suffix;
    }
    await telegram("setBusinessAccountName", {
      business_connection_id: businessConnectionId,
      first_name: firstName,
      last_name: originalLastName,
    });
    const { error: saveTimeError } = await admin.from("flamexbot_business_connections").update({
      original_first_name: originalFirstName,
      original_last_name: originalLastName,
      time_name_enabled: enabled,
      updated_at: new Date().toISOString(),
    }).eq("profile_id", profile.id).eq("connection_id", businessConnectionId);
    if (saveTimeError) throw saveTimeError;
    await reply(enabled
      ? "🕒 Время добавлено в имя твоего Telegram Business-профиля (МСК). Повтори .time, чтобы вернуть исходное имя."
      : "Исходное имя Telegram-профиля восстановлено.");
    return true;
  }
  if (["mute","monitor","stopmonitor","monitorlog","copyp","uncopyp","profile","qr","id","chatid","date","calc","upper","lower","reverse","count","wordcount","choose","roll"].includes(command)) {
    if (!businessConnectionId) { await reply("Эту команду нужно писать в личной переписке с собеседником."); return true; }
    const { data: chat, error: chatError } = await admin.from("flamexbot_business_chats")
      .select("id,telegram_chat_id,telegram_user_id,business_connection_id,username,first_name,last_name,photo_url")
      .eq("profile_id", profile.id).eq("telegram_chat_id", String(message.chat.id)).eq("business_connection_id", businessConnectionId).maybeSingle();
    if (chatError) throw chatError;
    if (!chat) { await reply("Не удалось определить текущий Business-чат. Проверь подключение Telegram Business."); return true; }
    if (command === "monitor") {
      const { error: monitorError } = await admin.from("flamexbot_business_monitors").upsert({
        profile_id: profile.id, business_chat_id: chat.id, enabled: true,
        started_at: new Date().toISOString(), stopped_at: null, updated_at: new Date().toISOString(),
      }, { onConflict: "profile_id,business_chat_id" });
      if (monitorError) throw monitorError;
      await reply("📡 <b>Мониторинг включён</b>\nОтслеживаю активность только в этом вашем Telegram Business-диалоге. Используй <code>.monitorlog</code> для журнала или <code>.stopmonitor</code> для остановки.", "HTML");
      return true;
    }
    if (command === "stopmonitor") {
      const { error: stopError } = await admin.from("flamexbot_business_monitors").upsert({
        profile_id: profile.id, business_chat_id: chat.id, enabled: false,
        stopped_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }, { onConflict: "profile_id,business_chat_id" });
      if (stopError) throw stopError;
      await reply("Мониторинг этого диалога остановлен. История сообщений в архиве не удалена.");
      return true;
    }
    if (command === "monitorlog") {
      const { data: monitor, error: monitorLookupError } = await admin.from("flamexbot_business_monitors")
        .select("enabled,started_at,stopped_at").eq("profile_id", profile.id).eq("business_chat_id", chat.id).maybeSingle();
      if (monitorLookupError) throw monitorLookupError;
      if (!monitor) { await reply("Мониторинг ещё не включался. Напиши <code>.monitor</code> для запуска.", "HTML"); return true; }
      const { data: logRows, error: logError } = await admin.from("flamexbot_business_messages")
        .select("direction,content,message_type,created_at").eq("business_chat_id", chat.id)
        .gte("created_at", monitor.started_at).order("created_at", { ascending: false }).limit(15);
      if (logError) throw logError;
      const rows = (logRows || []).reverse().map((row: any) => {
        const when = new Date(row.created_at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit" });
        const who = row.direction === "outbound" ? "Вы" : "Собеседник";
        const preview = String(row.content || "").replace(/\s+/g, " ").slice(0, 110) || "[" + String(row.message_type || "media") + "]";
        return "<code>" + when + "</code> · <b>" + who + "</b>: " + escapeHtml(preview);
      });
      await reply("<b>Журнал активности · последние 15 событий</b>\nСтатус: " + (monitor.enabled ? "включён" : "остановлен") + "\n\n" + (rows.length ? rows.join("\n") : "Пока нет сохранённых сообщений."), "HTML");
      return true;
    }
    if (command === "mute") {
      const { data: currentMute, error: currentMuteError } = await admin.from("flamexbot_business_chat_settings")
        .select("is_muted").eq("profile_id", profile.id).eq("business_chat_id", chat.id).maybeSingle();
      if (currentMuteError) throw currentMuteError;
      const enabled = !Boolean(currentMute?.is_muted);
      if (enabled) {
        let business = connectionOverride;
        if (!business) {
          const { data, error } = await admin.from("flamexbot_business_connections")
            .select("rights,is_enabled").eq("profile_id", profile.id)
            .eq("connection_id", businessConnectionId).maybeSingle();
          if (error) throw error;
          business = data;
        }
        if (!business?.is_enabled || !business.rights?.can_delete_all_messages) {
          await reply("⛔ Для включения .mute нужно право Telegram Business «Удалять все сообщения».");
          return true;
        }
      }
      const { error } = await admin.from("flamexbot_business_chat_settings").upsert({
        profile_id: profile.id, business_chat_id: chat.id, is_muted: enabled, auto_flood_muted: false,
      }, { onConflict: "profile_id,business_chat_id" });
      if (error) throw error;
      const markup = { inline_keyboard: [[{
        text: enabled ? "🔊 Выключить мут" : "🔇 Включить мут",
        callback_data: `fb:mute_${enabled ? "off" : "on"}:${chat.id}`,
      }]] };
      await reply(enabled
        ? `${tgEmoji("lock")} <b>Мут включён</b>\nНовые входящие сообщения в этом диалоге будут удаляться. Уже сохранённая переписка не затрагивается.`
        : `${tgEmoji("success")} <b>Размут выполнен</b>\nНовые сообщения больше не удаляются.`,
        "HTML", markup);
      return true;
    }
    if (command === "copyp") {
      const targetId = String(chat.telegram_user_id || chat.telegram_chat_id);
      const targetFirstName = truncateTelegramText(chat.first_name || "", 64).trim();
      const targetLastName = truncateTelegramText(chat.last_name || "", 64);
      if (!targetFirstName) { await reply("Не удалось получить имя собеседника для копирования."); return true; }
      const { data: business, error: businessError } = await admin.from("flamexbot_business_connections")
        .select("connection_id,is_enabled,rights").eq("profile_id", profile.id).eq("connection_id", businessConnectionId).maybeSingle();
      if (businessError) throw businessError;
      if (!business?.is_enabled || business.rights?.can_edit_name !== true) {
        await reply("⛔ Для .copyp нужно включить право Telegram Business «Изменять имя профиля»."); return true;
      }
      const { data: activeCopy, error: activeCopyError } = await admin.from("flamexbot_business_profile_copies")
        .select("id").eq("profile_id", profile.id).eq("business_connection_id", businessConnectionId).is("restored_at", null).maybeSingle();
      if (activeCopyError) throw activeCopyError;
      if (activeCopy) { await reply("Профиль уже скопирован. Сначала используй .uncopyp."); return true; }

      const current = await telegram("getBusinessConnection", { business_connection_id: businessConnectionId });
      const originalFirstName = truncateTelegramText(current?.user?.first_name || "", 64).trim();
      const originalLastName = truncateTelegramText(current?.user?.last_name || "", 64);
      const { data: connectionRow, error: connectionRowError } = await admin.from("flamexbot_business_connections")
        .select("user_chat_id,rights").eq("profile_id", profile.id).eq("connection_id", businessConnectionId).maybeSingle();
      if (connectionRowError) throw connectionRowError;
      if (!originalFirstName || !connectionRow?.user_chat_id) {
        await reply("Не удалось безопасно получить исходные данные Business-аккаунта. Ничего не изменено."); return true;
      }

      const canEditBio = connectionRow.rights?.can_edit_bio === true;
      const canEditPhoto = connectionRow.rights?.can_edit_profile_photo === true;
      const [originalInfo, targetInfo] = (canEditBio || canEditPhoto)
        ? await Promise.all([
            telegram("getChat", { chat_id: String(connectionRow.user_chat_id) }),
            telegram("getChat", { chat_id: String(chat.telegram_chat_id) }),
          ])
        : [null, null];
      const originalBio = canEditBio ? truncateTelegramText(originalInfo?.bio || "", 140) : null;
      const targetBio = canEditBio ? truncateTelegramText(targetInfo?.bio || "", 140) : null;
      const originalPhotoId = canEditPhoto ? String(originalInfo?.photo?.big_file_id || "") : "";
      const targetPhotoId = canEditPhoto ? String(targetInfo?.photo?.big_file_id || "") : "";
      const [targetPhotoBlob, originalPhotoBlob] = await Promise.all([
        targetPhotoId ? downloadTelegramProfilePhoto(targetPhotoId) : Promise.resolve(null),
        originalPhotoId ? downloadTelegramProfilePhoto(originalPhotoId) : Promise.resolve(null),
      ]);

      const { data: snapshot, error: snapshotError } = await admin.from("flamexbot_business_profile_copies")
        .insert({
          profile_id: profile.id, business_connection_id: businessConnectionId, target_telegram_user_id: targetId,
          target_first_name: targetFirstName, target_last_name: targetLastName,
          original_first_name: originalFirstName, original_last_name: originalLastName,
          original_bio: originalBio, target_bio: targetBio,
          original_photo_present: Boolean(originalPhotoBlob), original_photo_storage_path: null,
          target_photo_copied: false,
        }).select("id").single();
      if (snapshotError) {
        if (snapshotError.code === "23505") { await reply("Копирование уже выполняется. Используй .uncopyp для восстановления."); return true; }
        throw snapshotError;
      }

      let originalPhotoPath: string | null = null;
      if (originalPhotoBlob) {
        originalPhotoPath = `${profile.id}/profile-copies/${snapshot.id}/original.jpg`;
        const { error: storageError } = await admin.storage.from("flamex-business-media").upload(originalPhotoPath, originalPhotoBlob, {
          contentType: "image/jpeg", upsert: false,
        });
        if (storageError) {
          await admin.from("flamexbot_business_profile_copies").delete().eq("id", snapshot.id);
          throw new Error("Не удалось сохранить исходную аватарку; профиль не изменён: " + storageError.message);
        }
        const { error: pathError } = await admin.from("flamexbot_business_profile_copies")
          .update({ original_photo_storage_path: originalPhotoPath }).eq("id", snapshot.id);
        if (pathError) {
          await admin.storage.from("flamex-business-media").remove([originalPhotoPath]);
          await admin.from("flamexbot_business_profile_copies").delete().eq("id", snapshot.id);
          throw pathError;
        }
      }
      try {
        await telegram("setBusinessAccountName", { business_connection_id: businessConnectionId,
          first_name: targetFirstName, last_name: targetLastName });
        if (canEditBio) await telegram("setBusinessAccountBio", { business_connection_id: businessConnectionId, bio: targetBio || "" });
        if (targetPhotoBlob) {
          const { error: photoFlagError } = await admin.from("flamexbot_business_profile_copies")
            .update({ target_photo_copied: true }).eq("id", snapshot.id);
          if (photoFlagError) throw photoFlagError;
          await setBusinessProfilePhotoFromBlob(businessConnectionId, targetPhotoBlob);
        }
      } catch (error) {
        let rollbackSucceeded = true;
        try {
          await telegram("setBusinessAccountName", { business_connection_id: businessConnectionId,
            first_name: originalFirstName, last_name: originalLastName });
          if (canEditBio) await telegram("setBusinessAccountBio", { business_connection_id: businessConnectionId, bio: originalBio || "" });
          if (targetPhotoBlob) {
            if (originalPhotoBlob) await setBusinessProfilePhotoFromBlob(businessConnectionId, originalPhotoBlob);
            else await removeBusinessProfilePhoto(businessConnectionId);
          }
        } catch (rollbackError) {
          rollbackSucceeded = false;
          console.error("Business profile copy rollback failed; snapshot retained for .uncopyp:", rollbackError);
        }
        if (rollbackSucceeded) {
          if (originalPhotoPath) await admin.storage.from("flamex-business-media").remove([originalPhotoPath]);
          await admin.from("flamexbot_business_profile_copies").delete().eq("id", snapshot.id);
        }
        throw error;
      }
      const copiedParts = ["имя"];
      if (canEditBio) copiedParts.push("описание");
      if (targetPhotoBlob) copiedParts.push("аватарка");
      await reply(`✅ Скопировано: ${copiedParts.join(", ")}. Исходный профиль сохранён для .uncopyp.`);
      return true;
    }
    if (command === "uncopyp") {
      const { data: snapshot, error: snapshotError } = await admin.from("flamexbot_business_profile_copies")
        .select("id,original_first_name,original_last_name,original_bio,original_photo_present,original_photo_storage_path,target_photo_copied")
        .eq("profile_id", profile.id).eq("business_connection_id", businessConnectionId).is("restored_at", null)
        .order("copied_at", { ascending: false }).limit(1).maybeSingle();
      if (snapshotError) throw snapshotError;
      if (!snapshot) { await reply("Нет активного копирования профиля. Сначала используй .copyp."); return true; }
      const { data: business, error: businessError } = await admin.from("flamexbot_business_connections")
        .select("is_enabled,rights").eq("profile_id", profile.id).eq("connection_id", businessConnectionId).maybeSingle();
      if (businessError) throw businessError;
      if (!business?.is_enabled || business.rights?.can_edit_name !== true) {
        await reply("⛔ Для .uncopyp нужно включить право Telegram Business «Изменять имя профиля»."); return true;
      }
      if (snapshot.target_photo_copied && business.rights?.can_edit_profile_photo !== true) {
        await reply("⛔ Для восстановления аватарки включи право Telegram Business «Изменять фото профиля». Остальные данные пока не менялись."); return true;
      }
      if (snapshot.original_bio !== null && business.rights?.can_edit_bio !== true) {
        await reply("⛔ Для восстановления описания включи право Telegram Business «Изменять описание профиля». Данные пока не менялись."); return true;
      }
      let originalPhotoBlob: Blob | null = null;
      if (snapshot.target_photo_copied && snapshot.original_photo_present) {
        if (!snapshot.original_photo_storage_path) throw new Error("Не найден файл исходной аватарки. Восстановление остановлено, чтобы не потерять фото.");
        const { data: storedPhoto, error: photoDownloadError } = await admin.storage.from("flamex-business-media")
          .download(snapshot.original_photo_storage_path);
        if (photoDownloadError || !storedPhoto) throw new Error("Не удалось получить сохранённую исходную аватарку: " + (photoDownloadError?.message || "файл отсутствует"));
        originalPhotoBlob = storedPhoto;
      }
      await telegram("setBusinessAccountName", { business_connection_id: businessConnectionId,
        first_name: snapshot.original_first_name, last_name: snapshot.original_last_name || "" });
      if (business.rights?.can_edit_bio === true && snapshot.original_bio !== null) {
        await telegram("setBusinessAccountBio", { business_connection_id: businessConnectionId, bio: snapshot.original_bio || "" });
      }
      if (snapshot.target_photo_copied) {
        if (originalPhotoBlob) await setBusinessProfilePhotoFromBlob(businessConnectionId, originalPhotoBlob, "original-profile.jpg");
        else await removeBusinessProfilePhoto(businessConnectionId);
      }
      const { error: restoreError } = await admin.from("flamexbot_business_profile_copies")
        .update({ restored_at: new Date().toISOString() }).eq("id", snapshot.id);
      if (restoreError) throw restoreError;
      if (snapshot.original_photo_storage_path) await admin.storage.from("flamex-business-media").remove([snapshot.original_photo_storage_path]);
      const restoredParts = ["имя"];
      if (snapshot.original_bio !== null) restoredParts.push("описание");
      if (snapshot.target_photo_copied) restoredParts.push("аватарка");
      await reply(`✅ Восстановлено: ${restoredParts.join(", ")}.`);
      return true;
    }
    if (command === "profile") {
      const username = String(chat.username || "").replace(/^@/, "").replace(/[^A-Za-z0-9_]/g, "");
      const fullName = [chat.first_name, chat.last_name].filter(Boolean).join(" ") || "Telegram-пользователь";
      const telegramId = String(chat.telegram_user_id || chat.telegram_chat_id);
      const profileLink = username ? `<a href="https://t.me/${username}">Открыть публичный профиль</a>` : "Публичная ссылка недоступна";
      let publicInfo:any = null;
      try { publicInfo = await telegram("getChat", { chat_id: String(chat.telegram_chat_id) }); }
      catch (profileLookupError) { console.warn("Business .profile public details lookup unavailable:", (profileLookupError as any)?.message ?? profileLookupError); }
      const bio = String(publicInfo?.bio || "").trim();
      const birthday = publicInfo?.birthdate;
      const birthdayText = birthday?.year ? String(birthday.year)
        : (birthday?.day && birthday?.month ? String(birthday.day).padStart(2,"0") + "." + String(birthday.month).padStart(2,"0") + " (год скрыт)" : "не указана/недоступна");
      const phoneText = publicInfo?.phone_number ? String(publicInfo.phone_number) : "Нету доступа";
      const report = [
        `${tgEmoji("users")} <b>Публичная карточка собеседника</b>`,
        "Имя: <b>" + escapeHtml([publicInfo?.first_name || chat.first_name, publicInfo?.last_name || chat.last_name].filter(Boolean).join(" ") || fullName) + "</b>",
        "Юзернейм: " + (username ? "@" + escapeHtml(username) : "не указан"),
        "Telegram ID: <code>" + escapeHtml(String(publicInfo?.id || telegramId)) + "</code>",
        "О себе: " + (bio ? escapeHtml(bio) : "не заполнено или недоступно"),
        "Год рождения: " + escapeHtml(birthdayText),
        "Телефон: " + escapeHtml(phoneText),
        profileLink,
        "",
      ].join("\n");
      if (command === "profile") {
        await telegram("sendMessage", {
          business_connection_id: businessConnectionId,
          chat_id: message.chat.id,
          text: report,
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
        });
      }
      return true;
    }
    if (command === "qr") {
      const value = args.join(" ").trim();
      if (!value || value.length > 512) {
        await reply("Формат: .qr ссылка или текст (до 512 символов).");
        return true;
      }
      const qrUrl = new URL("https://api.qrserver.com/v1/create-qr-code/");
      qrUrl.searchParams.set("size", "512x512");
      qrUrl.searchParams.set("data", value);
      await telegram("sendPhoto", {
        business_connection_id: businessConnectionId,
        chat_id: message.chat.id,
        photo: qrUrl.toString(),
        caption: `${tgEmoji("sparkles")} <b>QR-код создан в FLAMEXBOT</b>`,
        parse_mode: "HTML",
      });
      return true;
    }
    if (command === "id" || command === "chatid") {
      await reply(`${tgEmoji("user")} <b>Данные собеседника</b>\nTelegram ID: <code>${escapeHtml(String(chat.telegram_user_id || chat.telegram_chat_id))}</code>\nЧат ID: <code>${escapeHtml(String(chat.telegram_chat_id))}</code>\nЮзернейм: ${chat.username ? "@" + escapeHtml(chat.username) : "не указан"}`, "HTML");
      return true;
    }
    if (command === "date") {
      const now = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", dateStyle: "full", timeStyle: "short" }).format(new Date());
      await reply(`${tgEmoji("calendar")} <b>Сейчас по Москве</b>\n${escapeHtml(now)}`, "HTML");
      return true;
    }
    if (command === "calc") {
      const expression = args.join(" ").trim();
      const value = calculateBusinessExpression(expression);
      if (value === null || !Number.isFinite(value)) {
        await reply("Формат: .calc (12 + 8) * 2. Поддерживаются числа, скобки и + − × ÷ %.");
      } else {
        await reply(`${tgEmoji("success")} <b>Результат:</b> <code>${escapeHtml(String(Number(value.toPrecision(12))))}</code>`, "HTML");
      }
      return true;
    }
    if (["upper", "lower", "reverse", "count", "wordcount"].includes(command)) {
      const value = args.join(" ").trim();
      if (!value || value.length > 3000) {
        await reply(`Формат: .${command} текст (до 3000 символов).`);
        return true;
      }
      if (command === "count") await reply(`Символов: <b>${value.length}</b>`, "HTML");
      else if (command === "wordcount") await reply(`Слов: <b>${(value.match(/[^\s]+/g) || []).length}</b>`, "HTML");
      else {
        const transformed = command === "upper" ? value.toLocaleUpperCase("ru-RU")
          : command === "lower" ? value.toLocaleLowerCase("ru-RU")
          : Array.from(value).reverse().join("");
        await reply(escapeHtml(transformed), "HTML");
      }
      return true;
    }
    if (command === "choose") {
      const choices = args.join(" ").split("|").map(value => value.trim()).filter(Boolean).slice(0, 30);
      if (choices.length < 2) {
        await reply("Формат: .choose вариант 1 | вариант 2 | вариант 3");
        return true;
      }
      const selected = choices[Math.floor(Math.random() * choices.length)];
      await reply(`${tgEmoji("sparkles")} Выбор FLAMEXBOT: <b>${escapeHtml(selected)}</b>`, "HTML");
      return true;
    }
    if (command === "roll") {
      const max = args[0] ? Number(args[0]) : 6;
      if (!Number.isInteger(max) || max < 2 || max > 100000) {
        await reply("Формат: .roll [максимум]. По умолчанию — от 1 до 6, максимум — 100000.");
        return true;
      }
      const result = Math.floor(Math.random() * max) + 1;
      await reply(`${tgEmoji("star")} Выпало: <b>${result}</b> (1–${max})`, "HTML");
      return true;
    }
  await reply(tgEmoji("warning") + " <b>Команда введена неправильно</b>\nКоманда <code>." + escapeHtml(command) + "</code> не найдена. Проверь написание или отправь <code>.help</code> для списка доступных команд.", "HTML");
  return true;
  }
}


async function handleBusinessActionCallback(query: any) {
  const panicMatch=/^fb:panic_(yes|no):([0-9a-f-]{36})$/i.exec(String(query?.data??""));
  if(panicMatch&&admin&&query?.from?.id){
    const [,decision,panicChatId]=panicMatch;
    const {data:panicChat,error:panicChatError}=await admin.from("flamexbot_business_chats")
      .select("id,profile_id,telegram_chat_id,telegram_user_id,business_connection_id")
      .eq("id",panicChatId).maybeSingle();
    if(panicChatError)throw panicChatError;
    if(!panicChat||isFounderTarget(panicChat.telegram_chat_id,panicChat.telegram_user_id)){
      await telegram("answerCallbackQuery",{callback_query_id:query.id,text:"Этот диалог недоступен для очистки.",show_alert:true});return;
    }
    const {data:panicConnection,error:panicConnectionError}=await admin.from("flamexbot_business_connections")
      .select("connection_id,telegram_user_id,is_enabled,rights")
      .eq("profile_id",panicChat.profile_id).eq("connection_id",panicChat.business_connection_id).maybeSingle();
    if(panicConnectionError)throw panicConnectionError;
    if(!panicConnection||String(query.from.id)!==String(panicConnection.telegram_user_id)){
      await telegram("answerCallbackQuery",{callback_query_id:query.id,text:"Подтвердить действие может только владелец подключения.",show_alert:true});return;
    }
    if(decision==="no"){
      await telegram("answerCallbackQuery",{callback_query_id:query.id,text:"Удаление отменено."});
      if(query.message?.chat?.id&&query.message?.message_id){
        await telegram("editMessageText",{business_connection_id:panicChat.business_connection_id,chat_id:query.message.chat.id,message_id:query.message.message_id,text:"Удаление переписки отменено."});
      }
      return;
    }
    if(decision==="yes"&&!ALLOW_PANIC_DELETION){
      await telegram("answerCallbackQuery",{callback_query_id:query.id,text:"Удаление переписки отключено защитой FLAMEXBOT.",show_alert:true});
      if(query.message?.chat?.id&&query.message?.message_id){
        await telegram("editMessageText",{business_connection_id:panicChat.business_connection_id,chat_id:query.message.chat.id,message_id:query.message.message_id,text:"Удаление переписки отключено защитой FLAMEXBOT. Сообщения сохранены."});
      }
      return;
    }
    if(!panicConnection.is_enabled||panicConnection.rights?.can_delete_all_messages!==true){
      await telegram("answerCallbackQuery",{callback_query_id:query.id,text:"Нет активного Business-подключения или права удалять все сообщения.",show_alert:true});return;
    }
    if(String(panicConnection.telegram_user_id)!==FOUNDER_TELEGRAM_ID){
      const targetId=String(panicChat.telegram_user_id||panicChat.telegram_chat_id||"");
      const {data:protection,error:protectionError}=await admin.from("profiles")
        .select("command_protection_expires_at,command_protection_disabled").eq("telegram_id",targetId).maybeSingle();
      if(protectionError)throw protectionError;
      if(protection?.command_protection_expires_at&&new Date(protection.command_protection_expires_at).getTime()>Date.now()&&protection.command_protection_disabled!==true){
        await telegram("answerCallbackQuery",{callback_query_id:query.id,text:"На аккаунте включена защита от команд.",show_alert:true});return;
      }
    }
    const cutoff=new Date(Date.now()-48*60*60*1000).toISOString();
    const {data:rows,error:rowsError}=await admin.from("flamexbot_business_messages")
      .select("telegram_message_id,content,message_type,media_file_id,media_url,raw,created_at")
      .eq("business_chat_id",panicChat.id).is("deleted_at",null).gte("created_at",cutoff)
      .order("created_at",{ascending:true}).limit(5000);
    if(rowsError)throw rowsError;
    const deletedRows:any[]=[];
    for(let i=0;i<(rows||[]).length;i+=100){
      const batch=(rows||[]).slice(i,i+100);
      const ids=batch.map((row:any)=>Number(row.telegram_message_id)).filter((id:number)=>Number.isInteger(id)&&id>0);
      if(!ids.length)continue;
      try{
        await telegram("deleteBusinessMessages",{business_connection_id:panicChat.business_connection_id,chat_id:String(panicChat.telegram_chat_id),message_ids:ids});
        deletedRows.push(...batch);
      }catch(deleteError){
        console.warn("Panic delete batch failed",deleteError?.message??deleteError);
      }
    }
    const deletedAt=new Date().toISOString();
    const deletedIds=deletedRows.map((row:any)=>Number(row.telegram_message_id));
    if(deletedRows.length){
      const events=deletedRows.map((row:any)=>({
        profile_id:panicChat.profile_id,business_chat_id:panicChat.id,
        telegram_message_id:Number(row.telegram_message_id),event_type:"deleted",
        original_content:row.content??"",message_type:row.message_type??"text",
        media_file_id:row.media_file_id??null,media_url:row.media_url??null,
        original_raw:row.raw??{},occurred_at:deletedAt
      }));
      const {error:eventError}=await admin.from("flamexbot_business_message_events")
        .upsert(events,{onConflict:"business_chat_id,telegram_message_id,event_type,occurred_at",ignoreDuplicates:true});
      if(eventError)throw eventError;
      const {error:updateError}=await admin.from("flamexbot_business_messages").update({deleted_at:deletedAt})
        .eq("business_chat_id",panicChat.id).in("telegram_message_id",deletedIds);
      if(updateError)throw updateError;
    }
    const summary=deletedRows.length
      ? `Удалено сообщений у обоих: ${deletedRows.length}. Telegram позволяет удалять только сообщения за последние 48 часов.`
      : "За последние 48 часов не найдено доступных для удаления сообщений.";
    if(query.message?.chat?.id&&query.message?.message_id){
      await telegram("editMessageText",{business_connection_id:panicChat.business_connection_id,chat_id:query.message.chat.id,message_id:query.message.message_id,text:summary});
    }
    await telegram("answerCallbackQuery",{callback_query_id:query.id,text:deletedRows.length?"Переписка очищена.":"Нет сообщений для удаления."});
    return;
  }
  const match = /^fb:(mute|antimut)_(on|off):([0-9a-f-]{36})$/i.exec(String(query?.data ?? ""));
  if (!match || !admin || !query?.from?.id) return;
  const [, action, mode, chatId] = match;
  const enabled = mode === "on";
  const { data: chat, error: chatError } = await admin.from("flamexbot_business_chats")
    .select("id,profile_id,telegram_chat_id,telegram_user_id,business_connection_id")
    .eq("id", chatId).maybeSingle();
  if (chatError) throw chatError;
  if (!chat) {
    await telegram("answerCallbackQuery", { callback_query_id: query.id, text: "Этот диалог больше не найден." });
    return;
  }
  if (isFounderTarget(chat.telegram_chat_id, chat.telegram_user_id)) {
    await telegram("answerCallbackQuery", { callback_query_id: query.id, text: "Этот диалог защищён. Команды управления отключены." });
    return;
  }
  const targetTelegramId = String(chat.telegram_user_id || chat.telegram_chat_id || "");
  const [connectionResult, protectionResult, subscriptionResult] = await Promise.all([
    admin.from("flamexbot_business_connections").select("connection_id,telegram_user_id,is_enabled,rights")
      .eq("profile_id", chat.profile_id).eq("connection_id", chat.business_connection_id).maybeSingle(),
    String(query.from.id) !== FOUNDER_TELEGRAM_ID && targetTelegramId
      ? admin.from("profiles").select("command_protection_expires_at,command_protection_disabled").eq("telegram_id", targetTelegramId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    enabled
      ? admin.from("user_subscriptions").select("plan,expires_at").eq("user_id", chat.profile_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (connectionResult.error) throw connectionResult.error;
  if (protectionResult.error) throw protectionResult.error;
  if (subscriptionResult.error) throw subscriptionResult.error;
  const connection = connectionResult.data;
  const protection = protectionResult.data;
  const subscription = subscriptionResult.data;
  if (!connection || String(query.from.id) !== String(connection.telegram_user_id)) {
    await telegram("answerCallbackQuery", { callback_query_id: query.id, text: "Эта кнопка доступна только владельцу подключения." });
    return;
  }
  if (String(connection.telegram_user_id) !== FOUNDER_TELEGRAM_ID && protection?.command_protection_expires_at
      && new Date(protection.command_protection_expires_at).getTime() > Date.now()
      && protection.command_protection_disabled !== true) {
    await telegram("answerCallbackQuery", {
      callback_query_id: query.id,
      text: "Пользователь включил защиту от команд. Использовать команды на нём может только Основатель.",
      show_alert: true,
    });
    return;
  }
  if (enabled) {
    const premium = ["premium","founder"].includes(subscription?.plan) &&
      (!subscription.expires_at || new Date(subscription.expires_at).getTime() > Date.now());
    if (!premium) {
      await telegram("answerCallbackQuery", { callback_query_id: query.id, text: "Для включения этой функции нужна активная Premium-подписка." });
      return;
    }
    if (!connection.is_enabled) {
      await telegram("answerCallbackQuery", { callback_query_id: query.id, text: "Telegram Business сейчас отключён." });
      return;
    }
    if (action === "mute" && connection.rights?.can_delete_all_messages !== true) {
      await telegram("answerCallbackQuery", { callback_query_id: query.id, text: "Не выдано право «Удалять все сообщения»." });
      return;
    }
    if (action === "antimut" && connection.rights?.can_reply !== true) {
      await telegram("answerCallbackQuery", { callback_query_id: query.id, text: "Не выдано право «Отправлять сообщения»." });
      return;
    }
  }
  const field = action === "mute" ? "is_muted" : "antimut_enabled";
  const { error: updateError } = await admin.from("flamexbot_business_chat_settings").upsert({
    profile_id: chat.profile_id, business_chat_id: chat.id, [field]: enabled,
    ...(action === "antimut" ? { antimut_enabled_at: enabled ? new Date(Math.floor(Date.now() / 1000) * 1000).toISOString() : null } : {}),
    updated_at: new Date().toISOString(),
    ...(action === "mute" ? { auto_flood_muted: false } : {}),
  }, { onConflict: "profile_id,business_chat_id" });
  if (updateError) throw updateError;
  await telegram("answerCallbackQuery", { callback_query_id: query.id, text: enabled ? "Функция включена." : "Функция выключена." });
  if (!connection.is_enabled) return;
  const markup = { inline_keyboard: [[{
    text: action === "mute"
      ? (enabled ? "🔊 Выключить мут" : "🔇 Включить мут")
      : (enabled ? "Выключить антимут" : "Включить антимут"),
    callback_data: `fb:${action}_${enabled ? "off" : "on"}:${chat.id}`,
  }]] };
  const body = action === "mute"
    ? (enabled
      ? `${tgEmoji("lock")} <b>Мут включён</b>\nНовые входящие сообщения в этом диалоге будут удаляться. Уже сохранённая переписка не затрагивается.`
      : `${tgEmoji("success")} <b>Размут выполнен</b>\nОграничение обработки сообщений снято.`)
    : (enabled
      ? `${tgEmoji("success")} <b>Антимут включён</b>\nЕсли Telegram сообщит об удалении сообщения владельца, FLAMEXBOT повторно отправит его. Сам FLAMEXBOT не удаляет сообщения.`
      : `${tgEmoji("lock")} <b>Антимут выключен</b>\nПовторная отправка сообщений остановлена.`);
  if (query.message?.chat?.id && query.message?.message_id) {
    try {
      await telegram("editMessageText", { business_connection_id: chat.business_connection_id, chat_id: query.message.chat.id, message_id: query.message.message_id, text: body, parse_mode: "HTML", reply_markup: markup });
    } catch (editError) {
      const editReason = String((editError as any)?.message ?? editError);
      if (!/message is not modified/i.test(editReason)) { console.warn("Antimute control message refresh failed:", editReason); await sendBusinessReply(connection.connection_id, chat.telegram_chat_id, body, "HTML", markup); }
    }
  } else { await sendBusinessReply(connection.connection_id, chat.telegram_chat_id, body, "HTML", markup); }
}

const PREMIUM_PRICE_STARS = 100;
const PREMIUM_PERIOD_DAYS = 30;
function parsePremiumPayload(payload: string) {
  const match = /^flamexbot_premium:([0-9a-f-]{36}):([0-9a-f-]{36})$/i.exec(payload);
  return match?.[1] ?? null;
}
function parseCommandProtectionPayload(payload: string) {
  const match = /^flamexbot_addon:command_protection:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(payload);
  return match?.[1] ?? null;
}
function parseWheelPayload(payload: string) {
  const match = /^flamexbot_wheel:([0-9a-f-]{36}):([0-9a-f-]{36})$/i.exec(payload);
  return match?.[1] ?? null;
}
async function sendDonationInvoice(chatId: number, telegramUserId: number, starsAmount: number) {
  if (!admin) throw new Error("Database is unavailable");
  if (!Number.isSafeInteger(starsAmount) || starsAmount < 1 || starsAmount > 10000) {
    await sendRichTelegramMessage(chatId, "Укажи сумму от 1 до 10 000 ⭐. Например: <code>/donate 100</code>.", "HTML");
    return;
  }
  const { data: profile, error } = await admin.from("profiles")
    .select("id,telegram_id,is_banned").eq("telegram_id", String(telegramUserId)).maybeSingle();
  if (error) throw error;
  if (!profile?.id || profile.telegram_id !== String(telegramUserId)) {
    await sendRichTelegramMessage(chatId, "Сначала привяжи Telegram к аккаунту FLAMEXBOT в Mini App.", "HTML");
    return;
  }
  if (profile.is_banned) {
    await sendRichTelegramMessage(chatId, "⛔ Для заблокированного аккаунта поддержка через Stars недоступна.", "HTML");
    return;
  }
  const { data: donationInvoiceAllowed, error: donationLimitError } = await admin.rpc(
    "consume_flamexbot_donation_invoice_limit",
    { p_user_id: profile.id },
  );
  if (donationLimitError) throw donationLimitError;
  if (donationInvoiceAllowed !== true) {
    await sendRichTelegramMessage(chatId, "Слишком много счетов поддержки. Попробуй снова через 10 минут.", "HTML");
    return;
  }
  const payload = `flamexbot_donation:${profile.id}:${starsAmount}:${crypto.randomUUID()}`;
  const { error: insertError } = await admin.from("flamexbot_donations").insert({
    user_id: profile.id, telegram_user_id: String(telegramUserId),
    invoice_payload: payload, stars_amount: starsAmount, currency: "XTR", status: "pending",
  });
  if (insertError) throw insertError;
  try {
    await telegram("sendInvoice", {
      chat_id: chatId, title: "Поддержка FLAMEXBOT",
      description: "Добровольная поддержка проекта. Спасибо за вклад в развитие FLAMEXBOT!",
      payload, currency: "XTR",
      prices: [{ label: `Поддержка · ${starsAmount} ⭐`, amount: starsAmount }],
    });
  } catch (error) {
    await admin.from("flamexbot_donations").delete().eq("invoice_payload", payload).eq("status", "pending");
    throw error;
  }
}

async function sendTierInvoice(chatId: number, telegramUserId: number) {
  if (!admin) throw new Error("Database is unavailable");
  const { data: profile, error } = await admin.from("profiles").select("id,telegram_id,is_banned").eq("telegram_id", String(telegramUserId)).maybeSingle();
  if (error) throw error;
  if (!profile?.id) { await sendRichTelegramMessage(chatId, `${tgEmoji("warning")} <b>Сначала привяжи Telegram.</b> Открой профиль FLAMEXBOT и заверши привязку этого аккаунта.`, "HTML"); return; }
  if (profile.is_banned) { await sendRichTelegramMessage(chatId, "⛔ Аккаунт заблокирован. Покупка тарифа недоступна.", "HTML"); return; }
  const { data: current, error: currentError } = await admin.from("user_subscriptions").select("plan,expires_at").eq("user_id", profile.id).maybeSingle();
  if (currentError) throw currentError;
  const active = Boolean(current && (!current.expires_at || new Date(current.expires_at).getTime() > Date.now()));
  if (active && !current.expires_at) {
    await sendRichTelegramMessage(chatId, `${tgEmoji("success")} <b>У тебя уже бессрочный тариф.</b> Покупка не требуется.`, "HTML");
    return;
  }
  const payload = `flamexbot_premium:${profile.id}:${crypto.randomUUID()}`;
  await telegram("sendInvoice", {
    chat_id: chatId, title: "FLAMEXBOT Premium",
    description: "FLAMEXBOT Premium на 30 дней: Premium-инструменты и 2 бесплатные прокрутки колеса каждую неделю.",
    payload, currency: "XTR", prices: [{ label: "Premium · 30 дней", amount: PREMIUM_PRICE_STARS }],
  });
}

function stickerPackTitleWithoutAttribution(value: unknown) {
  return String(value ?? "").replace(/\s*\|\s*by\s+@flamexgame$/i, "").trim();
}
function escapeStickerHtml(value: unknown) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
async function renderStickerPackTelegramMenu(chatId: number | string, telegramUserId: number | string, messageId?: number) {
  if (!admin) throw new Error("База данных FLAMEXBOT недоступна.");
  const { data: packs, error } = await admin.from("flamexbot_sticker_packs")
    .select("id,sticker_set_name,expected_title,remove_bot_attribution,created_at")
    .eq("telegram_user_id", String(telegramUserId)).eq("is_active", true)
    .order("created_at", { ascending: true });
  if (error) throw error;
  const rows = packs ?? [];
  const keyboard: any[][] = [];
  if (rows.length) {
    for (const pack of rows.slice(0, 20)) {
      keyboard.push([{ text: "🖼 " + String(pack.expected_title || "Стикер-пак").slice(0, 42), callback_data: "fx:stickerpacks:open:" + pack.id }]);
    }
  } else {
    keyboard.push([{ text: "Создать первый набор", web_app: { url: APP_URL } }]);
  }
  keyboard.push([{ text: "Открыть редактор Mini App", web_app: { url: APP_URL } }]);
  const text = rows.length
    ? "<b>🖼 Управление стикер-паками</b>\n\nВыбери набор, чтобы открыть действия. Все изменения синхронизируются с Mini App."
    : "<b>🖼 Стикер-паки</b>\n\nУ тебя пока нет зарегистрированных наборов. Создай первый набор в редакторе или добавь стикер командой <code>.sticker</code> в Telegram Business.";
  if (messageId) {
    try {
      await telegram("editMessageText", {
        chat_id: chatId, message_id: messageId, text, parse_mode: "HTML",
        reply_markup: { inline_keyboard: keyboard },
        disable_web_page_preview: true,
      });
      return;
    } catch (editError) {
      console.warn("Sticker menu message edit skipped:", (editError as any)?.message ?? editError);
    }
  }
  await sendRichTelegramMessage(chatId, text, "HTML", { inline_keyboard: keyboard });
}
async function showTelegramStickerPack(chatId: number | string, packId: string, messageId?: number) {
  if (!admin) throw new Error("База данных FLAMEXBOT недоступна.");
  const { data: pack, error } = await admin.from("flamexbot_sticker_packs")
    .select("id,telegram_user_id,sticker_set_name,expected_title,remove_bot_attribution")
    .eq("id", packId).eq("is_active", true).maybeSingle();
  if (error) throw error;
  if (!pack) throw new Error("Стикер-пак не найден.");
  const set = await telegram("getStickerSet", { name: pack.sticker_set_name });
  const title = String(set.title || pack.expected_title || "Стикер-пак");
  const count = Array.isArray(set.stickers) ? set.stickers.length : 0;
  const paid = pack.remove_bot_attribution === true;
  const keyboard = [
    [{ text: "Открыть стикер-пак", url: "https://t.me/addstickers/" + pack.sticker_set_name }],
    [{ text: "➕ Добавить стикер", callback_data: "fx:stickerpacks:add:" + pack.id },
     { text: "✏️ Название", callback_data: "fx:stickerpacks:rename:" + pack.id }],
    [{ text: "🗑 Удалить стикер", callback_data: "fx:stickerpacks:delete:" + pack.id }],
    [paid
      ? { text: "✓ Подпись отключена", callback_data: "fx:stickerpacks:noop" }
      : { text: "Убрать подпись · 30 ⭐", callback_data: "fx:stickerpacks:buy:" + pack.id }],
    [{ text: "Редактор Mini App", web_app: { url: APP_URL } }],
    [{ text: "← Мои стикер-паки", callback_data: "fx:stickerpacks:list" }],
  ];
  const text = "<b>🖼 " + escapeStickerHtml(title) + "</b>\n\n"
    + "<b>Стикеров:</b> " + count + "\n"
    + "<b>Подпись FLAMEXBOT:</b> " + (paid ? "отключена" : "включена") + "\n\n"
    + "Выбери действие ниже. Изменения применяются к тому же набору, который отображается в Mini App.";
  if (messageId) {
    try {
      await telegram("editMessageText", {
        chat_id: chatId, message_id: messageId, text, parse_mode: "HTML",
        reply_markup: { inline_keyboard: keyboard }, disable_web_page_preview: true,
      });
      return;
    } catch (editError) {
      console.warn("Sticker pack menu edit skipped:", (editError as any)?.message ?? editError);
    }
  }
  await sendRichTelegramMessage(chatId, text, "HTML", { inline_keyboard: keyboard });
}
async function createStickerAttributionInvoice(chatId: number | string, telegramUserId: number | string, packId: string) {
  if (!admin) throw new Error("База данных FLAMEXBOT недоступна.");
  const { data: pack, error: packError } = await admin.from("flamexbot_sticker_packs")
    .select("id,telegram_user_id,sticker_set_name,expected_title,remove_bot_attribution")
    .eq("id", packId).eq("telegram_user_id", String(telegramUserId)).eq("is_active", true).maybeSingle();
  if (packError) throw packError;
  if (!pack) throw new Error("Стикер-пак не найден или не принадлежит этому аккаунту.");
  if (pack.remove_bot_attribution === true) {
    await sendRichTelegramMessage(chatId, "✓ Подпись уже отключена для этого набора.", "HTML");
    return;
  }
  const nowIso = new Date().toISOString();
  await admin.from("flamexbot_sticker_pack_payments").update({ status: "expired" })
    .eq("sticker_pack_id", pack.id).eq("status", "pending").lte("valid_until", nowIso);
  const { data: payerProfile, error: payerProfileError } = await admin.from("profiles")
    .select("id,telegram_id,is_banned").eq("telegram_id", String(telegramUserId)).maybeSingle();
  if (payerProfileError) throw payerProfileError;
  if (!payerProfile?.id || payerProfile.telegram_id !== String(telegramUserId) || payerProfile.is_banned) {
    throw new Error("Для оплаты нужен активный аккаунт FLAMEXBOT с привязанным Telegram.");
  }
  let { data: payment, error: paymentError } = await admin.from("flamexbot_sticker_pack_payments")
    .select("invoice_payload,valid_until")
    .eq("sticker_pack_id", pack.id).eq("telegram_user_id", String(telegramUserId))
    .eq("status", "pending").gt("valid_until", nowIso)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (paymentError) throw paymentError;
  if (!payment) {
    const payload = "flamexbot_sticker_attribution:" + pack.id + ":" + crypto.randomUUID();
    const { data: inserted, error: insertError } = await admin.from("flamexbot_sticker_pack_payments").insert({
      sticker_pack_id: pack.id,
      user_id: payerProfile.id,
      telegram_user_id: String(telegramUserId),
      invoice_payload: payload,
      currency: "XTR",
      total_amount: 30,
      status: "pending",
      valid_until: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    }).select("invoice_payload,valid_until").single();
    if (insertError) throw insertError;
    payment = inserted;
  }
  const invoiceUrl = await telegram("createInvoiceLink", {
    title: "Убрать подпись FLAMEXBOT",
    description: "Убери видимую подпись by @flamexgame из названия выбранного стикер-пака.",
    payload: payment.invoice_payload,
    provider_token: "",
    currency: "XTR",
    prices: [{ label: "Убрать подпись бота", amount: 30 }],
    start_parameter: "sticker-attribution",
  });
  await sendRichTelegramMessage(chatId,
    "<b>Убрать подпись FLAMEXBOT</b>\n\nСтоимость: <b>30 ⭐</b>. Опция удалит подпись из отображаемого названия набора. Технический адрес Telegram останется прежним.",
    "HTML",
    { inline_keyboard: [[{ text: "Оплатить 30 ⭐", url: String(invoiceUrl) }], [{ text: "← Назад к набору", callback_data: "fx:stickerpacks:open:" + pack.id }]] });
}
async function handleStickerPacksCallback(query: any) {
  const data = String(query?.data ?? "");
  const telegramUserId = String(query?.from?.id ?? "");
  const chatId = query?.message?.chat?.id ?? query?.from?.id;
  const messageId = query?.message?.message_id;
  if (!telegramUserId || !chatId) return;
  try {
    await telegram("answerCallbackQuery", { callback_query_id: query.id });
  } catch (ackError) {
    console.warn("Sticker menu callback acknowledgement skipped:", (ackError as any)?.message ?? ackError);
  }
  if (data === "fx:stickerpacks:noop") return;
  if (data === "fx:stickerpacks:list") {
    await renderStickerPackTelegramMenu(chatId, telegramUserId, messageId);
    return;
  }
  const match = /^fx:stickerpacks:(open|add|rename|delete|buy):([0-9a-f-]{36})$/i.exec(data);
  if (!match) {
    const delMatch = /^fx:stickerpacks:del:([0-9a-f-]{36}):(\d+)$/i.exec(data);
    const pageMatch = /^fx:stickerpacks:delpage:([0-9a-f-]{36}):(\d+)$/i.exec(data);
    const parsed = delMatch || pageMatch;
    if (!parsed) return;
    const { data: pack, error } = await admin.from("flamexbot_sticker_packs")
      .select("id,telegram_user_id,sticker_set_name,expected_title")
      .eq("id", parsed[1]).eq("telegram_user_id", telegramUserId).eq("is_active", true).maybeSingle();
    if (error) throw error;
    if (!pack) throw new Error("Стикер-пак не найден.");
    const set = await telegram("getStickerSet", { name: pack.sticker_set_name });
    const stickers = set.stickers ?? [];
    if (delMatch) {
      const index = Number(delMatch[2]);
      if (!Number.isInteger(index) || index < 0 || index >= stickers.length) throw new Error("Стикер больше не найден. Обнови список.");
      if (stickers.length <= 1) throw new Error("В наборе должен остаться хотя бы один стикер.");
      await telegram("deleteStickerFromSet", { sticker: stickers[index].file_id });
      const { error: metadataDeleteError } = await admin.from("flamexbot_sticker_metadata")
        .delete().eq("sticker_pack_id", pack.id).eq("sticker_file_unique_id", stickers[index].file_unique_id);
      if (metadataDeleteError) console.warn("Telegram menu sticker metadata cleanup failed:", metadataDeleteError.message);
      await sendRichTelegramMessage(chatId, "Стикер удалён из набора Telegram.", "HTML", {
        inline_keyboard: [[{ text: "Открыть меню набора", callback_data: "fx:stickerpacks:open:" + pack.id }]],
      });
      return;
    }
    const offset = Number(pageMatch?.[2] ?? 0);
    const slice = stickers.slice(offset, offset + 20);
    const keyboard = slice.map((sticker: any, i: number) => [{
      text: (sticker.emoji || "✨") + " Удалить #" + (offset + i + 1),
      callback_data: "fx:stickerpacks:del:" + pack.id + ":" + (offset + i),
    }]);
    const navigation: any[] = [];
    if (offset > 0) navigation.push({ text: "← Назад", callback_data: "fx:stickerpacks:delpage:" + pack.id + ":" + Math.max(0, offset - 20) });
    if (offset + 20 < stickers.length) navigation.push({ text: "Далее →", callback_data: "fx:stickerpacks:delpage:" + pack.id + ":" + (offset + 20) });
    if (navigation.length) keyboard.push(navigation);
    keyboard.push([{ text: "← К набору", callback_data: "fx:stickerpacks:open:" + pack.id }]);
    const text = "<b>Удаление стикера</b>\n\nВыбери элемент для удаления. В наборе: " + stickers.length + ".";
    try {
      await telegram("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", reply_markup: { inline_keyboard: keyboard } });
    } catch {
      await sendRichTelegramMessage(chatId, text, "HTML", { inline_keyboard: keyboard });
    }
    return;
  }
  const action = match[1];
  const packId = match[2];
  const { data: pack, error } = await admin.from("flamexbot_sticker_packs")
    .select("id,telegram_user_id,sticker_set_name,expected_title,remove_bot_attribution")
    .eq("id", packId).eq("telegram_user_id", telegramUserId).eq("is_active", true).maybeSingle();
  if (error) throw error;
  if (!pack) throw new Error("Стикер-пак не найден или не принадлежит этому аккаунту.");
  if (action === "open") {
    await showTelegramStickerPack(chatId, packId, messageId);
    return;
  }
  if (action === "buy") {
    await createStickerAttributionInvoice(chatId, telegramUserId, packId);
    return;
  }
  if (action === "add" || action === "rename") {
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const { error: sessionError } = await admin.from("flamexbot_sticker_menu_sessions").upsert({
      telegram_user_id: telegramUserId, sticker_pack_id: packId, action, expires_at: expiresAt,
    }, { onConflict: "telegram_user_id" });
    if (sessionError) throw sessionError;
    if (action === "rename") {
      await sendRichTelegramMessage(chatId, "Отправь новое название набора одним сообщением. Запрос действует 5 минут.", "HTML", { force_reply: true, input_field_placeholder: "Название стикер-пака" });
    } else {
      await sendRichTelegramMessage(chatId, "Отправь сюда фотографию или статический стикер. Я добавлю его в выбранный набор. Поддерживаются изображения PNG/JPG/WEBP до 20 МБ. Запрос действует 5 минут.", "HTML", { force_reply: true, input_field_placeholder: "Пришли изображение или стикер" });
    }
    return;
  }
  if (action === "delete") {
    const set = await telegram("getStickerSet", { name: pack.sticker_set_name });
    const stickers = set.stickers ?? [];
    if (!stickers.length) throw new Error("Набор пуст.");
    const keyboard = stickers.slice(0, 20).map((sticker: any, index: number) => [{
      text: (sticker.emoji || "✨") + " Удалить #" + (index + 1),
      callback_data: "fx:stickerpacks:del:" + pack.id + ":" + index,
    }]);
    if (stickers.length > 20) keyboard.push([{ text: "Далее →", callback_data: "fx:stickerpacks:delpage:" + pack.id + ":20" }]);
    keyboard.push([{ text: "← К набору", callback_data: "fx:stickerpacks:open:" + pack.id }]);
    const text = "<b>Выбери стикер для удаления</b>\n\nВ наборе: " + stickers.length + ".";
    try {
      await telegram("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", reply_markup: { inline_keyboard: keyboard } });
    } catch {
      await sendRichTelegramMessage(chatId, text, "HTML", { inline_keyboard: keyboard });
    }
  }
}
async function handleStickerPackPendingMessage(message: any) {
  if (!admin || !message?.chat?.id || !message?.from?.id || message.chat.type !== "private" || message.from.is_bot) return false;
  const telegramUserId = String(message.from.id);
  const { data: pending, error } = await admin.from("flamexbot_sticker_menu_sessions")
    .select("telegram_user_id,sticker_pack_id,action,expires_at")
    .eq("telegram_user_id", telegramUserId).maybeSingle();
  if (error) throw error;
  if (!pending) return false;
  if (new Date(pending.expires_at).getTime() <= Date.now()) {
    await admin.from("flamexbot_sticker_menu_sessions").delete().eq("telegram_user_id", telegramUserId);
    await sendRichTelegramMessage(message.chat.id, "Время действия запроса истекло. Открой управление стикер-паками ещё раз.", "HTML");
    return true;
  }
  const { data: pack, error: packError } = await admin.from("flamexbot_sticker_packs")
    .select("id,sticker_set_name,expected_title,remove_bot_attribution")
    .eq("id", pending.sticker_pack_id).eq("telegram_user_id", telegramUserId).eq("is_active", true).maybeSingle();
  if (packError) throw packError;
  if (!pack) {
    await admin.from("flamexbot_sticker_menu_sessions").delete().eq("telegram_user_id", telegramUserId);
    await sendRichTelegramMessage(message.chat.id, "Выбранный стикер-пак больше недоступен.", "HTML");
    return true;
  }
  if (pending.action === "rename") {
    const titleInput = String(message.text ?? "").trim();
    if (!titleInput || titleInput.startsWith("/")) return false;
    const suffix = pack.remove_bot_attribution ? " Стикер пак" : " Стикер пак | by @flamexgame";
    const base = titleInput.replace(/\s*Стикер пак\s*$/i, "").replace(/\s*\|\s*by\s+@flamexgame$/i, "").trim();
    const title = Array.from(base).slice(0, 64 - Array.from(suffix).length).join("").trim() + suffix;
    if (!base) {
      await sendRichTelegramMessage(message.chat.id, "Название не должно быть пустым. Отправь новое название.", "HTML");
      return true;
    }
    await telegram("setStickerSetTitle", { name: pack.sticker_set_name, title });
    const { error: saveError } = await admin.from("flamexbot_sticker_packs").update({
      expected_title: title, last_checked_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString(),
    }).eq("id", pack.id);
    if (saveError) throw saveError;
    await admin.from("flamexbot_sticker_menu_sessions").delete().eq("telegram_user_id", telegramUserId);
    await sendRichTelegramMessage(message.chat.id, "Название стикер-пака обновлено.", "HTML", {
      inline_keyboard: [[{ text: "Открыть управление", callback_data: "fx:stickerpacks:open:" + pack.id }]],
    });
    return true;
  }
  if (pending.action === "add") {
    let stickerFile: File | null = null;
    const fileId = message.photo?.length ? String(message.photo[message.photo.length - 1].file_id) : "";
    const uploadedSticker = message.sticker;
    if (uploadedSticker) {
      const format = uploadedSticker.is_animated ? "animated" : uploadedSticker.is_video ? "video" : "static";
      await telegram("addStickerToSet", {
        user_id: Number(telegramUserId), name: pack.sticker_set_name,
        sticker: { sticker: uploadedSticker.file_id, format, emoji_list: [uploadedSticker.emoji || "✨"] },
      });
    } else if (fileId) {
      const info = await getTelegramFileInfo(fileId);
      if (!info?.file_path || Number(info.file_size || 0) > 20 * 1024 * 1024) throw new Error("Фото отсутствует или превышает 20 МБ.");
      const download = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + info.file_path, { signal: AbortSignal.timeout(15000) });
      if (!download.ok) throw new Error("Не удалось скачать фотографию из Telegram.");
      const bytes = new Uint8Array(await download.arrayBuffer());
      const { Image } = await import("npm:imagescript@3.20.3");
      const image = await Image.decode(bytes);
      const side = Math.min(image.width, image.height);
      image.crop(Math.floor((image.width - side) / 2), Math.floor((image.height - side) / 2), side, side).resize(512, 512);
      let stickerBytes = new Uint8Array();
      for (const colors of [256, 192, 128, 96, 64, 48, 32, 16]) {
        stickerBytes = await image.encodePNG({ colors, compression: 9, dither: "none" });
        if (stickerBytes.byteLength <= 512 * 1024) break;
      }
      if (!stickerBytes.byteLength || stickerBytes.byteLength > 512 * 1024) throw new Error("Не удалось сжать изображение до 512 КБ.");
      const form = new FormData();
      form.set("user_id", telegramUserId);
      form.set("name", pack.sticker_set_name);
      form.set("sticker_file", new File([stickerBytes], "flamex-sticker.png", { type: "image/png" }));
      form.set("sticker", JSON.stringify({ sticker: "attach://sticker_file", format: "static", emoji_list: ["✨"] }));
      const response = await fetch(API + "/addStickerToSet", { method: "POST", body: form, signal: AbortSignal.timeout(20000) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.description || "Telegram не добавил стикер.");
    } else {
      await sendRichTelegramMessage(message.chat.id, "Пришли фотографию или стикер, а не текст.", "HTML");
      return true;
    }
    try {
      const updatedSet = await telegram("getStickerSet", { name: pack.sticker_set_name });
      const lastSticker = updatedSet?.stickers?.[updatedSet.stickers.length - 1];
      if (lastSticker?.file_unique_id) {
        const { error: metadataSaveError } = await admin.from("flamexbot_sticker_metadata").upsert({
          sticker_pack_id: pack.id,
          telegram_user_id: telegramUserId,
          sticker_file_unique_id: lastSticker.file_unique_id,
          sticker_file_id: lastSticker.file_id,
          emoji_list: lastSticker.emoji ? [lastSticker.emoji] : ["✨"],
          keywords: [],
          position: (updatedSet.stickers.length || 1) - 1,
          updated_at: new Date().toISOString(),
        }, { onConflict: "sticker_pack_id,sticker_file_unique_id" });
        if (metadataSaveError) console.warn("Telegram added sticker metadata save failed:", metadataSaveError.message);
      }
    } catch (metadataSyncError) {
      console.warn("Telegram added sticker metadata sync skipped:", (metadataSyncError as any)?.message ?? metadataSyncError);
    }
    await admin.from("flamexbot_sticker_menu_sessions").delete().eq("telegram_user_id", telegramUserId);
    await admin.from("flamexbot_sticker_packs").update({
      last_checked_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString(),
    }).eq("id", pack.id);
    await sendRichTelegramMessage(message.chat.id, "Стикер добавлен в выбранный набор Telegram.", "HTML", {
      inline_keyboard: [[{ text: "Открыть управление", callback_data: "fx:stickerpacks:open:" + pack.id }]],
    });
    return true;
  }
  return false;
}

async function handlePreCheckout(query: any) {
  let ok = false;
  let rejectionMessage = "Счёт недействителен или устарел. Создай новый счёт в FLAMEXBOT.";
  try {
    if (admin && query.currency === "XTR") {
      const payload = String(query.invoice_payload ?? "");
      if (payload.startsWith("flamexbot_donation:")) {
        const { data: order, error: orderError } = await admin.from("flamexbot_donations")
          .select("user_id,telegram_user_id,stars_amount,currency,status,created_at")
          .eq("invoice_payload", payload).maybeSingle();
        if (orderError) throw orderError;
        if (order && order.currency === "XTR" && order.status === "pending"
            && order.stars_amount === query.total_amount
            && new Date(order.created_at).getTime() > Date.now() - 30 * 60 * 1000
            && order.telegram_user_id === String(query.from?.id)) {
          const { data: profile, error: profileError } = await admin.from("profiles")
            .select("id,telegram_id,is_banned").eq("id", order.user_id).maybeSingle();
          if (profileError) throw profileError;
          ok = Boolean(profile && profile.telegram_id === String(query.from?.id) && !profile.is_banned);
        }
      } else if (payload.startsWith("flamexbot_sticker_attribution:") && query.total_amount === 30) {
        const { data: order, error: orderError } = await admin.from("flamexbot_sticker_pack_payments")
          .select("user_id,telegram_user_id,sticker_pack_id,currency,total_amount,status,valid_until")
          .eq("invoice_payload", payload).maybeSingle();
        if (orderError) throw orderError;
        if (order && order.currency === "XTR" && order.total_amount === 30 && order.status === "pending"
            && new Date(order.valid_until).getTime() > Date.now()
            && order.telegram_user_id === String(query.from?.id)) {
          const { data: profile, error: profileError } = await admin.from("profiles")
            .select("id,telegram_id,is_banned").eq("id", order.user_id).maybeSingle();
          if (profileError) throw profileError;
          const { data: pack, error: packError } = await admin.from("flamexbot_sticker_packs")
            .select("id,telegram_user_id,remove_bot_attribution").eq("id", order.sticker_pack_id).maybeSingle();
          if (packError) throw packError;
          ok = Boolean(profile && profile.telegram_id === String(query.from?.id) && !profile.is_banned
            && pack && pack.telegram_user_id === String(query.from?.id) && pack.remove_bot_attribution !== true);
        }
      } else {
      const premiumUserId = parsePremiumPayload(payload);
      const tierUserId = premiumUserId;
      const expectedTierAmount = PREMIUM_PRICE_STARS;
      if (tierUserId && query.total_amount === expectedTierAmount) {
        const { data: profile, error } = await admin.from("profiles")
          .select("id,telegram_id,is_banned").eq("id", tierUserId).maybeSingle();
        if (error) throw error;
        const { data: current, error: currentError } = await admin.from("user_subscriptions")
          .select("plan,expires_at").eq("user_id", tierUserId).maybeSingle();
        if (currentError) throw currentError;
        const currentActive = Boolean(current && (!current.expires_at || new Date(current.expires_at).getTime() > Date.now()));
        const isLifetime = Boolean(current && !current.expires_at && current.plan === "premium");
        if (isLifetime) rejectionMessage = "У тебя уже бессрочная подписка. Повторная покупка не требуется.";
        ok = Boolean(profile && !profile.is_banned && profile.telegram_id === String(query.from?.id) && !isLifetime);
      } else if (parseCommandProtectionPayload(payload) && query.total_amount === 15) {
        const { data: order, error: orderError } = await admin.from("flamexbot_addon_star_payments")
          .select("user_id,telegram_user_id,addon_code,currency,total_amount,period_days,status,valid_until")
          .eq("invoice_payload", payload).maybeSingle();
        if (orderError) throw orderError;
        if (order && order.addon_code === "command_protection" && order.currency === "XTR"
            && order.total_amount === 15 && order.period_days === 5 && order.status === "pending"
            && new Date(order.valid_until).getTime() > Date.now()
            && order.telegram_user_id === String(query.from?.id)) {
          const { data: profile, error: profileError } = await admin.from("profiles")
            .select("id,telegram_id,is_banned").eq("id", order.user_id).maybeSingle();
          if (profileError) throw profileError;
          ok = Boolean(profile && !profile.is_banned && profile.telegram_id === String(query.from?.id));
        }
      } else {
        const walletMatch = /^flamexbot_wallet:([0-9a-f-]{36}):(\d+):([0-9a-f-]{36})$/i.exec(payload);
        if (walletMatch) {
          const userId = walletMatch[1];
          const stars = Number(walletMatch[2]);
          const { data: profile, error: profileError } = await admin.from("profiles")
            .select("id,telegram_id,is_banned").eq("id", userId).maybeSingle();
          if (profileError) throw profileError;
          ok = Boolean(stars >= 5 && stars <= 5000 && query.total_amount === stars
            && profile && !profile.is_banned && profile.telegram_id === String(query.from?.id));
        }
      }
      }
      if (!ok && parseWheelPayload(payload)) {
        const { data: order, error: orderError } = await admin.from("flamexbot_wheel_orders")
          .select("user_id,telegram_user_id,status,price_stars").eq("invoice_payload",payload).maybeSingle();
        if (orderError) throw orderError;
        if (order && order.status === "pending" && order.price_stars === query.total_amount && order.telegram_user_id === String(query.from?.id)) {
          const { data: profile, error: profileError } = await admin.from("profiles")
            .select("telegram_id,is_banned").eq("id",order.user_id).maybeSingle();
          if (profileError) throw profileError;
          ok = Boolean(profile && !profile.is_banned && profile.telegram_id === String(query.from?.id));
        }
      }
    }
  } catch (error) { console.error("pre-checkout validation:", error?.message ?? error); }
  await telegram("answerPreCheckoutQuery", { pre_checkout_query_id: query.id, ok, ...(!ok ? { error_message: rejectionMessage } : {}) });
}
async function refundTelegramStarsPayment(telegramUserId: number, chargeId: string) {
  try {
    await telegram("refundStarPayment", { user_id: telegramUserId, telegram_payment_charge_id: chargeId });
  } catch (error) {
    const message = String(error?.message ?? error ?? "");
    if (!/ALREADY_REFUNDED|already refunded/i.test(message)) throw error;
  }
}

async function refundAndRecordStarsPayment(args: {
  userId: string;
  telegramUserId: string;
  invoicePayload: string;
  paymentKind: "premium" | "wheel" | "command_protection";
  currency: string;
  totalAmount: number;
  chargeId: string;
  providerChargeId?: string | null;
  reason: string;
}) {
  if (!admin) throw new Error("Database is unavailable while recording Stars refund");
  const { error: prepareError } = await admin.rpc("prepare_flamexbot_star_refund", {
    p_telegram_payment_charge_id: args.chargeId,
    p_user_id: args.userId,
    p_telegram_user_id: args.telegramUserId,
    p_invoice_payload: args.invoicePayload,
    p_payment_kind: args.paymentKind,
    p_currency: args.currency,
    p_total_amount: args.totalAmount,
    p_provider_payment_charge_id: args.providerChargeId ?? null,
    p_reason: args.reason,
  });
  if (prepareError) throw prepareError;

  // Persist refund intent before contacting Telegram. A retry can safely resume it.
  await refundTelegramStarsPayment(Number(args.telegramUserId), args.chargeId);
  const { data: completed, error: completeError } = await admin.rpc("complete_flamexbot_star_refund", {
    p_telegram_payment_charge_id: args.chargeId,
  });
  if (completeError || completed !== true) {
    throw completeError ?? new Error("Could not finalize Stars refund record");
  }
}

async function sendPaymentNotificationOnce(
  userId: string,
  notificationType: string,
  dataFilter: Record<string, unknown>,
  chatId: number | string,
  body: string,
  replyMarkup?: Record<string, unknown>,
) {
  if (!admin) return;
  const { data: notice, error: noticeError } = await admin.from("notifications")
    .select("id").eq("user_id", userId).eq("type", notificationType)
    .contains("data", dataFilter)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (noticeError) {
    console.warn("Could not locate payment notification; queued delivery will handle it:", noticeError.message);
    return;
  }
  if (!notice?.id) {
    // The payment RPC may not have produced a notification; there is no queue row to race with.
    try { await sendRichTelegramMessage(chatId, body, "HTML", replyMarkup); }
    catch (error) { console.warn("Payment confirmation send failed:", (error as any)?.message ?? error); }
    return;
  }

  const claimToken = crypto.randomUUID();
  const { data: claimed, error: claimError } = await admin.rpc("claim_flamexbot_telegram_notification_by_id", {
    p_notification_id: notice.id,
    p_user_id: userId,
    p_claim_token: claimToken,
  });
  const ownsClaim = Array.isArray(claimed)
    && claimed.some((item: any) => item?.notification_id === notice.id);
  if (claimError || !ownsClaim) {
    if (claimError) console.warn("Could not claim payment notification:", claimError.message);
    return;
  }

  try {
    await sendRichTelegramMessage(chatId, body, "HTML", replyMarkup);
  } catch (error) {
    const reason = String((error as any)?.message ?? error);
    const outcomeUnknown = error instanceof TypeError || /timeout|timed out|network|connection reset|aborted/i.test(reason);
    if (!outcomeUnknown) {
      const { error: releaseError } = await admin.rpc("release_flamexbot_telegram_notification_claims", {
        p_claim_token: claimToken,
      });
      if (releaseError) console.warn("Could not release failed payment notification claim:", releaseError.message);
    }
    console.warn("Payment confirmation send failed:", reason);
    return;
  }

  const { data: marked, error: markError } = await admin.rpc("mark_flamexbot_telegram_notification_delivered", {
    p_notification_id: notice.id,
    p_claim_token: claimToken,
  });
  if (markError || marked !== true) {
    console.warn("Could not confirm payment notification delivery:", markError?.message ?? "claim token no longer owns notification");
  }
}

async function handleSuccessfulPayment(message: any) {
  if (!admin || !message?.from?.id || !message?.successful_payment) return;
  const payment = message.successful_payment;
  const invoicePayload = String(payment.invoice_payload ?? "");
  const chargeId = String(payment.telegram_payment_charge_id ?? "");
  if (chargeId) {
    const { data: refundRows, error: refundLookupError } = await admin.rpc("get_flamexbot_star_refund_status", {
      p_telegram_payment_charge_id: chargeId,
    });
    if (refundLookupError) throw refundLookupError;
    const recordedRefund = Array.isArray(refundRows) ? refundRows[0] : null;
    if (recordedRefund) {
      if (recordedRefund.invoice_payload !== invoicePayload
          || recordedRefund.telegram_user_id !== String(message.from.id)) {
        throw new Error("Refunded Telegram charge does not match the repeated payment update");
      }
      await refundTelegramStarsPayment(Number(message.from.id), chargeId);
      const { error: completeError } = await admin.rpc("complete_flamexbot_star_refund", {
        p_telegram_payment_charge_id: chargeId,
      });
      if (completeError) throw completeError;
      console.log("Resumed previously recorded Stars refund", chargeId);
      return;
    }
  }
  if (invoicePayload.startsWith("flamexbot_donation:")) {
    if (payment.currency !== "XTR" || !chargeId || !Number.isSafeInteger(payment.total_amount)) {
      throw new Error("Donation Stars payment is malformed");
    }
    const { data: applied, error: applyError } = await admin.rpc("apply_flamexbot_donation", {
      p_invoice_payload: invoicePayload, p_telegram_user_id: String(message.from.id),
      p_telegram_payment_charge_id: chargeId,
      p_provider_payment_charge_id: payment.provider_payment_charge_id ?? null,
      p_currency: payment.currency, p_total_amount: payment.total_amount,
    });
    if (applyError) throw applyError;
    if (applied?.applied === true) {
      const currentTitle = applied.current_title ? String(applied.current_title).replace(/[&<>"]/g, (c: string) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
      }[c] as string)) : null;
      const titleLine = currentTitle ? `\nТекущий титул: <b>${currentTitle}</b>.` : "";
      const unlockedLine = Array.isArray(applied.unlocked_titles) && applied.unlocked_titles.length
        ? `\nОткрыто новых титулов: <b>${applied.unlocked_titles.length}</b>.` : "";
      const donationUserId = /^flamexbot_donation:([0-9a-f-]{36}):/i.exec(invoicePayload)?.[1] ?? "";
      await sendPaymentNotificationOnce(
        donationUserId,
        "donation_received",
        { donation_id: applied.donation_id },
        message.chat.id,
        `⭐ <b>Спасибо за поддержку FLAMEXBOT!</b>\nЗачислено: <b>${Number(applied.stars_amount)} ⭐</b>.\nВсего: <b>${Number(applied.total_stars)} ⭐</b>.${titleLine}${unlockedLine}`,
        { inline_keyboard: [[{ text: "Открыть FLAMEXBOT", web_app: { url: APP_URL } }]] },
      );
    } else {
      console.log("Donation payment update already applied", chargeId);
    }
    return;
  }
  if (invoicePayload.startsWith("flamexbot_sticker_attribution:")) {
    if (payment.currency !== "XTR" || payment.total_amount !== 30 || !chargeId) {
      throw new Error("Sticker attribution Stars payment mismatch");
    }
    const { data: order, error: orderError } = await admin.from("flamexbot_sticker_pack_payments")
      .select("user_id,telegram_user_id,sticker_pack_id,status,total_amount,currency")
      .eq("invoice_payload", invoicePayload).maybeSingle();
    if (orderError) throw orderError;
    if (!order || order.telegram_user_id !== String(message.from.id)
        || order.total_amount !== 30 || order.currency !== "XTR") {
      throw new Error("Sticker attribution payment does not match the payer or invoice");
    }
    const { data: applied, error: applyError } = await admin.rpc("apply_flamexbot_sticker_attribution_payment", {
      p_invoice_payload: invoicePayload,
      p_telegram_user_id: String(message.from.id),
      p_telegram_payment_charge_id: chargeId,
      p_provider_payment_charge_id: payment.provider_payment_charge_id ?? null,
      p_currency: payment.currency,
      p_total_amount: payment.total_amount,
    });
    if (applyError) throw applyError;
    if (applied === true) {
      const { data: paidPack, error: paidPackError } = await admin.from("flamexbot_sticker_packs")
        .select("sticker_set_name,expected_title")
        .eq("id", order.sticker_pack_id).maybeSingle();
      if (paidPackError) console.warn("Paid sticker pack title lookup failed:", paidPackError.message);
      if (paidPack?.sticker_set_name && paidPack?.expected_title) {
        try {
          await telegram("setStickerSetTitle", {
            name: paidPack.sticker_set_name,
            title: paidPack.expected_title,
          });
          await admin.from("flamexbot_sticker_packs").update({
            last_checked_at: new Date().toISOString(),
            last_error: null,
            updated_at: new Date().toISOString(),
          }).eq("id", order.sticker_pack_id);
        } catch (titleSyncError) {
          // The minute maintenance cycle will retry from the persisted expected_title.
          console.warn("Paid sticker title update deferred to maintenance:", (titleSyncError as any)?.message ?? titleSyncError);
        }
      }
      await sendRichTelegramMessage(message.chat.id,
        "⭐ <b>Оплата прошла успешно!</b> Видимая подпись FLAMEXBOT удалена из названия стикер-пака. Покупка сохранена за твоим аккаунтом.",
        "HTML", { inline_keyboard: [[{ text: "Управление стикер-паком", callback_data: "fx:stickerpacks:open:" + order.sticker_pack_id }]] });
    } else {
      console.log("Sticker attribution payment was already applied", chargeId);
    }
    return;
  }
  const walletMatch = /^flamexbot_wallet:([0-9a-f-]{36}):(\d+):([0-9a-f-]{36})$/i.exec(invoicePayload);
  if (walletMatch) {
    const userId = walletMatch[1];
    const stars = Number(walletMatch[2]);
    if (payment.currency !== "XTR" || payment.total_amount !== stars || !chargeId || stars < 5 || stars > 5000) {
      throw new Error("Wallet Stars payment mismatch");
    }
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,telegram_id,is_banned").eq("id", userId).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.telegram_id !== String(message.from.id) || profile.is_banned) {
      throw new Error("Wallet payer does not match an active profile");
    }
    const { data: balance, error: creditError } = await admin.rpc("credit_flamexbot_wallet_service", {
      p_user_id: userId, p_amount: stars * 2, p_reason: `Пополнение через Telegram Stars (${stars} ⭐)`,
      p_source: "telegram_stars", p_reference: chargeId,
      p_metadata: { stars, telegram_payment_charge_id: chargeId, invoice_payload: invoicePayload },
    });
    if (creditError) throw creditError;
    await sendRichTelegramMessage(message.chat.id,
      `💰 <b>Баланс пополнен!</b>\nНачислено: <b>${stars * 2} монет</b> (${stars} ⭐).\nБаланс: <b>${balance} монет</b>.`,
      "HTML", { inline_keyboard: [[{ text: "Открыть баланс", web_app: { url: APP_URL } }]] });
    return;
  }
  const wheelUserId = parseWheelPayload(invoicePayload);
  if (wheelUserId) {
    if (payment.currency !== "XTR" || payment.total_amount !== 5 || !payment.telegram_payment_charge_id) throw new Error("Wheel payment mismatch");
    const { data: order, error: orderError } = await admin.from("flamexbot_wheel_orders")
      .select("id,user_id,telegram_user_id,status").eq("invoice_payload",invoicePayload).maybeSingle();
    if (orderError) throw orderError;
    if (!order || order.user_id !== wheelUserId || order.telegram_user_id !== String(message.from.id)) throw new Error("Wheel order does not match payer");
    if (order.status === "paid") return;
    if (order.status === "refunded") {
      await refundAndRecordStarsPayment({
        userId: wheelUserId,
        telegramUserId: String(message.from.id),
        invoicePayload,
        paymentKind: "wheel",
        currency: payment.currency,
        totalAmount: payment.total_amount,
        chargeId: payment.telegram_payment_charge_id,
        providerChargeId: payment.provider_payment_charge_id ?? null,
        reason: "wheel_order_already_refunded",
      });
      return;
    }
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,telegram_id,is_banned").eq("id",wheelUserId).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.telegram_id !== String(message.from.id)) throw new Error("Wheel payer does not match profile");
    if (profile.is_banned) {
      const { error: refundOrderError } = await admin.from("flamexbot_wheel_orders")
        .update({
          status: "refunded",
          telegram_payment_charge_id: payment.telegram_payment_charge_id,
          provider_payment_charge_id: payment.provider_payment_charge_id ?? null,
          paid_at: new Date().toISOString(),
        }).eq("id", order.id).eq("status", "pending");
      if (refundOrderError) throw refundOrderError;
      await refundAndRecordStarsPayment({
        userId: wheelUserId,
        telegramUserId: String(message.from.id),
        invoicePayload,
        paymentKind: "wheel",
        currency: payment.currency,
        totalAmount: payment.total_amount,
        chargeId: payment.telegram_payment_charge_id,
        providerChargeId: payment.provider_payment_charge_id ?? null,
        reason: "account_banned",
      });
      try { await sendRichTelegramMessage(message.chat.id,"Оплата возвращена: аккаунт заблокирован.","HTML"); }
      catch (notifyError) { console.warn("Could not send wheel refund notice:", (notifyError as any)?.message ?? notifyError); }
      return;
    }
    const {data:prize,error:prizeError}=await admin.rpc("apply_flamexbot_wheel_payment",{
      p_invoice_payload:invoicePayload,p_telegram_user_id:String(message.from.id),
      p_telegram_payment_charge_id:payment.telegram_payment_charge_id,
      p_provider_payment_charge_id:payment.provider_payment_charge_id??null,
      p_currency:payment.currency,p_total_amount:payment.total_amount
    });
    if(prizeError)throw prizeError;
    if(prize?.applied !== true) return;
    await sendPaymentNotificationOnce(
      wheelUserId,
      "wheel_prize",
      { wheel_order_id: order.id },
      message.chat.id,
      `${tgEmoji("sparkles")} <b>Колесо фортуны!</b>\nТвоя награда: <b>${String(prize?.prize_label??"Награда начислена")}</b>.\nОткрой FLAMEXBOT, чтобы посмотреть результат.`,
      {inline_keyboard:[[{text:"Открыть FLAMEXBOT",web_app:{url:APP_URL}}]]},
    );
    return;
  }
  const addonUserId = parseCommandProtectionPayload(invoicePayload);
  if (addonUserId) {
    if (payment.currency !== "XTR" || payment.total_amount !== 15 || !payment.telegram_payment_charge_id) {
      throw new Error("Successful Telegram Stars payment did not match a command protection invoice");
    }
    const { data: order, error: orderError } = await admin.from("flamexbot_addon_star_payments")
      .select("user_id,telegram_user_id,addon_code,total_amount,period_days,status")
      .eq("invoice_payload", invoicePayload).maybeSingle();
    if (orderError) throw orderError;
    if (!order || order.user_id !== addonUserId || order.addon_code !== "command_protection"
        || order.telegram_user_id !== String(message.from.id) || order.total_amount !== 15 || order.period_days !== 5) {
      throw new Error("Command protection payment does not match its invoice");
    }
    const { data: addonProfile, error: addonProfileError } = await admin.from("profiles")
      .select("id,telegram_id,is_banned,ban_reason").eq("id", addonUserId).maybeSingle();
    if (addonProfileError) throw addonProfileError;
    if (!addonProfile || addonProfile.telegram_id !== String(message.from.id)) {
      throw new Error("Telegram payment sender does not match the command protection account");
    }
    if (order.status === "paid") return;
    if (order.status === "refunded" || addonProfile.is_banned || order.status !== "pending") {
      if (order.status !== "refunded") {
        const { error: refundRecordError } = await admin.from("flamexbot_addon_star_payments")
          .update({
            status: "refunded",
            telegram_payment_charge_id: payment.telegram_payment_charge_id,
            provider_payment_charge_id: payment.provider_payment_charge_id ?? null,
            paid_at: new Date().toISOString(),
          }).eq("invoice_payload", invoicePayload).in("status", ["pending","failed"]);
        if (refundRecordError) throw refundRecordError;
      }
      await refundAndRecordStarsPayment({
        userId: addonUserId,
        telegramUserId: String(message.from.id),
        invoicePayload,
        paymentKind: "command_protection",
        currency: payment.currency,
        totalAmount: payment.total_amount,
        chargeId: payment.telegram_payment_charge_id,
        providerChargeId: payment.provider_payment_charge_id ?? null,
        reason: addonProfile.is_banned ? "account_banned" : "invoice_not_payable",
      });
      try { await sendRichTelegramMessage(message.chat.id, "⛔ Оплата дополнения возвращена: аккаунт заблокирован или счёт недействителен.", "HTML"); }
      catch (notifyError) { console.warn("Could not send add-on refund notice:", (notifyError as any)?.message ?? notifyError); }
      return;
    }
    const { data: applied, error: applyError } = await admin.rpc("apply_flamexbot_command_protection_payment", {
      p_invoice_payload: invoicePayload,
      p_telegram_user_id: String(message.from.id),
      p_telegram_payment_charge_id: payment.telegram_payment_charge_id,
      p_provider_payment_charge_id: payment.provider_payment_charge_id ?? null,
      p_currency: payment.currency,
      p_total_amount: payment.total_amount,
    });
    if (applyError) {
      const reason = String(applyError.message ?? applyError);
      if (/Command protection account is unavailable|Command protection invoice is not payable/i.test(reason)) {
        const { error: refundRecordError } = await admin.from("flamexbot_addon_star_payments")
          .update({
            status: "refunded",
            telegram_payment_charge_id: payment.telegram_payment_charge_id,
            provider_payment_charge_id: payment.provider_payment_charge_id ?? null,
            paid_at: new Date().toISOString(),
          }).eq("invoice_payload", invoicePayload).eq("status", "pending");
        if (refundRecordError) throw refundRecordError;
        await refundAndRecordStarsPayment({
          userId: addonUserId,
          telegramUserId: String(message.from.id),
          invoicePayload,
          paymentKind: "command_protection",
          currency: payment.currency,
          totalAmount: payment.total_amount,
          chargeId: payment.telegram_payment_charge_id,
          providerChargeId: payment.provider_payment_charge_id ?? null,
          reason: "account_or_invoice_unavailable",
        });
        try { await sendRichTelegramMessage(message.chat.id, "⛔ Счёт больше недействителен. Оплата возвращена.", "HTML"); }
        catch (notifyError) { console.warn("Could not send add-on refund notice:", (notifyError as any)?.message ?? notifyError); }
        return;
      }
      throw applyError;
    }
    if (applied === true) {
      await sendRichTelegramMessage(message.chat.id,
        `${tgEmoji("success")} <b>Защита от команд активирована!</b>\nНа ваш аккаунт нельзя применять команды FLAMEXBOT в течение 5 дней. Основатель проекта сохраняет доступ к командам на всех аккаунтах.`,
        "HTML");
    }
    return;
  }

  const premiumUserId = parsePremiumPayload(invoicePayload);
  const userId = premiumUserId;
  const plan = "premium";
  const expectedAmount = PREMIUM_PRICE_STARS;
  if (!userId || payment.currency !== "XTR" || payment.total_amount !== expectedAmount || !payment.telegram_payment_charge_id) {
    throw new Error("Successful Telegram Stars payment did not match a Premium invoice");
  }
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("id,telegram_id,is_banned,ban_reason").eq("id", userId).maybeSingle();
  if (profileError) throw profileError;
  if (!profile || profile.telegram_id !== String(message.from.id)) throw new Error("Telegram payment sender does not match the FLAMEXBOT account");
  if (profile.is_banned) {
    await refundAndRecordStarsPayment({
      userId,
      telegramUserId: String(message.from.id),
      invoicePayload,
      paymentKind: plan,
      currency: payment.currency,
      totalAmount: payment.total_amount,
      chargeId: payment.telegram_payment_charge_id,
      providerChargeId: payment.provider_payment_charge_id ?? null,
      reason: "account_banned",
    });
    try { await sendRichTelegramMessage(message.chat.id, "⛔ Аккаунт заблокирован. Оплата тарифа автоматически возвращена.", "HTML"); }
    catch (notifyError) { console.warn("Could not send subscription refund notice:", (notifyError as any)?.message ?? notifyError); }
    return;
  }
  const { data: applied, error: applyError } = await admin.rpc("apply_flamexbot_tier_payment", {
    p_user_id: userId,
    p_telegram_user_id: String(message.from.id),
    p_invoice_payload: payment.invoice_payload,
    p_telegram_payment_charge_id: payment.telegram_payment_charge_id,
    p_provider_payment_charge_id: payment.provider_payment_charge_id ?? null,
    p_currency: payment.currency,
    p_total_amount: payment.total_amount,
    p_period_days: PREMIUM_PERIOD_DAYS,
    p_plan: plan,
  });
  if (applyError) {
    const reason = String(applyError.message ?? applyError);
    if (/Lifetime subscription is already active/i.test(reason)) {
      await refundAndRecordStarsPayment({
        userId,
        telegramUserId: String(message.from.id),
        invoicePayload,
        paymentKind: plan,
        currency: payment.currency,
        totalAmount: payment.total_amount,
        chargeId: payment.telegram_payment_charge_id,
        providerChargeId: payment.provider_payment_charge_id ?? null,
        reason: "subscription_state_changed_after_precheckout",
      });
      try { await sendRichTelegramMessage(message.chat.id, "⛔ Состояние тарифа изменилось до завершения оплаты. Деньги автоматически возвращены.", "HTML"); }
      catch (notifyError) { console.warn("Could not send subscription refund notice:", (notifyError as any)?.message ?? notifyError); }
      return;
    }
    throw applyError;
  }
  if (applied === true) {
    await sendPaymentNotificationOnce(
      userId,
      "subscription_activated",
      { payment_charge_id: payment.telegram_payment_charge_id },
      message.chat.id,
      `${tgEmoji("star")} <b>Оплата прошла успешно!</b> FLAMEXBOT Premium активирован на 30 дней. Тебе доступны 2 бесплатные прокрутки каждую неделю.`,
    );
  }
}

const TELEGRAM_DELIVERABLE_NOTIFICATION_TYPES = [
  "weekly_wheel_spins",
  "subscription_activated",
  "donation_received",
  "wheel_prize",
  "referral_reward",
  "trial_activated",
  "account_banned",
  "account_unbanned",
  "verified",
  "unverified",
  "premium_granted",
  "premium_revoked",
  "badge_granted",
  "badge_revoked",
  "business_connected",
  "business_disconnected",
];

async function deliverPendingTelegramNotifications(telegramUserId: number | string, privateChatId: number | string) {
  if (!admin) return;
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("id").eq("telegram_id", String(telegramUserId)).maybeSingle();
  if (profileError) {
    console.warn("Could not load notification recipient:", profileError.message);
    return;
  }
  if (!profile?.id) return;

  // Atomically reserve pending notifications so concurrent Telegram updates cannot send the same rows.
  const claimToken = crypto.randomUUID();
  const { data: pending, error: pendingError } = await admin.rpc("claim_flamexbot_telegram_notifications", {
    p_user_id: profile.id,
    p_claim_token: claimToken,
    p_limit: 8,
  });
  if (pendingError) {
    console.warn("Could not claim pending bot notifications:", pendingError.message);
    return;
  }

  for (const item of pending ?? []) {
    try {
      const title = String(item.title ?? "Уведомление FLAMEXBOT");
      const body = String(item.body ?? "");
      await sendRichTelegramMessage(privateChatId, "📬 " + title + (body ? "\n\n" + body : ""));
    } catch (error) {
      // A network timeout can happen after Telegram accepted the message, so keep the lease in that ambiguous case.
      const reason = String((error as any)?.message ?? error);
      const outcomeUnknown = error instanceof TypeError || /timeout|timed out|network|connection reset|aborted/i.test(reason);
      if (!outcomeUnknown) {
        const { error: releaseError } = await admin.rpc("release_flamexbot_telegram_notification_claims", {
          p_claim_token: claimToken,
        });
        if (releaseError) console.warn("Could not release failed notification claims:", releaseError.message);
      }
      console.warn("Bot notification delivery stopped:", reason);
      break;
    }

    const { data: marked, error: markError } = await admin.rpc("mark_flamexbot_telegram_notification_delivered", {
      p_notification_id: item.notification_id,
      p_claim_token: claimToken,
    });
    if (markError || marked !== true) {
      // Do not release the claim after a successful send: that could cause an immediate duplicate.
      console.warn("Could not confirm bot notification delivery:", markError?.message ?? "claim token no longer owns notification");
      break;
    }
  }
}

async function saveBotInboxMessage(message: any) {
  if (!admin || message?.chat?.type !== "private" || !message?.chat?.id || !message?.message_id || !message?.from?.id || message.from.is_bot) return;
  const media=messageMedia(message),caption=messageContent(message);
  const content=media.type==="text"?caption:JSON.stringify({_fx_media:1,caption,file_id:media.fileId,file_name:message.document?.file_name??message.audio?.file_name??message.video?.file_name??null,mime_type:message.document?.mime_type??message.audio?.mime_type??message.video?.mime_type??null});
  const now=new Date((message.date??Math.floor(Date.now()/1000))*1000).toISOString();
  const {data:chat,error:chatError}=await admin.from("flamexbot_bot_inbox_chats").upsert({
    telegram_chat_id:String(message.chat.id),telegram_user_id:String(message.from.id),username:message.from.username??null,
    first_name:message.from.first_name??null,last_name:message.from.last_name??null,last_message_preview:content.slice(0,240),
    last_message_at:now,updated_at:new Date().toISOString()
  },{onConflict:"telegram_chat_id"}).select("id,unread_count").single();
  if(chatError)throw chatError;
  const {data:inserted,error:messageError}=await admin.from("flamexbot_bot_inbox_messages").upsert({
    inbox_chat_id:chat.id,telegram_message_id:message.message_id,direction:"incoming",content,message_type:media.type,created_at:now
  },{onConflict:"inbox_chat_id,telegram_message_id",ignoreDuplicates:true}).select("id");
  if(messageError)throw messageError;
  if(inserted?.length){
    const {error:unreadError}=await admin.from("flamexbot_bot_inbox_chats").update({
      unread_count:Number(chat.unread_count||0)+1,updated_at:new Date().toISOString()
    }).eq("id",chat.id);
    if(unreadError)throw unreadError;
  }
}

async function refreshBusinessConnectionByTelegramId(telegramUserId: string) {
  const { data: current, error } = await admin.from("flamexbot_business_connections")
    .select("connection_id,is_enabled,rights,connected_at,reconnected_welcome_pending")
    .eq("telegram_user_id", String(telegramUserId)).maybeSingle();
  if (error) throw error;
  if (!current?.connection_id) return current ?? null;
  try {
    const live = await telegram("getBusinessConnection", { business_connection_id: current.connection_id });
    await saveBusinessConnection(live);
  } catch (refreshError) {
    console.warn("Live Business connection refresh failed:", String((refreshError as any)?.message ?? refreshError));
  }
  const { data: latest, error: latestError } = await admin.from("flamexbot_business_connections")
    .select("connection_id,is_enabled,rights,connected_at,reconnected_welcome_pending")
    .eq("telegram_user_id", String(telegramUserId)).maybeSingle();
  if (latestError) throw latestError;
  return latest ?? current;
}
async function isRequiredChannelMember(telegramUserId: string | number, forceRefresh = false) {
  if (!telegramUserId || !/^\d+$/.test(String(telegramUserId))) return false;
  const key = String(telegramUserId);
  const cached = !forceRefresh ? channelMembershipCache.get(key) : null;
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const member = await telegram("getChatMember", { chat_id: "@flamexbot1", user_id: Number(telegramUserId) });
  const status = String(member?.status ?? "");
  const value = ["creator", "administrator", "member"].includes(status) ||
    (status === "restricted" && member?.is_member === true);
  rememberCacheValue(channelMembershipCache, key, value, value ? 25_000 : 5_000);
  return value;
}
async function hasRegisteredMiniAppProfile(telegramUserId: string | number) {
  return (await getTelegramProfileAccess(telegramUserId)).registered;
}
async function sendMiniAppRegistrationPrompt(chatId: number | string) {
  await sendRichTelegramMessage(chatId, "✅ Подписка подтверждена. Для доступа к функциям FLAMEXBOT сначала создай аккаунт в Mini App.", "HTML", {
    inline_keyboard: [[{ text: "Зарегистрироваться в Mini App", web_app: { url: APP_URL } }]],
  });
}
function requiredSubscriptionMarkup() {
  return { inline_keyboard: [
    [{ text: "Подписаться на канал", url: "https://t.me/flamexbot1" }],
    [{ text: "Я подписался — проверить", callback_data: "fx:check_subscription" }],
  ] };
}
async function sendRequiredSubscriptionPrompt(chatId: number | string, technicalError = false) {
  const title = technicalError
    ? "⚠️ Не удалось проверить подписку через Telegram. Попробуй ещё раз чуть позже."
    : "🔒 Для использования FLAMEXBOT обязательна подписка на канал @flamexbot1.";
  await sendRichTelegramMessage(chatId, title + "\n\n1. Подпишись на канал.\n2. Нажми «Я подписался — проверить».\n3. После проверки откроется FLAMEXBOT.", "HTML", requiredSubscriptionMarkup());
}



function buildFlamexInlineArticle(
  id: string,
  title: string,
  description: string,
  message: string,
  buttons: Array<Array<Record<string, unknown>>> = [],
) {
  return {
    type: "article",
    id,
    title,
    description,
    input_message_content: {
      message_text: message,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    },
    ...(buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {}),
  };
}
async function processTelegramUpdate(update: any) {
  const startedAt=Date.now();
  let outcome: "success" | "error" | "timeout" = "success";
  try {
    console.log("telegram update received", JSON.stringify({
      update_id: update.update_id ?? null,
      update_types: Object.keys(update).filter((key) => key !== "update_id"),
      business_enabled: update.business_connection?.is_enabled ?? null,
      business_user_id: update.business_connection?.user?.id != null ? String(update.business_connection.user.id) : null,
    }));
    // Fast-path Business commands before unrelated inbox, notification, and moderation work.
    // An update already delivered to this webhook remains usable even if another bot deletes
    // the original message moments later. Dispatch from the captured update immediately.
    const earlyBusinessMessage = update.business_message;
    const earlyText = typeof earlyBusinessMessage?.text === "string" ? earlyBusinessMessage.text.trim() : "";
    const earlyCommand = isBusinessCommandText(earlyText);
    if (earlyBusinessMessage?.chat?.type === "private" && earlyCommand && earlyBusinessMessage.from?.id != null) {
      const earlyConnection = await ensureBusinessConnection(earlyBusinessMessage.business_connection_id);
      const earlySenderIsOwner = String(earlyBusinessMessage.from.id) === String(earlyConnection?.telegram_user_id ?? "");
      if (earlySenderIsOwner && earlyConnection?.is_enabled) {
        const earlyOwnerId = String(earlyConnection.telegram_user_id);
        try {
          const [isMember, ownerAccess] = await Promise.all([
            isRequiredChannelMember(earlyOwnerId),
            getTelegramProfileAccess(earlyOwnerId),
          ]);
          if (!isMember) {
            try { await sendRequiredSubscriptionPrompt(Number(earlyOwnerId)); } catch (sendError) { console.warn("Early Business subscription prompt failed:", String((sendError as any)?.message ?? sendError)); }
            return new Response("OK", { status: 200 });
          }
          if (!ownerAccess.registered) {
            try { await sendMiniAppRegistrationPrompt(Number(earlyOwnerId)); } catch (sendError) { console.warn("Early Business registration prompt failed:", String((sendError as any)?.message ?? sendError)); }
            return new Response("OK", { status: 200 });
          }
          if (ownerAccess.ban) {
            console.warn("Ignored Business command from banned FLAMEXBOT owner", earlyConnection.telegram_user_id);
            return new Response("OK", { status: 200 });
          }
        } catch (accessError) {
          console.error("Early Business access check failed:", String((accessError as any)?.message ?? accessError));
          try { await sendRequiredSubscriptionPrompt(Number(earlyOwnerId), true); } catch {}
          return new Response("OK", { status: 200 });
        }
        const earlyCommandName = earlyText.slice(1).split(/\s+/)[0].replace(/@\w+$/, "").toLowerCase();
        console.log("business command captured at webhook ingress", JSON.stringify({
          command: earlyCommandName, chat_id: String(earlyBusinessMessage.chat.id),
          message_id: earlyBusinessMessage.message_id, update_id: update.update_id ?? null,
        }));
        try {
          const commandStartedAt = Date.now();
          const earlyHandled = await handleBusinessChatCommand(
            earlyBusinessMessage, earlyBusinessMessage.business_connection_id, earlyConnection,
          );
          console.log("FLAMEXBOT_COMMAND_DURATION", JSON.stringify({
            command: earlyCommandName, duration_ms: Date.now() - commandStartedAt,
            handled: Boolean(earlyHandled),
          }));
          if (earlyHandled) {
            // Remove only the owner's command after it runs; never remove the bot's reply.
            if (earlyConnection.rights?.can_delete_sent_messages === true) {
              // The reply has already been sent; do not make webhook completion wait for cleanup.
              EdgeRuntime.waitUntil((async () => {
                try {
                  await telegram("deleteBusinessMessages", {
                    business_connection_id: earlyBusinessMessage.business_connection_id,
                    chat_id: String(earlyBusinessMessage.chat.id),
                    message_ids: [earlyBusinessMessage.message_id],
                  });
                } catch (deleteCommandError) {
                  console.warn("Command message cleanup skipped:", (deleteCommandError as any)?.message ?? deleteCommandError);
                }
              })());
            }
            console.log("business command processed from early capture", JSON.stringify({
              command: earlyCommandName, handled: true, message_id: earlyBusinessMessage.message_id,
            }));
            return new Response("OK", { status: 200 });
          }
        } catch (commandError) {
          const reason = String((commandError as any)?.message ?? commandError ?? "Неизвестная ошибка").slice(0, 240);
          console.error("Early Business command failed", JSON.stringify({
            command: earlyCommandName, chat_id: String(earlyBusinessMessage.chat.id), error: reason,
          }));
          try {
            const safeReason = reason.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            await sendBusinessReply(
              earlyBusinessMessage.business_connection_id, earlyBusinessMessage.chat.id,
              `${tgEmoji("warning")} <b>Команда .${earlyCommandName} не выполнена</b>\nПричина: ${safeReason}\nПопробуй ещё раз позже.`,
              "HTML",
            );
          } catch (replyError) {
            console.error("Could not report early Business command failure:", (replyError as any)?.message ?? replyError);
          }
          return new Response("OK", { status: 200 });
        }
      }
    }

    // Archive every ordinary Business message immediately on webhook ingress.
    // This preserves its payload if another bot deletes it before the slower processing path.
    const earlyArchiveMessage = update.business_message;
    const earlyArchiveText = typeof earlyArchiveMessage?.text === "string" ? earlyArchiveMessage.text.trim() : "";
    const earlyArchiveIsCommand = isBusinessCommandText(earlyArchiveText);
    if (earlyArchiveMessage?.chat?.type === "private" && earlyArchiveMessage?.from?.id != null
        && !earlyArchiveIsCommand && !earlyArchiveMessage.sender_business_bot?.id) {
      try {
        await ensureBusinessConnection(earlyArchiveMessage.business_connection_id);
        const { data: archiveConnection, error: archiveConnectionError } = await admin.from("flamexbot_business_connections")
          .select("profile_id,telegram_user_id,connection_id,is_enabled,rights")
          .eq("connection_id", earlyArchiveMessage.business_connection_id).maybeSingle();
        if (archiveConnectionError) throw archiveConnectionError;
        if (archiveConnection?.is_enabled) {
          await saveBusinessMessage(earlyArchiveMessage, archiveConnection, true);
          console.log("Business message archived at webhook ingress", JSON.stringify({
            chat_id: String(earlyArchiveMessage.chat.id),
            message_id: earlyArchiveMessage.message_id,
            direction: String(earlyArchiveMessage.from.id) === String(archiveConnection.telegram_user_id) ? "outbound" : "inbound",
            update_id: update.update_id ?? null,
          }));
        }
      } catch (archiveError) {
        console.error("Early Business message archive failed", JSON.stringify({
          chat_id: String(earlyArchiveMessage.chat.id),
          message_id: earlyArchiveMessage.message_id,
          error: String((archiveError as any)?.message ?? archiveError).slice(0, 240),
        }));
        if (isRetryableTelegramError(archiveError)) throw archiveError;
      }
    }

    const directTelegramUserId =
      update.message?.from?.id ??
      update.callback_query?.from?.id ??
      update.pre_checkout_query?.from?.id ??
      update.business_connection?.user?.id;
    if (directTelegramUserId != null && String(directTelegramUserId) !== FOUNDER_TELEGRAM_ID && !update.message?.successful_payment && !["group", "supergroup"].includes(String(update.message?.chat?.type || ""))) {
      const banCheckStartedAt = Date.now();
      const ban = await getTelegramBan(directTelegramUserId);
      if (Date.now() - banCheckStartedAt >= 180) console.log("flamexbot stage slow", JSON.stringify({ stage: "ban_check", duration_ms: Date.now() - banCheckStartedAt }));
      if (ban) {
        if (update.message?.chat?.type === "private") {
          await sendRichTelegramMessage(update.message.chat.id, `⛔ FLAMEXBOT: доступ ограничен. ${ban.reason}`);
        }
        if (update.callback_query?.id) {
          await telegram("answerCallbackQuery", {
            callback_query_id: update.callback_query.id,
            text: "Аккаунт заблокирован администрацией FLAMEXBOT.",
            show_alert: true,
          });
        }
        console.warn("Blocked Telegram update from banned FLAMEXBOT user", String(directTelegramUserId));
        return new Response("OK", { status: 200 });
      }
    }
    const isStartEntry = update.message?.chat?.type === "private" && /^\/(?:start|app)(?:@\w+)?(?:\s|$)/i.test(String(update.message.text ?? "").trim());
    const isSubscriptionCheck = update.callback_query?.data === "fx:check_subscription";
    let accessTelegramUserId = update.message?.from?.id ?? update.callback_query?.from?.id ?? update.pre_checkout_query?.from?.id ?? null;
    if (accessTelegramUserId == null && update.business_message?.business_connection_id) {
      const { data: ownerConnection, error: ownerLookupError } = await admin.from("flamexbot_business_connections")
        .select("telegram_user_id").eq("connection_id", update.business_message.business_connection_id).maybeSingle();
      if (ownerLookupError) throw ownerLookupError;
      accessTelegramUserId = ownerConnection?.telegram_user_id ?? null;
    }
    if (accessTelegramUserId == null && update.deleted_business_messages?.business_connection_id) {
      const { data: ownerConnection, error: ownerLookupError } = await admin.from("flamexbot_business_connections")
        .select("telegram_user_id").eq("connection_id", update.deleted_business_messages.business_connection_id).maybeSingle();
      if (ownerLookupError) throw ownerLookupError;
      accessTelegramUserId = ownerConnection?.telegram_user_id ?? null;
    }
    if (accessTelegramUserId != null && !isStartEntry && !isSubscriptionCheck && !update.business_connection && !update.message?.successful_payment && !["group", "supergroup"].includes(String(update.message?.chat?.type || ""))) {
      let subscribed = false;
      let registered = false;
      try {
        [subscribed, registered] = await Promise.all([
          isRequiredChannelMember(accessTelegramUserId),
          hasRegisteredMiniAppProfile(accessTelegramUserId),
        ]);
      } catch (accessError) {
        console.error("Required channel membership check failed:", String((accessError as any)?.message ?? accessError));
        // Access must be verified; fail closed and let Telegram retry later.
        return new Response("Temporary channel membership check failure", { status: 503 });
      }
      if (!subscribed) {
        const targetChat = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? accessTelegramUserId;
        try { await sendRequiredSubscriptionPrompt(targetChat); } catch (sendError) { console.warn("Could not send subscription prompt:", String((sendError as any)?.message ?? sendError)); }
        return new Response("OK", { status: 200 });
      }
      if (!registered) {
        const targetChat = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? accessTelegramUserId;
        try { await sendMiniAppRegistrationPrompt(targetChat); } catch (sendError) { console.warn("Could not send registration prompt:", String((sendError as any)?.message ?? sendError)); }
        return new Response("OK", { status: 200 });
      }
    }
    if (update.message?.chat?.type === "group" || update.message?.chat?.type === "supergroup") {
      await handleManagedGroupMessage(update.message);
    }
    if (update.my_chat_member?.chat?.type === "group" || update.my_chat_member?.chat?.type === "supergroup") {
      await handleManagedGroupBotStatus(update);
      return new Response("OK", { status: 200 });
    }
    if (update.message?.chat?.type === "private" && update.message.from?.id && !update.message.from.is_bot) {
      const telegramActor = update.message.from;
      const telegramActorId = String(telegramActor.id);
      const { data: actorProfile, error: actorProfileError } = await admin.from("profiles")
        .select("id,telegram_id,username").eq("telegram_id", telegramActorId).maybeSingle();
      if (actorProfileError) throw actorProfileError;
      if (actorProfile?.id) {
        const telegramUsername = String(telegramActor.username ?? "").trim() || null;
        let accountUsername = telegramUsername || actorProfile.username || ("tg_" + telegramActorId);
        if (telegramUsername) {
          const { data: usernameOwner, error: usernameError } = await admin.from("profiles")
            .select("id").eq("username", telegramUsername).neq("id", actorProfile.id).maybeSingle();
          if (usernameError) throw usernameError;
          if (usernameOwner) accountUsername = actorProfile.username || ("tg_" + telegramActorId);
        }
        const displayName = [telegramActor.first_name, telegramActor.last_name].filter(Boolean).join(" ").trim().slice(0, 80) || "Пользователь Telegram";
        const { error: syncError } = await admin.from("profiles").update({
          telegram_username: telegramUsername,
          username: accountUsername,
          display_name: displayName,
          updated_at: new Date().toISOString(),
        }).eq("id", actorProfile.id);
        if (syncError) console.warn("Telegram message profile sync skipped:", syncError.message);
      }
    }
    if (update.message?.chat?.type === "private" && update.message.from?.id) {
      const notificationUserId = update.message.from.id;
      const notificationChatId = update.message.chat.id;
      // Notifications are independent of the incoming message response. Keep delivery
      // inside the Edge Function lifetime without making commands wait for Telegram sends.
      EdgeRuntime.waitUntil((async () => {
        const notificationsStartedAt = Date.now();
        try {
          await deliverPendingTelegramNotifications(notificationUserId, notificationChatId);
        } catch (notificationError) {
          console.warn("Background notification delivery failed:", (notificationError as any)?.message ?? notificationError);
        } finally {
          const duration = Date.now() - notificationsStartedAt;
          if (duration >= 180) console.log("flamexbot stage slow", JSON.stringify({ stage: "pending_notifications_background", duration_ms: duration }));
        }
      })());
    }
    if (update.message?.chat?.type === "private" && update.message.from?.id && !update.message.successful_payment) {
      const handledStickerMenuMessage = await handleStickerPackPendingMessage(update.message);
      if (handledStickerMenuMessage) return new Response("OK", { status: 200 });
    }
    if (update.message?.chat?.type === "private" && update.message.from?.id && !update.message.from.is_bot && !update.message.successful_payment) {
      const supportHandled = await handleSupportIntakeMessage(update.message);
      if (supportHandled) return new Response("OK", { status: 200 });
      await saveBotInboxMessage(update.message);
    }
    if (String(update.callback_query?.data || "").startsWith("fx:support:")) {
      try { await handleSupportCallback(update.callback_query); }
      catch (supportError) {
        console.error("Support ticket callback failed:", (supportError as any)?.message || supportError);
        await sendRichTelegramMessage(update.callback_query.message?.chat?.id ?? update.callback_query.from.id, "Не удалось выполнить действие с обращением. Попробуй ещё раз позже.");
      }
    } else if (update.callback_query?.data === "fx:check_subscription") {
      const checkUserId = update.callback_query.from?.id;
      try {
        const subscribed = checkUserId != null && await isRequiredChannelMember(checkUserId);
        if (subscribed) {
          if (await hasRegisteredMiniAppProfile(checkUserId)) {
            await sendRichTelegramMessage(checkUserId, "✅ Подписка подтверждена! Ты уже зарегистрирован — можешь открыть FLAMEXBOT.", "HTML", {
              inline_keyboard: [[{ text: "Открыть FLAMEXBOT", web_app: { url: APP_URL } }]],
            });
          } else {
            await sendMiniAppRegistrationPrompt(checkUserId);
          }
        } else {
          await sendRequiredSubscriptionPrompt(checkUserId);
        }
      } catch (subscriptionError) {
        console.error("Subscription callback check failed:", String((subscriptionError as any)?.message ?? subscriptionError));
        if (checkUserId != null) await sendRequiredSubscriptionPrompt(checkUserId, true);
      }
    } else if (String(update.callback_query?.data ?? "").startsWith("fx:stickerpacks:")) {
      try { await handleStickerPacksCallback(update.callback_query); }
      catch (stickerMenuError) {
        const reason = String((stickerMenuError as any)?.message ?? stickerMenuError).slice(0, 180);
        console.error("Sticker pack Telegram menu failed:", reason);
        await sendRichTelegramMessage(update.callback_query.message?.chat?.id ?? update.callback_query.from.id,
          "⚠️ Не удалось выполнить действие со стикер-паком: " + escapeStickerHtml(reason), "HTML");
      }
    } else if (update.callback_query?.data === "fx:connect_guide") {
      await telegram("answerCallbackQuery",{callback_query_id:update.callback_query.id});
      const guideMarkup={inline_keyboard:[[{text:"Открыть FLAMEXBOT",web_app:{url:APP_URL}}]]};
      const {data:guideBanner,error:guideBannerError}=await admin.from("flamexbot_bot_banners")
        .select("image_url,caption,enabled").eq("banner_key","instruction").maybeSingle();
      if(guideBannerError)console.warn("Instruction banner settings unavailable:",guideBannerError.message);
      const guideText=guideBanner?.caption||`<b>Инструкция по подключению FLAMEXBOT</b>\n\n1. Открой Telegram → Настройки → Telegram Business.\n2. Выбери «Чат-боты» → «Добавить чат-бота».\n3. Найди FLAMEXBOT и подключи его.\n4. Разреши доступ к сообщениям и отправке ответов. Для автоматического удаления сообщений также включи право удаления.\n5. Вернись в Mini App → Профиль и проверь статус подключения.`;
      if(guideBanner?.enabled&&guideBanner.image_url)await telegram("sendPhoto",{chat_id:update.callback_query.message.chat.id,photo:guideBanner.image_url,caption:guideText.slice(0,1024),parse_mode:"HTML",reply_markup:guideMarkup});
      else await sendRichTelegramMessage(update.callback_query.message.chat.id,guideText,"HTML",guideMarkup);
    } else if (update.callback_query) {
      try { await handleBusinessActionCallback(update.callback_query); }
      catch (callbackError) {
        const callbackReason = String((callbackError as any)?.message ?? callbackError ?? "Ошибка действия").slice(0, 180);
        console.error("Business action callback failed after acknowledgement:", callbackReason);
        const callbackMessage = update.callback_query.message;
        if (callbackMessage?.chat?.id) {
          try {
            const notice = tgEmoji("warning") + " <b>Не удалось изменить настройку</b>\n" + callbackReason.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            if (callbackMessage.business_connection_id) await sendBusinessReply(callbackMessage.business_connection_id, callbackMessage.chat.id, notice, "HTML");
            else await sendRichTelegramMessage(callbackMessage.chat.id, notice, "HTML");
          } catch (noticeError) { console.warn("Could not report callback failure:", (noticeError as any)?.message ?? noticeError); }
        }
      }
    }
    if (update.message?.successful_payment) await handleSuccessfulPayment(update.message);
    if (update.message?.chat?.type === "private" && update.message.from?.id
        && /^\/premium(?:@\w+)?(?:\s|$)/i.test((update.message.text ?? "").trim())) {
      await sendTierInvoice(update.message.chat.id, update.message.from.id);
    }
    if (update.message?.chat?.type === "private" && update.message.from?.id
        && /^\/donate(?:@\w+)?(?:\s|$)/i.test(String(update.message.text ?? "").trim())) {
      const match = /^\/donate(?:@\w+)?(?:\s+(\d+))?\s*$/i.exec(String(update.message.text ?? "").trim());
      if (!match?.[1]) {
        await sendRichTelegramMessage(update.message.chat.id,
          "Поддержать FLAMEXBOT можно через Telegram Stars.\nУкажи сумму от 1 до 10 000 ⭐. Например: <code>/donate 100</code>.\nПожертвование добровольное.",
          "HTML");
      } else {
        await sendDonationInvoice(update.message.chat.id, update.message.from.id, Number(match[1]));
      }
    }
    if (update.message?.chat?.type === "private" && update.message.from?.id
        && /^\/(?:stickers|stickerpack)(?:@\w+)?(?:\s|$)/i.test(String(update.message.text ?? "").trim())) {
      await renderStickerPackTelegramMenu(update.message.chat.id, update.message.from.id);
    }
    if (update.message?.chat?.type === "private" && typeof update.message.text === "string" &&
        /^\/ping(?:@\w+)?(?:\s|$)/i.test(update.message.text.trim())) {
      await sendRichTelegramMessage(
        update.message.chat.id,
        `${tgEmoji("success")} <b>PONG!</b> Бот запущен, webhook принимает обновления.`,
        "HTML",
      );
    }

    if (update.message?.chat?.type === "private" && typeof update.message.text === "string" &&
        /^\/status(?:@\w+)?(?:\s|$)/i.test(update.message.text.trim())) {
      const telegramUserId=String(update.message.from?.id ?? "");
      const connection=await refreshBusinessConnectionByTelegramId(telegramUserId);
      const connected=Boolean(connection?.is_enabled);
      const canReply=connection?.rights?.can_reply===true;
      const canDelete=connection?.rights?.can_delete_all_messages===true;
      await sendRichTelegramMessage(
        update.message.chat.id,
        `<b>FLAMEXBOT · статус</b>\n\n${connected?"🟢 Telegram Business подключён":"🔴 Telegram Business не подключён"}\n${canReply?"✓":"✕"} Отправка ответов\n${canDelete?"✓":"✕"} Удаление сообщений\n\nПроверка команд: <code>.ping</code> или <code>/ping</code> прямо в Business-переписке.\nСправка: /help`,
        "HTML",
      );
    }

    if (update.message?.chat?.type === "private" && typeof update.message.text === "string" &&
        /^[./](inf|mute|afk|antimute|antimut|autoread|autotyping|autovoice|mutestick|antimat|timeprofile|bold|dumb|link|streak|copyp|qr|chatid|date|calc|upper|lower|reverse|count|wordcount|choose|roll|advertising|clone|panic|warn)(?:@\w+)?(?:\s|$)/i.test(update.message.text.trim())) {
      await sendRichTelegramMessage(
        update.message.chat.id,
        "Команда получена в личном чате с FLAMEXBOT, но здесь нет выбранного собеседника.\n\nЧтобы .bold, .dumb, .time, .mute и другие команды сработали, открой обычную личную переписку с нужным человеком и отправь команду прямо туда. FLAMEXBOT определит этот диалог автоматически.\n\nПроверка подключения здесь: /status. Справка: /help.",
        "HTML",
      );
    }


    if (update.message?.chat?.type === "private" && update.message.from?.id && typeof update.message.text === "string") {
      const privateCommand = update.message.text.trim().split(/\s+/)[0].replace(/^\/|@\w+$/g, "").toLowerCase();
      const privateUserId = String(update.message.from.id);
      if (privateCommand === "settings") {
        await sendRichTelegramMessage(update.message.chat.id,
          "<b>⚙️ Настройки FLAMEXBOT</b>\nОткрой Mini App, чтобы изменить профиль, приватность, тему и параметры аккаунта.",
          "HTML", { inline_keyboard: [[{ text: "Открыть настройки", web_app: { url: APP_URL } }]] });
      } else if (privateCommand === "info") {
        await sendRichTelegramMessage(update.message.chat.id,
          "<b>🔥 FLAMEXBOT</b>\nTelegram Business, управление стикер-паками, Mini App и групповой Inline Mode.\n\nВ группе можно вызвать <code>@Flamexgame</code> без добавления бота. Для совместного пака открой групповой Mini App из inline-результата.",
          "HTML", { inline_keyboard: [[{ text: "Открыть FLAMEXBOT", web_app: { url: APP_URL } }]] });
      } else if (privateCommand === "id") {
        const username = String(update.message.from.username ?? "").trim();
        await sendRichTelegramMessage(update.message.chat.id,
          "<b>Telegram ID</b>\nПользователь: <code>" + privateUserId + "</code>\nЧат: <code>" +
          String(update.message.chat.id) + "</code>\nUsername: " + (username ? "@" + username.replace(/&/g, "&amp;").replace(/</g, "&lt;") : "не указан"),
          "HTML");
      } else if (privateCommand === "time") {
        const now = new Date();
        const dateText = new Intl.DateTimeFormat("ru-RU", {
          timeZone: "Europe/Amsterdam", dateStyle: "full",
        }).format(now);
        const timeText = new Intl.DateTimeFormat("ru-RU", {
          timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
        }).format(now);
        await sendRichTelegramMessage(update.message.chat.id,
          "<b>🕒 Время сервера FLAMEXBOT</b>\n" + dateText + "\n<code>" + timeText + " · Europe/Amsterdam</code>",
          "HTML");
      } else if (privateCommand === "profile") {
        const { data: ownProfile, error: ownProfileError } = await admin.from("profiles")
          .select("username,display_name,telegram_username,created_at,is_banned")
          .eq("telegram_id", privateUserId).maybeSingle();
        if (ownProfileError) throw ownProfileError;
        if (!ownProfile) {
          await sendMiniAppRegistrationPrompt(update.message.chat.id);
        } else {
          await sendRichTelegramMessage(update.message.chat.id,
            "<b>👤 Твой профиль FLAMEXBOT</b>\nИмя: <b>" + String(ownProfile.display_name || "Пользователь").replace(/&/g,"&amp;").replace(/</g,"&lt;") +
            "</b>\nUsername: " + (ownProfile.telegram_username ? "@" + String(ownProfile.telegram_username).replace(/[^A-Za-z0-9_]/g,"") : "не указан") +
            "\nАккаунт создан: <code>" + new Date(ownProfile.created_at).toLocaleDateString("ru-RU", { timeZone: "Europe/Amsterdam" }) + "</code>",
            "HTML", { inline_keyboard: [[{ text: "Открыть полный профиль", web_app: { url: APP_URL } }]] });
        }
      }
    }


    if (update.message?.chat?.type === "private" && update.message.from?.id != null
        && String(update.message.from.id) === String(FOUNDER_TELEGRAM_ID)
        && /^\/(?:performance|perf)(?:@\w+)?(?:\s|$)/i.test(String(update.message.text ?? "").trim())) {
      const { data: performanceRows, error: performanceError } = await admin.from("flamexbot_telegram_command_metrics_24h")
        .select("command,total_updates,average_ms,p50_ms,p95_ms,errors,timeouts")
        .order("p95_ms", { ascending: false }).limit(12);
      if (performanceError) throw performanceError;
      const rows = performanceRows ?? [];
      const report = rows.length
        ? rows.map((row: any) =>
            "<code>" + String(row.command).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "</code> · n=" + Number(row.total_updates) +
            " · avg " + Number(row.average_ms) + " ms · P50 " + Number(row.p50_ms) +
            " ms · P95 " + Number(row.p95_ms) + " ms · errors " + Number(row.errors) +
            " · timeouts " + Number(row.timeouts)).join("\n")
        : "Пока нет сохранённых пользовательских webhook-измерений. Метрики появятся после поступления реальных обновлений Telegram.";
      await sendRichTelegramMessage(update.message.chat.id,
        "<b>FLAMEXBOT · производительность за 24 часа</b>\n" + report +
        "\n\nМетрики: среднее, P50, P95, ошибки и тайм-ауты.",
        "HTML");
    }

    if (update.message?.chat?.type === "private" && typeof update.message.text === "string" &&
        /^\/(help|commands)(?:@\w+)?(?:\s|$)/i.test(update.message.text.trim())) {
      await sendRichTelegramMessage(
        update.message.chat.id,
        `<b>FLAMEXBOT · помощь</b>

Привет! Я управляю возможностями FLAMEXBOT и Telegram Business.

<b>Важно:</b> команды .mute, .antimute и остальные команды управления нужно отправлять <b>прямо в переписке с нужным человеком</b>, а не сюда в личные сообщения боту.

Открой FLAMEXBOT, подключи Telegram Business и выдай необходимые разрешения. Затем отправь <code>.help</code> или <code>/help</code> в нужном диалоге.

Команды Business: отправляй их прямо в нужной переписке. В личном чате с ботом: /settings, /profile, /id, /time, /info, /feedback. Статус подключения: /status. Тарифы: /premium.

В группе вызови <code>@Flamexgame</code> — бот работает через Inline Mode, добавлять его в группу не нужно.`,
        "HTML",
        { inline_keyboard: [[{ text: "Открыть FLAMEXBOT", web_app: { url: APP_URL } }], [{ text: "🖼 Управление стикер-паком", callback_data: "fx:stickerpacks:list" }]] },
      );
    }

    if (update.business_connection) await saveBusinessConnection(update.business_connection);
    if (update.business_message?.chat?.type === "private") {
      const ownerConnection = await ensureBusinessConnection(update.business_message.business_connection_id);
      if (!ownerConnection) {
        console.warn("Business update ignored: connection could not be resolved", update.business_message.business_connection_id);
        return new Response("OK", { status: 200 });
      }
      const ownerBan = ownerConnection.telegram_user_id
        ? await getTelegramBan(ownerConnection.telegram_user_id)
        : null;
      if (ownerBan) {
        console.warn("Ignored Business update for banned FLAMEXBOT owner", ownerConnection.telegram_user_id);
        return new Response("OK", { status: 200 });
      }
      const hasCommandPrefix = typeof update.business_message.text === "string" &&
        isBusinessCommandText(update.business_message.text) &&
        update.business_message.from?.id != null;
      const isBusinessCommand = hasCommandPrefix &&
        String(update.business_message.from.id) === String(ownerConnection?.telegram_user_id ?? "");
      const businessMessage = update.business_message;
      const ownerAuthored = String(businessMessage.from?.id ?? "") === String(ownerConnection?.telegram_user_id ?? "");
      let isAntimutEcho = Boolean(businessMessage.sender_business_bot?.id);
      if (ownerAuthored && ownerConnection?.profile_id && !isBusinessCommand && !isAntimutEcho) {
        try {
          const { data: echoChat, error: echoChatError } = await admin.from("flamexbot_business_chats")
            .select("id").eq("profile_id",ownerConnection.profile_id)
            .eq("telegram_chat_id",String(businessMessage.chat.id))
            .eq("business_connection_id",businessMessage.business_connection_id).maybeSingle();
          if (echoChatError) throw echoChatError;
          if (echoChat) {
            const { data: echoMessage, error: echoMessageError } = await admin.from("flamexbot_business_messages")
              .select("raw").eq("business_chat_id",echoChat.id)
              .eq("telegram_message_id",businessMessage.message_id).maybeSingle();
            if (echoMessageError) throw echoMessageError;
            isAntimutEcho = echoMessage?.raw?._flamexbot_antimut_resent === true;
          }
        } catch (echoError) {
          // Never block command execution on the optional anti-mute echo lookup.
          // Fail closed for this ordinary message to avoid a resend loop.
          isAntimutEcho = true;
          console.warn("Antimut echo lookup skipped:", (echoError as any)?.message ?? echoError);
        }
      }
      // Only commands authored by the connected account owner are executable.
      // Messages from the other participant (including dot-prefixed text) stay in the archive.
      if (!isBusinessCommand && !isAntimutEcho) {
        await saveBusinessMessage(businessMessage, ownerConnection);
        if (!ownerAuthored) {
          EdgeRuntime.waitUntil(processPersonalAutoReplies(businessMessage, ownerConnection).catch((automationError: any) => {
            console.warn("FLAMEXBOT_PERSONAL_AUTO_REPLY_PROCESSING_FAILED", automationError?.message || automationError);
          }));
        }
        try {
          // Antimut restores a message only after Telegram reports its deletion.
        } catch (antimutProcessingError) {
          console.error("Antimut processing failed:", (antimutProcessingError as any)?.message ?? antimutProcessingError);
        }
      }
      if (isBusinessCommand) {
        const commandToken = update.business_message.text.trim().slice(1).split(/\s+/)[0].replace(/@\w+$/,"").toLowerCase();
        console.log("business command candidate", JSON.stringify({
          command: commandToken,
          chat_id: String(update.business_message.chat.id),
          sender_id: String(update.business_message.from.id),
          connection_found: Boolean(ownerConnection),
          connection_enabled: Boolean(ownerConnection?.is_enabled),
          sender_is_owner: String(update.business_message.from.id) === String(ownerConnection?.telegram_user_id ?? ""),
        }));
        if (ownerConnection?.is_enabled &&
            String(update.business_message.from.id) === String(ownerConnection.telegram_user_id)) {
          let handled = false;
          try {
            handled = await handleBusinessChatCommand(update.business_message, update.business_message.business_connection_id, ownerConnection);
            console.log("business command processed", JSON.stringify({ command: commandToken, handled: Boolean(handled) }));
          } catch (commandError) {
            const reason = String((commandError as any)?.message ?? commandError ?? "Неизвестная ошибка").slice(0, 240);
            console.error("Business command failed", JSON.stringify({
              command: commandToken, chat_id: String(update.business_message.chat.id),
              owner_id: String(ownerConnection.telegram_user_id), error: reason,
            }));
            try {
              const safeReason = reason.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
              await sendBusinessReply(
                update.business_message.business_connection_id,
                update.business_message.chat.id,
                `${tgEmoji("warning")} <b>Команда .${commandToken} не выполнена</b>\nПричина: ${safeReason}\nПопробуй ещё раз позже. Если ошибка повторяется, сообщи администратору FLAMEXBOT.`,
                "HTML",
              );
            } catch (replyError) {
              console.error("Could not report Business command failure:", (replyError as any)?.message ?? replyError);
            }
          }
          // Intentionally keep handled owner commands in the conversation; no automatic deletion.
        }
      }
    }
    if (update.edited_business_message?.chat?.type === "private") await updateBusinessMessage(update.edited_business_message);
    if (update.deleted_business_messages?.chat?.type === "private") await deleteBusinessMessages(update.deleted_business_messages);
    if (update.message?.chat?.type === "private" && typeof update.message.text === "string" &&
        /^[/](start|app)(?:@\w+)?(?:\s+([A-Za-z0-9_-]+))?\s*$/i.test(update.message.text)) {
      const chatId = update.message.chat.id;
      const startMatch = /^\/start(?:@\w+)?(?:\s+([A-Za-z0-9_-]+))?\s*$/i.exec(update.message.text.trim());
      const referralCode = startMatch?.[1]?.startsWith("ref_") ? startMatch[1].slice(4) : null;
      if (referralCode && update.message.from?.id) {
        const {error:referralError}=await admin.rpc("record_flamexbot_referral",{
          p_telegram_user_id:String(update.message.from.id),p_code:referralCode
        });
        if(referralError)console.warn("Referral link processing skipped:",referralError.message);
      }
      await Promise.all([
        ensureTelegramGlobalSetup(),
        ensureTelegramChatMenuButton(chatId),
      ]);
      const telegramUserId = String(update.message.from?.id ?? chatId);
      let startSubscribed = false;
      try {
        startSubscribed = await isRequiredChannelMember(telegramUserId);
      } catch (subscriptionError) {
        console.error("Required channel check failed at /start:", String((subscriptionError as any)?.message ?? subscriptionError));
        await sendRequiredSubscriptionPrompt(chatId, true);
        return new Response("OK", { status: 200 });
      }
      if (!startSubscribed) {
        await sendRequiredSubscriptionPrompt(chatId);
        return new Response("OK", { status: 200 });
      }
      if (!(await hasRegisteredMiniAppProfile(telegramUserId))) {
        await sendMiniAppRegistrationPrompt(chatId);
        return new Response("OK", { status: 200 });
      }
      let startConnection = null;
      try { startConnection = await refreshBusinessConnectionByTelegramId(telegramUserId); }
      catch (startConnectionError) { console.warn("Start Business connection lookup failed:", startConnectionError.message); }
      const businessConnected = startConnection?.is_enabled === true;
      const welcomeBack = businessConnected && startConnection?.reconnected_welcome_pending === true;
      const requestedGuide = startMatch?.[1] === "connect_guide";
      const appUrlForPage = (page: string) => {
        const url = new URL(APP_URL);
        url.searchParams.set("fx_page", page);
        return url.toString();
      };
      const startMarkup = { inline_keyboard: [
        [{ text: "Открыть FLAMEXBOT", web_app: { url: APP_URL } }],
        [
          { text: "Техподдержка", web_app: { url: appUrlForPage("support_center") } },
          { text: "Создать обращение", callback_data: "fx:support:start" },
        ],
        [
          { text: "Личный помощник", web_app: { url: appUrlForPage("assistant") } },
          { text: "Группы", web_app: { url: appUrlForPage("groups") } },
        ],
        [{ text: "🖼 Управление стикер-паком", callback_data: "fx:stickerpacks:list" }],
        ...(!businessConnected ? [[{ text: "Инструкция к подключению", callback_data: "fx:connect_guide" }]] : []),
      ] };
      const { data: startBanner, error: startBannerError } = await admin.from("flamexbot_bot_banners")
        .select("image_url,caption,enabled").eq("banner_key","start").maybeSingle();
      if (startBannerError) console.warn("Start banner settings unavailable:", startBannerError.message);
      const defaultStartCaption = `${tgEmoji("sparkles")} <b>${welcomeBack ? "С возвращением в FLAMEXBOT!" : "Добро пожаловать в FLAMEXBOT!"}</b>

${tgEmoji("users")} Общайся с друзьями, поддерживай ваши огоньки и возвращайся к важным диалогам каждый день.`;
      const newYearGreeting = isFlamexNewYearEventActive()
        ? "\n\n🎄 <b>С Новым 2027 годом!</b>\n\nКоманда FLAMEXBOT поздравляет тебя с Новым годом! Желаем удачи, новых достижений и отличного настроения!\n\n"
        : "";
      const connectionStatus = businessConnected
        ? (welcomeBack
          ? `${tgEmoji("success")} <b>С возвращением! Бот снова подключён к вашему аккаунту.</b>`
          : `${tgEmoji("success")} <b>Бот подключён к вашему аккаунту.</b>`)
        : `${tgEmoji("warning")} <b>Вы ещё не подключили бота к своему аккаунту.</b> Нажмите «Инструкция к подключению», чтобы посмотреть шаги.`;
      const guideText = `${tgEmoji("settings")} <b>Подключение FLAMEXBOT</b>

1. Открой Telegram → Настройки → Telegram Business.
2. Выбери «Чат-боты» → «Добавить чат-бота».
3. Найди FLAMEXBOT и подключи его.
4. Выдай необходимые разрешения, включая «Удалять все сообщения» для антимута.
5. Вернись в FLAMEXBOT и проверь статус подключения.`;
      const startCaption = requestedGuide ? guideText : `${startBanner?.caption || defaultStartCaption}${newYearGreeting}

${connectionStatus}`;
      if (startBanner?.enabled && startBanner.image_url && !requestedGuide) {
        await telegram("sendPhoto", { chat_id: chatId, photo: startBanner.image_url, caption: startCaption.slice(0,1024), parse_mode:"HTML", reply_markup:startMarkup });
      } else {
        await sendRichTelegramMessage(chatId,startCaption,"HTML",startMarkup);
      }
      if (welcomeBack) {
        const { error: welcomeResetError } = await admin.from("flamexbot_business_connections")
          .update({ reconnected_welcome_pending: false }).eq("telegram_user_id", telegramUserId).eq("connection_id", startConnection.connection_id);
        if (welcomeResetError) console.warn("Reconnect welcome flag reset failed:", welcomeResetError.message);
      }
    }

    return new Response("OK", { status: 200 });
  } catch (error) {
    const reason = String((error as any)?.message ?? error ?? "");
    outcome = /timeout|timed out|abort|deadline/i.test(reason) ? "timeout" : "error";
    console.error("flamexbot-bot webhook processing error:", reason);
    throw error;
  } finally {
    if (update.callback_query?.id) callbackFeedbackContexts.delete(String(update.callback_query.id));
    const updateText = String(update.business_message?.text ?? update.message?.text ?? "");
    const commandName = /^[./][a-zа-яё0-9]+/i.test(updateText) ? updateText.trim().slice(1).split(/\s+/)[0].replace(/@\w+$/, "").toLowerCase() : null;
    const updateType = Object.keys(update).find(key => key !== "update_id") ?? "unknown";
    const durationMs = Date.now() - startedAt;
    console.log("FLAMEXBOT_PERF", JSON.stringify({
      update_id: update.update_id ?? null,
      update_type: updateType,
      command: commandName,
      duration_ms: durationMs,
      outcome,
    }));
    const numericUpdateId = Number(update.update_id);
    if (admin && Number.isSafeInteger(numericUpdateId) && numericUpdateId >= 0) {
      EdgeRuntime.waitUntil((async () => {
        const { error: metricError } = await admin.from("flamexbot_telegram_update_metrics").upsert({
          telegram_update_id: numericUpdateId,
          update_type: updateType,
          command: commandName,
          duration_ms: durationMs,
          outcome,
        }, { onConflict: "telegram_update_id", ignoreDuplicates: true });
        if (metricError) console.warn("FLAMEXBOT_PERF_METRIC_WRITE_FAILED", metricError.message);
      })());
    }
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "GET") {
    try {
      const [me, webhook] = await Promise.all([
        telegram("getMe", {}),
        telegram("getWebhookInfo", {}),
      ]);
      let requiredChannelBotStatus: string | null = null;
      let requiredChannelCheckReady = false;
      let requiredChannelCheckError: string | null = null;
      try {
        const botMember = await telegram("getChatMember", { chat_id: "@flamexbot1", user_id: me.id });
        requiredChannelBotStatus = String(botMember?.status ?? "unknown");
        requiredChannelCheckReady = ["creator", "administrator"].includes(requiredChannelBotStatus);
      } catch (channelError) {
        requiredChannelCheckError = String((channelError as any)?.message ?? channelError).slice(0, 180);
      }
      return new Response(JSON.stringify({
        ok: true,
        bot_username: me.username ?? null,
        can_connect_to_business: me.can_connect_to_business === true,
        supports_inline_queries: me.supports_inline_queries === true,        required_channel: "@flamexbot1",
        required_channel_bot_status: requiredChannelBotStatus,
        required_channel_check_ready: requiredChannelCheckReady,
        required_channel_check_error: requiredChannelCheckError,
        webhook_url_set: Boolean(webhook.url),
        webhook_url_matches: webhook.url === WEBHOOK_URL,
        allowed_updates: webhook.allowed_updates ?? [],
        pending_update_count: webhook.pending_update_count ?? 0,
        last_error_message: webhook.last_error_message ?? null,
        last_error_date: webhook.last_error_date ?? null,
      }), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    } catch (error) {
      console.error("flamexbot-bot diagnostics error:", error?.message ?? error);
      return new Response(JSON.stringify({ ok: false, error: "Telegram diagnostics failed" }), {
        status: 502, headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }
  }
  if (req.method !== "POST") return new Response("OK", { status: 200 });
  await ensureFounderIdentity();
  if (req.headers.get("x-flamexbot-job") === "time-tick") {
    // The shared secret lives in Vault; the Edge Function only asks Postgres to verify it.
    const tickSecret = req.headers.get("x-flamexbot-job-secret") ?? "";
    if (!/^[0-9a-f]{64}$/i.test(tickSecret) || !admin) return new Response("Unauthorized", { status: 401 });
    const { data: tickAuthorized, error: tickAuthError } = await admin.rpc(
      "verify_flamexbot_time_tick_secret",
      { p_candidate: tickSecret },
    );
    if (tickAuthError) {
      console.error("time-tick secret verification unavailable:", tickAuthError.message);
      return new Response("Service unavailable", { status: 503 });
    }
    if (tickAuthorized !== true) return new Response("Unauthorized", { status: 401 });

    // Keep Telegram's webhook attached after accidental removal or bot API resets.
    // Never discard pending updates: Telegram must deliver its queued messages once the URL is restored.
    try {
      const [currentWebhook, currentMe] = await Promise.all([
        telegram("getWebhookInfo", {}),
        telegram("getMe", {}),
      ]);
      const verifiedMe = await ensureFlamexBotFeaturesEnabled(currentMe);
      const allowedUpdates = mergeFlamexAllowedUpdates(currentWebhook?.allowed_updates);
      const legacyGuestUpdatePresent = Array.isArray(currentWebhook?.allowed_updates) &&
        currentWebhook.allowed_updates.includes("guest_message");
      const inlineUpdateConfigured = Array.isArray(currentWebhook?.allowed_updates) &&
        currentWebhook.allowed_updates.includes("inline_query");
      if (String(currentWebhook?.url ?? "") !== WEBHOOK_URL || inlineUpdateConfigured || legacyGuestUpdatePresent) {
        const webhookSecret = await getTelegramWebhookSecret();
        await telegram("setWebhook", {
          url: WEBHOOK_URL,
          secret_token: webhookSecret,
          allowed_updates: allowedUpdates,
          drop_pending_updates: false,
        });
        console.info("FLAMEXBOT_WEBHOOK_SYNCED", JSON.stringify({
          supports_inline_queries: verifiedMe.supports_inline_queries === true,
        }));
        console.warn("FLAMEXBOT_TELEGRAM_WEBHOOK_REPAIRED", JSON.stringify({
          previous_url_set: Boolean(currentWebhook?.url),
          pending_update_count: Number(currentWebhook?.pending_update_count ?? 0),
        }));
      }
    } catch (webhookRepairError) {
      // Preserve scheduled profile updates even if Telegram is temporarily unavailable.
      console.error("time-tick webhook self-repair failed:", String((webhookRepairError as any)?.message ?? webhookRepairError));
    }

    // Called every minute by the flamexbot-time-tick pg_cron job.
    const { data: clocks, error: clocksError } = await admin.from("flamexbot_business_connections")
      .select("connection_id,original_first_name,original_last_name,rights")
      .eq("is_enabled", true).eq("time_name_enabled", true).limit(200);
    if (clocksError) return new Response("Could not load .time connections", { status: 500 });
    const clock = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
    const suffix = " · " + clock;
    let updated = 0;
    const clockRows = (clocks ?? []).filter((row: any) => row.original_first_name && row.rights?.can_edit_name === true);
    for (let offset = 0; offset < clockRows.length; offset += 6) {
      const batch = clockRows.slice(offset, offset + 6);
      const results = await Promise.all(batch.map(async (row: any) => {
        try {
          await telegram("setBusinessAccountName", {
            business_connection_id: row.connection_id,
            first_name: String(row.original_first_name).slice(0, Math.max(1, 64 - suffix.length)) + suffix,
            last_name: row.original_last_name ?? "",
          });
          return true;
        } catch (tickError) {
          console.warn("time-tick skipped:", (tickError as any)?.message ?? tickError);
          return false;
        }
      }));
      updated += results.filter(Boolean).length;
    }
    console.log("FLAMEXBOT_TIME_TICK", JSON.stringify({
      eligible: clockRows.length,
      updated,
      failed: clockRows.length - updated,
      clock,
    }));

    // Sticker-pack titles are verified no more often than once every two minutes.
    // The existing one-minute scheduler provides the wake-up; last_checked_at gates the interval.
    const stickerCutoff = new Date(Date.now() - 120_000).toISOString();
    const { data: dueStickerPacks, error: stickerPackQueryError } = await admin.from("flamexbot_sticker_packs")
      .select("id,telegram_user_id,owner_username,owner_display_name,sticker_set_name,expected_title")
      .eq("is_active", true)
      .or(`last_checked_at.is.null,last_checked_at.lte.${stickerCutoff}`)
      .order("last_checked_at", { ascending: true, nullsFirst: true })
      .limit(25);
    if (stickerPackQueryError) {
      console.error("Sticker pack maintenance query failed:", stickerPackQueryError.message);
    }

    let stickerPacksChecked = 0;
    let stickerPacksRepaired = 0;
    let stickerPacksFailed = 0;
    const packRows = dueStickerPacks ?? [];
    for (let offset = 0; offset < packRows.length; offset += 5) {
      const batch = packRows.slice(offset, offset + 5);
      await Promise.all(batch.map(async (pack: any) => {
        const checkedAt = new Date().toISOString();
        try {
          const liveSet = await telegram("getStickerSet", { name: pack.sticker_set_name });
          const currentTitle = String(liveSet?.title ?? "").trim();
          const hasExpectedTitle = currentTitle === String(pack.expected_title ?? "").trim();
          let repaired = false;
          if (!hasExpectedTitle) {
            await telegram("setStickerSetTitle", {
              name: pack.sticker_set_name,
              title: pack.expected_title,
            });
            repaired = true;
          }
          const updateValues: Record<string, unknown> = {
            last_checked_at: checkedAt,
            last_error: null,
            updated_at: checkedAt,
          };
          if (repaired) updateValues.last_repaired_at = checkedAt;
          const { error: saveCheckError } = await admin.from("flamexbot_sticker_packs")
            .update(updateValues).eq("id", pack.id);
          if (saveCheckError) throw saveCheckError;
          stickerPacksChecked++;
          if (repaired) stickerPacksRepaired++;
        } catch (packError) {
          const reason = String((packError as any)?.message ?? packError ?? "Unknown sticker-set error").slice(0, 300);
          const { error: saveError } = await admin.from("flamexbot_sticker_packs")
            .update({ last_checked_at: checkedAt, last_error: reason, updated_at: checkedAt })
            .eq("id", pack.id);
          if (saveError) console.error("Could not save sticker pack maintenance error:", saveError.message);
          stickerPacksFailed++;
          console.warn("Sticker pack title check failed:", JSON.stringify({
            owner: String(pack.telegram_user_id),
            sticker_set_name: pack.sticker_set_name,
            error: reason,
          }));
        }
      }));
    }
    if (stickerPacksChecked || stickerPacksFailed) {
      console.log("FLAMEXBOT_STICKER_PACK_MAINTENANCE", JSON.stringify({
        checked: stickerPacksChecked,
        repaired: stickerPacksRepaired,
        failed: stickerPacksFailed,
      }));
    }

    // Delete only bot-authored automation replies explicitly placed in the cleanup queue.
    // Telegram does not allow deleting ordinary group messages after 48 hours.
    const cleanupNow = new Date();
    const staleProcessingBefore = new Date(cleanupNow.getTime() - 5 * 60_000).toISOString();
    await admin.from("flamexbot_group_message_cleanup")
      .update({ status: "pending", updated_at: cleanupNow.toISOString() })
      .eq("status", "processing").lte("updated_at", staleProcessingBefore);
    const { data: dueCleanup, error: cleanupQueryError } = await admin.from("flamexbot_group_message_cleanup")
      .select("id,group_id,telegram_chat_id,telegram_message_id,attempts")
      .eq("status", "pending").lte("delete_at", cleanupNow.toISOString())
      .lte("next_attempt_at", cleanupNow.toISOString())
      .order("delete_at", { ascending: true }).limit(50);
    if (cleanupQueryError) console.error("GROUP_MESSAGE_CLEANUP_QUERY_FAILED", cleanupQueryError.message);
    let cleanupDeleted = 0, cleanupFailed = 0, cleanupRetried = 0;
    for (const item of dueCleanup || []) {
      const claimedAt = new Date().toISOString();
      const { data: claimed, error: claimCleanupError } = await admin.from("flamexbot_group_message_cleanup")
        .update({ status: "processing", updated_at: claimedAt })
        .eq("id", item.id).eq("status", "pending").select("id").maybeSingle();
      if (claimCleanupError || !claimed) continue;
      try {
        await telegram("deleteMessage", {
          chat_id: Number(item.telegram_chat_id),
          message_id: Number(item.telegram_message_id),
        });
        const { error: doneError } = await admin.from("flamexbot_group_message_cleanup")
          .update({ status: "deleted", deleted_at: new Date().toISOString(), updated_at: new Date().toISOString(), last_error: null })
          .eq("id", item.id).eq("status", "processing");
        if (doneError) throw doneError;
        cleanupDeleted++;
      } catch (cleanupError) {
        const attempts = Number(item.attempts || 0) + 1;
        const reason = String((cleanupError as any)?.message || cleanupError).slice(0, 300);
        const terminal = attempts >= 3;
        const retryAt = new Date(Date.now() + attempts * 60_000).toISOString();
        const { error: failError } = await admin.from("flamexbot_group_message_cleanup")
          .update({ status: terminal ? "failed" : "pending", attempts, next_attempt_at: retryAt,
            last_error: reason, updated_at: new Date().toISOString() }).eq("id", item.id).eq("status", "processing");
        if (failError) console.error("GROUP_MESSAGE_CLEANUP_STATE_FAILED", failError.message);
        if (terminal) cleanupFailed++; else cleanupRetried++;
      }
    }
    if (cleanupDeleted || cleanupFailed || cleanupRetried) {
      console.log("FLAMEXBOT_GROUP_MESSAGE_CLEANUP", JSON.stringify({
        deleted: cleanupDeleted, retried: cleanupRetried, failed: cleanupFailed,
      }));
    }

    // Remove only expired, unpaid invoices and expired Steam link states.
    // Paid donation history is permanent and is never part of this cleanup.
    const stalePendingCutoff = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
    const [staleDonationCleanup, staleSteamSessionCleanup] = await Promise.all([
      admin.from("flamexbot_donations").delete().eq("status", "pending").lt("created_at", stalePendingCutoff),
      admin.from("flamexbot_steam_link_sessions").delete().lt("expires_at", stalePendingCutoff),
    ]);
    if (staleDonationCleanup.error) console.warn("STALE_DONATION_CLEANUP_FAILED", staleDonationCleanup.error.message);
    if (staleSteamSessionCleanup.error) console.warn("STALE_STEAM_SESSION_CLEANUP_FAILED", staleSteamSessionCleanup.error.message);

    // Publish only owner-approved scheduled channel posts. A stale "publishing" row is
    // marked failed for manual inspection; it is never auto-retried because Telegram may
    // have accepted a sendMessage request whose response was lost.
    const publicationNow = new Date();
    const stalePublicationClaim = new Date(publicationNow.getTime() - 5 * 60_000).toISOString();
    const { error: stalePublicationError } = await admin.from("flamexbot_channel_publications")
      .update({
        status: "failed",
        last_error: "Worker stopped during delivery. Check the channel before retrying.",
        claim_token: null,
        updated_at: publicationNow.toISOString(),
      })
      .eq("status", "publishing")
      .lte("claimed_at", stalePublicationClaim);
    if (stalePublicationError) console.error("CHANNEL_PUBLICATION_STALE_CLAIM_FAILED", stalePublicationError.message);

    const { data: duePublications, error: publicationQueryError } = await admin.from("flamexbot_channel_publications")
      .select("id,channel_username,message_text,attempts")
      .in("status", ["queued", "scheduled"])
      .lte("scheduled_at", publicationNow.toISOString())
      .order("scheduled_at", { ascending: true })
      .limit(5);
    if (publicationQueryError) console.error("CHANNEL_PUBLICATION_QUERY_FAILED", publicationQueryError.message);

    let channelPostsPublished = 0;
    let channelPostsFailed = 0;
    for (const post of duePublications ?? []) {
      const claimToken = crypto.randomUUID();
      const claimTime = new Date().toISOString();
      const { data: claimedPost, error: claimPostError } = await admin.from("flamexbot_channel_publications")
        .update({ status: "publishing", claim_token: claimToken, claimed_at: claimTime, updated_at: claimTime })
        .eq("id", post.id)
        .in("status", ["queued", "scheduled"])
        .select("id")
        .maybeSingle();
      if (claimPostError || !claimedPost) continue;

      let telegramAccepted = false;
      try {
        const botIdentity = await telegram("getMe", {});
        const membership = await telegram("getChatMember", {
          chat_id: post.channel_username,
          user_id: botIdentity.id,
        });
        const canPublish = membership?.status === "creator"
          || (membership?.status === "administrator" && membership?.can_post_messages === true);
        if (!canPublish) {
          throw new Error("Бот должен быть администратором канала с правом публикации сообщений.");
        }

        const sentMessage = await telegram("sendMessage", {
          chat_id: post.channel_username,
          text: String(post.message_text ?? "").slice(0, 4096),
          disable_web_page_preview: true,
        });
        telegramAccepted = true;
        const { error: publishSaveError } = await admin.from("flamexbot_channel_publications")
          .update({
            status: "published",
            published_at: new Date().toISOString(),
            telegram_message_id: Number(sentMessage?.message_id) || null,
            last_error: null,
            claim_token: null,
            claimed_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", post.id)
          .eq("claim_token", claimToken);
        if (publishSaveError) {
          console.error("CHANNEL_PUBLICATION_STATUS_SAVE_FAILED", JSON.stringify({
            publication_id: post.id,
            telegram_message_id: sentMessage?.message_id ?? null,
            error: publishSaveError.message,
          }));
          continue;
        }
        channelPostsPublished++;
      } catch (publicationError) {
        const reason = String((publicationError as any)?.message ?? publicationError ?? "Unknown channel publication error").slice(0, 500);
        if (telegramAccepted) {
          console.error("CHANNEL_PUBLICATION_DELIVERED_BUT_UNCONFIRMED", JSON.stringify({
            publication_id: post.id,
            error: reason,
          }));
          continue;
        }
        const { error: publicationFailSaveError } = await admin.from("flamexbot_channel_publications")
          .update({
            status: "failed",
            attempts: Number(post.attempts || 0) + 1,
            last_error: reason,
            claim_token: null,
            claimed_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", post.id)
          .eq("claim_token", claimToken);
        if (publicationFailSaveError) console.error("CHANNEL_PUBLICATION_FAIL_SAVE_FAILED", publicationFailSaveError.message);
        channelPostsFailed++;
        console.warn("CHANNEL_PUBLICATION_FAILED", JSON.stringify({ publication_id: post.id, error: reason }));
      }
    }

    return new Response(JSON.stringify({
      ok: true,
      updated,
      sticker_packs_checked: stickerPacksChecked,
      sticker_packs_repaired: stickerPacksRepaired,
      sticker_packs_failed: stickerPacksFailed,
      group_messages_deleted: cleanupDeleted,
      group_messages_retried: cleanupRetried,
      group_messages_failed: cleanupFailed,
      channel_posts_published: channelPostsPublished,
      channel_posts_failed: channelPostsFailed,
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  const webhookHeader = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!webhookHeader || webhookHeader.length > 256 || !admin) {
    return new Response("Unauthorized", { status: 401 });
  }
  const environmentWebhookSecret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
  let webhookAuthorized = Boolean(environmentWebhookSecret && webhookHeader === environmentWebhookSecret);
  if (!webhookAuthorized) {
    const { data: secretAuthorized, error: secretAuthError } = await admin.rpc(
      "verify_flamexbot_telegram_webhook_secret",
      { p_candidate: webhookHeader },
    );
    if (secretAuthError) {
      console.error("Telegram webhook secret verification unavailable:", secretAuthError.message);
      return new Response("Service unavailable", { status: 503 });
    }
    webhookAuthorized = secretAuthorized === true;
  }
  if (!webhookAuthorized) return new Response("Unauthorized", { status: 401 });

  let update: any;
  try {
    update = await req.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  if (update.callback_query?.id) {
    const callbackId = String(update.callback_query.id);
    const callbackMessage = update.callback_query.message;
    callbackFeedbackContexts.set(callbackId, {
      chatId: callbackMessage?.chat?.id ?? update.callback_query.from?.id,
      businessConnectionId: callbackMessage?.business_connection_id,
    });
    if (callbackFeedbackContexts.size > 500) callbackFeedbackContexts.delete(callbackFeedbackContexts.keys().next().value!);
    try { await telegram("answerCallbackQuery", { callback_query_id: update.callback_query.id, text: "Запрос принят" }); }
    catch (callbackAckError) { console.warn("Early callback acknowledgement skipped:", (callbackAckError as any)?.message ?? callbackAckError); }
  }
  const updateId = Number(update.update_id);
  const hasUpdateId = Number.isSafeInteger(updateId) && updateId >= 0;
  let claimed = false;
  if (hasUpdateId && admin) {
    const claimStartedAt = Date.now();
    const { data: claimResult, error: claimError } = await admin.rpc("claim_flamexbot_telegram_update_v2", {
      p_update_id: updateId,
    });
    if (Date.now() - claimStartedAt >= 180) console.log("flamexbot stage slow", JSON.stringify({ stage: "update_claim", duration_ms: Date.now() - claimStartedAt }));
    if (claimError) {
      console.error("Telegram update claim failed:", claimError.message);
      return new Response("Webhook temporarily unavailable", { status: 500 });
    }
    if (claimResult === "completed") {
      if (update.callback_query?.id) callbackFeedbackContexts.delete(String(update.callback_query.id));
      return new Response("OK", { status: 200 });
    }
    claimed = claimResult === "claimed";
    if (!claimed) {
      if (update.callback_query?.id) callbackFeedbackContexts.delete(String(update.callback_query.id));
      // Keep Telegram retrying an in-flight or uncertain update; only completed updates get 200.
      return new Response("Update is still processing; retry later", {
        status: 503,
        headers: { "Retry-After": "2" },
      });
    }
  }

  try {
    // Telegram requires an answer to pre-checkout within 10 seconds.
    if (update.pre_checkout_query) await handlePreCheckout(update.pre_checkout_query);
    await processTelegramUpdate(update);
    if (claimed && admin) {
      const completeStartedAt = Date.now();
      const { error: completeError } = await admin.rpc("complete_flamexbot_telegram_update", {
        p_update_id: updateId,
      });
      if (Date.now() - completeStartedAt >= 180) console.log("flamexbot stage slow", JSON.stringify({ stage: "update_complete", duration_ms: Date.now() - completeStartedAt }));
      if (completeError) throw completeError;
    }
    return new Response("OK", { status: 200, headers: { "Connection": "keep-alive" } });
  } catch (error) {
    console.error("Telegram webhook failed; update will be retried:", error?.message ?? error);
    if (claimed && admin) {
      const { error: failError } = await admin.rpc("fail_flamexbot_telegram_update", {
        p_update_id: updateId,
        p_error: String(error?.message ?? error ?? "Unknown webhook error"),
      });
      if (failError) console.error("Could not record failed Telegram update:", failError.message);
    }
    return new Response("Webhook processing failed", { status: 500 });
  }
});
