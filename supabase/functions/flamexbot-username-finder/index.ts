import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const MTPROTO_WORKER_URL = Deno.env.get("USERNAME_MTPROTO_WORKER_URL") ?? "";
const MTPROTO_WORKER_KEY = Deno.env.get("USERNAME_MTPROTO_WORKER_KEY") ?? "";

const supabaseAdmin = SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store, private",
  "Vary": "Authorization, Origin",
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

const USERNAME_RE = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

const ROOTS = [
  "aero","aura","astra","avira","azura","blaze","cinder","cyra","dawn","echo",
  "ember","evora","fable","flare","flint","glow","halo","indra","ivory","juno",
  "kairo","kira","lumen","luma","lunar","lyra","maven","mira","nexa","nori",
  "nova","onyx","orbi","pixel","quartz","riven","sable","sora","solace","solis",
  "vanta","velox","vexa","viora","vivid","wave","xeno","yuna","zarya","zenith",
];
const ENDINGS = [
  "arc","core","dash","drift","echo","flow","fox","glow","grid","hub","lab",
  "lane","loop","luxe","mark","mode","nest","note","nova","orbit","pulse","ray",
  "rise","shift","spark","studio","sync","wave","works","zen",
];

function clampInt(value: unknown, fallback: number, min: number, max: number) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.min(max, Math.max(min, Math.floor(num))) : fallback;
}

function categoryFor(username: string) {
  if (username.length <= 7) return "Короткий";
  if (username.includes("_")) return "Комбинация";
  if (/\d/.test(username)) return "С цифрами";
  if (username.length >= 13) return "Редкий";
  return "Читаемый";
}

function qualityScore(username: string) {
  const len = username.length;
  let score = len <= 6 ? 97 : len <= 8 ? 92 : len <= 11 ? 84 : len <= 15 ? 75 : 64;
  if (/(.)\1{2,}/i.test(username)) score -= 18;
  if (/([a-z])\1/i.test(username)) score -= 5;
  const letters = username.replace(/[^a-z]/gi, "");
  const vowels = (letters.match(/[aeiouy]/gi) || []).length;
  const vowelRatio = letters.length ? vowels / letters.length : 0;
  if (vowelRatio >= 0.25 && vowelRatio <= 0.58) score += 7;
  else if (vowelRatio < 0.18 || vowelRatio > 0.72) score -= 8;
  if (/\d/.test(username)) score -= 7;
  if (username.includes("_")) score -= 6;
  if (username.includes("__")) score -= 14;
  if (/[0-9]{3,}/.test(username)) score -= 12;
  if (/^[a-z]+$/i.test(username)) score += 3;
  return Math.max(0, Math.min(100, Math.round(score)));
}

