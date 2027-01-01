import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const MUSIXMATCH_API_KEY = Deno.env.get("MUSIXMATCH_API_KEY") ?? "";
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
      if (!MUSIXMATCH_API_KEY) {
        return reply({
          results: [],
          needs_api_key: true,
          message: "Поиск по фрагменту текста требует MUSIXMATCH_API_KEY. Поиск по названию и исполнителю доступен без ключа.",
        });
      }
      const params = new URLSearchParams({
        apikey: MUSIXMATCH_API_KEY,
        q_lyrics: query,
        page_size: "10",
        page: "1",
        s_track_rating: "desc",
        format: "json",
      });
      const response = await fetch("https://api.musixmatch.com/ws/1.1/track.search?" + params, {
        signal: AbortSignal.timeout(10000),
      });
      const data = await response.json();
      if (!response.ok || Number(data?.message?.header?.status_code) !== 200) {
        console.error("Musixmatch search failed:", data?.message?.header?.status_code ?? response.status);
        return reply({ error: "Сервис поиска по тексту временно недоступен." }, 502);
      }
      const tracks = Array.isArray(data?.message?.body?.track_list) ? data.message.body.track_list : [];
      return reply({
        results: tracks.map((entry: any) => {
          const track = entry?.track ?? {};
          return {
            id: String(track.track_id ?? ""),
            title: String(track.track_name ?? "Без названия"),
            artist: String(track.artist_name ?? "Неизвестный исполнитель"),
            album: String(track.album_name ?? ""),
            artwork_url: String(track.album_coverart_100x100 ?? ""),
            track_url: String(track.track_share_url ?? ""),
            has_lyrics: Number(track.has_lyrics) === 1,
            source: "Musixmatch",
          };
        }).filter((track: any) => track.id),
        source: "Musixmatch",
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
        preview_url: typeof track.previewUrl === "string" ? track.previewUrl : null,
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
