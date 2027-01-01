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
const timeout = { signal: AbortSignal.timeout(9000) };
const safeText = (value: unknown, fallback = "") =>
  typeof value === "string" ? value.trim() : fallback;

function secureProviderUrl(value: unknown) {
  const url = safeText(value);
  if (url.startsWith("https://")) return url;
  if (url.startsWith("http://")) return "https://" + url.slice(7);
  return "";
}

function mapDeezerTrack(track: any, source: string) {
  return {
    id: String(track.id ?? ""),
    title: safeText(track.title, "Без названия"),
    artist: safeText(track.artist?.name, "Неизвестный исполнитель"),
    album: safeText(track.album?.title),
    artwork_url: secureProviderUrl(track.album?.cover_medium ?? track.album?.cover),
    track_url: secureProviderUrl(track.link),
    preview_url: secureProviderUrl(track.preview),
    duration_ms: Number(track.duration ?? 0) * 1000,
    source,
  };
}

async function searchDeezer(query: string) {
  const url = "https://api.deezer.com/search/track?" + new URLSearchParams({ q: query, limit: "12" });
  const response = await fetch(url, { ...timeout, headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("Deezer returned " + response.status);
  const data = await response.json();
  if (!Array.isArray(data?.data)) throw new Error("Invalid Deezer response");
  return data.data.map((track: any) => mapDeezerTrack(track, "Deezer · резерв")).filter((track: any) => track.id);
}

async function searchLrclib(query: string) {
  const url = "https://lrclib.net/api/search?" + new URLSearchParams({ q: query });
  const response = await fetch(url, {
    ...timeout,
    headers: {
      Accept: "application/json",
      "User-Agent": "FLAMEXBOT/3.0.1 (https://flamexbot.pages.dev)",
    },
  });
  if (!response.ok) throw new Error("LRCLIB returned " + response.status);
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error("Invalid LRCLIB response");
  return data.slice(0, 12).map((track: any) => {
    const title = safeText(track.trackName ?? track.name, "Без названия");
    const artist = safeText(track.artistName, "Неизвестный исполнитель");
    return {
      id: "lrclib-" + String(track.id ?? title + ":" + artist),
      title,
      artist,
      album: safeText(track.albumName),
      artwork_url: "",
      track_url: "https://music.apple.com/search?term=" + encodeURIComponent(title + " " + artist),
      preview_url: "",
      duration_ms: Math.max(0, Number(track.duration) || 0) * 1000,
      source: "LRCLIB · резерв",
    };
  }).filter((track: any) => track.title && track.artist);
}

async function searchMusicBrainz(query: string, mode: string) {
  const safeQuery = query.replaceAll('"', " ").replaceAll("\\", " ").trim();
  const luceneQuery = mode === "artist"
    ? 'artistname:"' + safeQuery + '"'
    : 'recording:"' + safeQuery + '"';
  const url = "https://musicbrainz.org/ws/2/recording?" + new URLSearchParams({
    query: luceneQuery, fmt: "json", limit: "12",
  });
  const response = await fetch(url, {
    ...timeout,
    headers: {
      Accept: "application/json",
      "User-Agent": "FLAMEXBOT/3.0.1 (https://flamexbot.pages.dev)",
    },
  });
  if (!response.ok) throw new Error("MusicBrainz returned " + response.status);
  const data = await response.json();
  const recordings = Array.isArray(data?.recordings) ? data.recordings : [];
  return recordings.map((recording: any) => {
    const credits = Array.isArray(recording["artist-credit"]) ? recording["artist-credit"] : [];
    const artist = credits.map((credit: any) => typeof credit === "string"
      ? credit
      : String(credit?.name ?? credit?.artist?.name ?? "")).join("").trim();
    const title = safeText(recording.title, "Без названия");
    const id = String(recording.id ?? "");
    const release = Array.isArray(recording.releases) ? recording.releases[0] : null;
    return {
      id: "musicbrainz-" + id,
      title,
      artist: artist || "Неизвестный исполнитель",
      album: safeText(release?.title),
      artwork_url: "",
      track_url: id ? "https://musicbrainz.org/recording/" + encodeURIComponent(id) : "",
      preview_url: "",
      duration_ms: Math.max(0, Number(recording.length) || 0),
      source: "MusicBrainz · резерв",
    };
  }).filter((track: any) => track.id !== "musicbrainz-");
}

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

    const lyricFallbacks = [
      { label: "LyricFinder", url: "https://lyricfinder.net/?" + new URLSearchParams({ q: query }) },
      { label: "Genius", url: "https://genius.com/search?" + new URLSearchParams({ q: query }) },
    ];
    const catalogFallbacks = [
      { label: "Deezer", url: "https://www.deezer.com/search/" + encodeURIComponent(query) },
      { label: "SoundCloud", url: "https://soundcloud.com/search/sounds?" + new URLSearchParams({ q: query }) },
    ];

    if (mode === "lyrics") {
      // Primary lyric-fragment index. It only covers tracks already present in its cache.
      try {
        const params = new URLSearchParams({ q: query, limit: "12" });
        const response = await fetch("https://music.gru0.dev/api/lyrics/find?" + params, {
          ...timeout,
          headers: {
            Accept: "application/json",
            "User-Agent": "FLAMEXBOT/1.1 (+https://flamexbot.pages.dev)",
          },
        });
        if (response.ok) {
          const data = await response.json();
          const tracks = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : [];
          const results = tracks.map((track: any) => {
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
          }).filter((track: any) => track.title && track.artist);
          if (results.length) return reply({
            results,
            source: "Free lyrics index",
            note: "Совпадения найдены по фрагменту текста в бесплатном индексе.",
          });
        } else {
          console.warn("Free lyrics index unavailable:", response.status);
        }
      } catch (error) {
        console.warn("Free lyrics index request failed:", error?.message ?? error);
      }

      // Secondary no-key search: lyrics.ovh suggestions are powered by Deezer's public catalogue.
      // This searches the words in track metadata, not the full lyric text.
      try {
        const response = await fetch("https://api.lyrics.ovh/suggest/" + encodeURIComponent(query), {
          ...timeout,
          headers: { Accept: "application/json" },
        });
        if (response.ok) {
          const data = await response.json();
          const tracks = Array.isArray(data?.data) ? data.data : [];
          const results = tracks.slice(0, 12).map((track: any) => ({
            ...mapDeezerTrack(track, "Lyrics.ovh suggestions · резерв"),
            matched_lyrics: "",
          })).filter((track: any) => track.id);
          if (results.length) return reply({
            results,
            source: "Lyrics.ovh suggestions",
            note: "Резервный поиск по словам запроса в названиях и метаданных треков; это не полнотекстовый поиск по текстам песен.",
            fallback_links: lyricFallbacks,
          });
        }
      } catch (error) {
        console.warn("Lyrics.ovh suggestions unavailable:", error?.message ?? error);
      }

      return reply({
        results: [],
        source: "Free lyric search",
        unavailable: true,
        fallback_links: lyricFallbacks,
        message: "Встроенный индекс фрагментов текста и резервный каталог сейчас не вернули совпадений. Попробуй внешние бесплатные поисковики.",
      });
    }

    // Primary catalogue: Apple iTunes Search API. Fallback: public Deezer catalogue.
    try {
      const params = new URLSearchParams({ term: query, entity: "song", limit: "12", country: "RU" });
      if (mode === "artist") params.set("attribute", "artistTerm");
      const response = await fetch("https://itunes.apple.com/search?" + params, timeout);
      if (!response.ok) throw new Error("Apple Music returned " + response.status);
      const data = await response.json();
      if (!Array.isArray(data?.results)) throw new Error("Invalid Apple Music response");
      const results = data.results.map((track: any) => ({
        id: String(track.trackId ?? ""),
        title: String(track.trackName ?? "Без названия"),
        artist: String(track.artistName ?? "Неизвестный исполнитель"),
        album: String(track.collectionName ?? ""),
        artwork_url: String(track.artworkUrl100 ?? ""),
        track_url: typeof track.trackViewUrl === "string" ? track.trackViewUrl : "",
        duration_ms: Number(track.trackTimeMillis ?? 0),
        source: "Apple Music",
      })).filter((track: any) => track.id);
      if (results.length) return reply({ results, source: "Apple Music" });
    } catch (error) {
      console.warn("Apple Music search unavailable:", error?.message ?? error);
    }

    try {
      const results = await searchDeezer(mode === "artist" ? 'artist:"' + query + '"' : query);
      if (results.length) return reply({
        results,
        source: "Deezer · резерв",
        note: "Основной каталог Apple Music не вернул результаты; показан резервный каталог Deezer.",
      });
    } catch (error) {
      console.warn("Deezer fallback unavailable:", error?.message ?? error);
    }

    try {
      const results = await searchLrclib(query);
      if (results.length) return reply({
        results,
        source: "LRCLIB · резерв",
        note: "Дополнительный бесплатный каталог. Он ищет совпадения в метаданных треков, а не в полном тексте песни.",
      });
    } catch (error) {
      console.warn("LRCLIB fallback unavailable:", error?.message ?? error);
    }

    try {
      const results = await searchMusicBrainz(query, mode);
      if (results.length) return reply({
        results,
        source: "MusicBrainz · резерв",
        note: "Показаны музыкальные записи из открытого каталога MusicBrainz.",
      });
    } catch (error) {
      console.warn("MusicBrainz fallback unavailable:", error?.message ?? error);
    }

    return reply({
      results: [],
      source: "Music search",
      unavailable: true,
      fallback_links: catalogFallbacks,
      message: "Музыкальные каталоги временно не вернули совпадений. Можно открыть внешний поиск.",
    });
  } catch (error) {
    console.error("music-search:", error?.message ?? error);
    return reply({ error: "Не удалось выполнить музыкальный поиск." }, 500);
  }
});
