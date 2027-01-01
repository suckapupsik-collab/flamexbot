import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY) return reply({ error: "Unauthorized" }, 401);

  try {
    const caller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: auth, error: authError } = await caller.auth.getUser(token);
    if (authError || !auth.user) return reply({ error: "Unauthorized" }, 401);

    const body = await req.json().catch(() => ({}));
    const query = String(body?.query ?? "").trim().replace(/\s+/g, " ");
    const mode = ["title", "artist", "lyrics"].includes(String(body?.mode)) ? String(body.mode) : "title";
    if (query.length < 2 || query.length > 120) {
      return reply({ error: "Поисковый запрос должен содержать от 2 до 120 символов." }, 400);
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: allowed, error: rateLimitError } = await admin.rpc("consume_flamexbot_music_search_limit", {
      p_user_id: auth.user.id,
    });
    if (rateLimitError) throw rateLimitError;
    if (allowed !== true) return reply({ error: "Слишком много запросов. Подожди минуту и попробуй снова." }, 429);

    if (mode === "lyrics") {
      const params = new URLSearchParams({ q: query, limit: "12" });
      const response = await fetch("https://music.gru0.dev/api/lyrics/find?" + params, {
        headers: {
          "Accept": "application/json",
          "User-Agent": "FLAMEXBOT/1.0 (+https://flamexbot.pages.dev)",
        },
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 429) {
        return reply({ error: "Бесплатный каталог текстов временно ограничил запросы. Попробуй немного позже." }, 429);
      }
      if (response.status === 503) {
        return reply({ error: "Бесплатный каталог текстов временно перегружен. Попробуй позже." }, 503);
      }
      const fallbackUrl = "https://lyricfinder.net/?" + new URLSearchParams({ q: query });
      if (!response.ok) {
        console.warn("Free lyrics index unavailable:", response.status);
        return reply({
          results: [],
          source: "Free lyrics index",
          unavailable: true,
          fallback_url: fallbackUrl,
          message: "Встроенный бесплатный индекс сейчас недоступен. Можно продолжить поиск на бесплатном сайте LyricFinder.",
        });
      }
      const data = await response.json();
      const tracks = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : [];
      return reply({
        results: tracks.map((track: any) => {
          const title = String(track.trackName ?? track.name ?? "Без названия");
          const artist = String(track.artistName ?? "Неизвестный исполнитель");
          const searchTerm = encodeURIComponent(title + " " + artist);
          return {
            id: String(track.id ?? title + ":" + artist),
            title,
            artist,
            album: String(track.albumName ?? ""),
            artwork_url: "",
            track_url: "https://music.apple.com/search?term=" + searchTerm,
            duration_ms: Number(track.duration ?? 0) > 0 ? Number(track.duration) * 1000 : 0,
            matched_lyrics: String(track.matchedLyrics ?? ""),
            exact_match: track.exactMatch === true,
            source: "Free lyrics index",
          };
        }).filter((track: any) => track.title && track.artist),
        source: "Free lyrics index",
        fallback_url: fallbackUrl,
        note: "Поиск выполняется по уже проиндексированным текстам. Каталог бесплатный; в нём есть не все песни.",
      });
    }

    const params = new URLSearchParams({ term: query, entity: "song", limit: "12", country: "RU" });
    if (mode === "artist") params.set("attribute", "artistTerm");
    const response = await fetch("https://itunes.apple.com/search?" + params, {
      signal: AbortSignal.timeout(10000),
    });
    const data = await response.json();
    if (!response.ok || !Array.isArray(data?.results)) {
      return reply({ error: "Сервис музыкального поиска временно недоступен." }, 502);
    }
    return reply({
      results: data.results.map((track: any) => ({
        id: String(track.trackId ?? ""),
        title: String(track.trackName ?? "Без названия"),
        artist: String(track.artistName ?? "Неизвестный исполнитель"),
        album: String(track.collectionName ?? ""),
        artwork_url: String(track.artworkUrl100 ?? ""),
        track_url: typeof track.trackViewUrl === "string" ? track.trackViewUrl : "",
        duration_ms: Number(track.trackTimeMillis ?? 0),
        source: "Apple Music",
      })).filter((track: any) => track.id),
      source: "Apple Music",
    });
  } catch (error) {
    console.error("music-search:", error?.message ?? error);
    return reply({ error: "Не удалось выполнить музыкальный поиск." }, 500);
  }
});