function shuffle<T>(input: T[]): T[] {
  const result = [...input];
  const random = new Uint32Array(1);
  for (let i = result.length - 1; i > 0; i--) {
    crypto.getRandomValues(random);
    const j = random[0] % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function generateCandidates(filters: Record<string, unknown>, count = 36) {
  const minLength = clampInt(filters.min_length, 5, 5, 32);
  const maxLength = clampInt(filters.max_length, 14, minLength, 32);
  const allowDigits = filters.allow_digits === true;
  const allowUnderscore = filters.allow_underscore === true;
  const style = String(filters.style || "all");
  const pool = new Set<string>();

  for (const root of ROOTS) {
    for (const ending of ENDINGS) {
      pool.add(root + ending);
      if (allowUnderscore) pool.add(root + "_" + ending);
      if (allowDigits) pool.add(root + ending + String((root.length + ending.length) % 9 + 1));
    }
  }
  const shortFragments = ["ae","io","ly","vx","zy","or","el","xy","nu","ra","mi","zo","ka","vi","no","ar"];
  for (const first of shortFragments) {
    for (const second of shortFragments) {
      if (first === second) continue;
      pool.add(first + second + (allowUnderscore ? "_x" : "x"));
    }
  }

  const candidates = shuffle([...pool])
    .filter(username => username.length >= minLength && username.length <= maxLength)
    .filter(username => allowDigits || !/\d/.test(username))
    .filter(username => allowUnderscore || !username.includes("_"))
    .map(username => ({
      username,
      length: username.length,
      quality_score: qualityScore(username),
      category: categoryFor(username),
      status: "unknown",
      last_checked_at: null,
    }))
    .filter(candidate => {
      if (style === "short") return candidate.length <= 8;
      if (style === "rare") return candidate.length >= 9 && candidate.quality_score >= 70;
      if (style === "readable") return candidate.category === "Читаемый" || candidate.category === "Короткий";
      return true;
    })
    .sort((a,b) => b.quality_score - a.quality_score || a.length - b.length);

  return shuffle(candidates).slice(0, Math.min(40, Math.max(1, count)))
    .sort((a,b) => b.quality_score - a.quality_score || a.length - b.length);
}

async function mtprotoHealth() {
  if (!MTPROTO_WORKER_URL || !MTPROTO_WORKER_KEY) {
    return {
      configured: false,
      status: "not_configured",
      code: "MTPROTO_WORKER_REQUIRED",
      reason: "Проверка доступности не подключена. Telegram Bot API не умеет проверять свободные пользовательские имена. Нужен отдельный постоянно работающий MTProto worker с разрешённой сессией владельца.",
    };
  }
  try {
    const response = await fetch(new URL("/health", MTPROTO_WORKER_URL), {
      headers: { Authorization: "Bearer " + MTPROTO_WORKER_KEY },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error("MTProto worker health returned " + response.status);
    const health = await response.json();
    return {
      configured: health?.ok === true && health?.mtproto_ready === true,
      status: health?.ok === true && health?.mtproto_ready === true ? "ready" : "not_configured",
      code: health?.code || (health?.ok ? "MTPROTO_SESSION_REQUIRED" : "MTPROTO_WORKER_UNAVAILABLE"),
      reason: health?.reason || "MTProto worker доступен, но авторизованная пользовательская сессия не готова.",
    };
  } catch (error) {
    return {
      configured: false,
      status: "unavailable",
      code: "MTPROTO_WORKER_UNAVAILABLE",
      reason: "Не удалось связаться с MTProto worker. Статусы usernames не проверялись.",
    };
  }
}

function statusForWorker(result: any) {
  const code = String(result?.error_code || result?.code || "");
  if (code === "USERNAME_PURCHASE_AVAILABLE") return "fragment";
  if (code === "USERNAME_OCCUPIED") return "occupied";
  if (code === "USERNAME_INVALID") return "invalid";
  if (result?.status && ["free","occupied","fragment","unavailable","invalid","error"].includes(result.status)) return result.status;
  return "error";
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY) return reply({ error: "Требуется авторизация FLAMEXBOT." }, 401);

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: "Bearer " + token } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !authData.user) return reply({ error: "Сессия истекла. Войди в FLAMEXBOT заново." }, 401);
  const userId = authData.user.id;
  const body = await request.json().catch(() => ({} as any));
  const action = String(body?.action || "status");
  const health = await mtprotoHealth();

  if (action === "status") {
    return reply({
      ok: true,
      mtproto: health,
      bot_api_username_check_supported: false,
      max_watch_items: 10,
      candidate_generation: "ready",
    });
  }

  if (action === "generate") {
    const candidates = generateCandidates(body?.filters && typeof body.filters === "object" ? body.filters : {}, clampInt(body?.count, 36, 8, 40));
    const { data: search, error } = await supabase.from("flamexbot_username_searches").insert({
      user_id: userId,
      filters: body?.filters || {},
      generated_count: candidates.length,
      status: "generated",
    }).select("id,created_at").single();
    if (error) return reply({ error: "Не удалось сохранить поиск.", code: "SEARCH_SAVE_FAILED" }, 500);
    return reply({
      ok: true,
      search,
      candidates,
      generated_count: candidates.length,
      checked_count: 0,
      free_count: 0,
      status: "not_checked",
      mtproto: health,
    });
  }

  if (action === "check") {
    const username = String(body?.username || "").replace(/^@/, "").toLowerCase();
    if (!USERNAME_RE.test(username)) return reply({ ok: false, status: "invalid", error_code: "USERNAME_INVALID" }, 200);
    if (!health.configured) {
      return reply({
        ok: false, status: "unknown", error_code: health.code,
        message: health.reason, checked_at: null,
      }, 503);
    }
    if (!supabaseAdmin) return reply({ ok: false, status: "unknown", error_code: "SERVER_STORAGE_NOT_CONFIGURED" }, 503);
    const { data: allowed, error: rateError } = await supabaseAdmin.rpc("claim_flamexbot_username_check_slot", {
      p_user_id: userId, p_limit: 10,
    });
    if (rateError) return reply({ ok: false, status: "error", error_code: "RATE_LIMIT_CHECK_FAILED" }, 503);
    if (allowed !== true) return reply({
      ok: false, status: "error", error_code: "USERNAME_CHECK_RATE_LIMIT",
      message: "Лимит проверок достигнут. Подожди минуту перед следующими запросами.",
      retry_after_seconds: 60,
    }, 429);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(new URL("/v1/username/check", MTPROTO_WORKER_URL), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + MTPROTO_WORKER_KEY },
        body: JSON.stringify({ username, method: "account.checkUsername" }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => ({}));
      const code = String(result?.error_code || result?.code || "");
      const status = statusForWorker(result);
      const checkedAt = new Date().toISOString();
      const { error: historyError } = await supabaseAdmin.from("flamexbot_username_checks").insert({
        user_id: userId, username, status,
        error_code: code || null, checked_at: checkedAt,
      });
      if (historyError) console.error("USERNAME_CHECK_HISTORY_WRITE_FAILED", historyError.code || "DB_ERROR");
      await supabaseAdmin.from("flamexbot_username_watches")
        .update({ status, last_checked_at: checkedAt, last_error_code: code || null, updated_at: checkedAt })
        .eq("user_id", userId).eq("username", username);

      const floodWait = code.startsWith("FLOOD_WAIT");
      return reply({
        ok: response.ok && status !== "error",
        status, error_code: code || null, checked_at: checkedAt,
        retry_after_seconds: floodWait ? clampInt(result?.retry_after_seconds, 30, 1, 86400) : null,
        message: floodWait ? "Telegram временно ограничил проверки. Повтори позже." : undefined,
      }, floodWait ? 429 : response.ok ? 200 : 502);
    } catch (error) {
      return reply({ ok: false, status: "error", error_code: "MTPROTO_CHECK_FAILED", message: "Не удалось проверить username. Повтори попытку позже.", checked_at: null }, 502);
    } finally {
      clearTimeout(timeout);
    }
  }

  if (action === "favorites") {
    const { data, error } = await supabase.from("flamexbot_username_favorites").select("*").order("created_at", { ascending: false }).limit(100);
    return error ? reply({ error: "Не удалось загрузить избранное." }, 500) : reply({ ok: true, favorites: data || [] });
  }

  if (action === "favorite_add") {
    const username = String(body?.username || "").replace(/^@/, "").toLowerCase();
    if (!USERNAME_RE.test(username)) return reply({ error: "Некорректный username." }, 400);
    const { error } = await supabase.from("flamexbot_username_favorites").upsert({
      user_id: userId, username,
      quality_score: clampInt(body?.quality_score, 0, 0, 100),
      category: String(body?.category || "candidate").slice(0, 40),
    }, { onConflict: "user_id,username", ignoreDuplicates: true });
    return error ? reply({ error: "Не удалось сохранить username." }, 500) : reply({ ok: true });
  }

  if (action === "favorite_remove") {
    const username = String(body?.username || "").replace(/^@/, "").toLowerCase();
    const { error } = await supabase.from("flamexbot_username_favorites").delete().eq("user_id", userId).eq("username", username);
    return error ? reply({ error: "Не удалось удалить из избранного." }, 500) : reply({ ok: true });
  }

  if (action === "watches") {
    const { data, error } = await supabase.from("flamexbot_username_watches").select("*").order("created_at", { ascending: false }).limit(10);
    return error ? reply({ error: "Не удалось загрузить список отслеживания." }, 500) : reply({ ok: true, watches: data || [], mtproto: health });
  }

  if (action === "watch_add") {
    const username = String(body?.username || "").replace(/^@/, "").toLowerCase();
    if (!USERNAME_RE.test(username)) return reply({ error: "Некорректный username." }, 400);
    const { error } = await supabase.from("flamexbot_username_watches").upsert({
      user_id: userId, username, status: "pending_setup", is_enabled: false,
      notify_when_available: body?.notify_when_available !== false, updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,username", ignoreDuplicates: true });
    if (error) return reply({
      error: error.message?.includes("USERNAME_WATCH_LIMIT_REACHED") ? "Можно сохранить не больше 10 имён." : "Не удалось сохранить имя для отслеживания.",
      code: error.message?.includes("USERNAME_WATCH_LIMIT_REACHED") ? "WATCH_LIMIT" : "WATCH_SAVE_FAILED",
    }, 400);
    return reply({ ok: true, state: "pending_setup", mtproto: health });
  }

  if (action === "watch_remove") {
    const username = String(body?.username || "").replace(/^@/, "").toLowerCase();
    const { error } = await supabase.from("flamexbot_username_watches").delete().eq("user_id", userId).eq("username", username);
    return error ? reply({ error: "Не удалось удалить имя из списка." }, 500) : reply({ ok: true });
  }

  return reply({ error: "Неизвестное действие Username Finder." }, 400);
});
