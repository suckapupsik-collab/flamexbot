# FLAMEXBOT — external integrations

This file documents the server-side settings required by the new features. Secret values must be added in Supabase Edge Function Secrets; never commit them to Git or send them in chat.

## External services

No external API key is required for music search.

| Service | Purpose | Authentication |
|---|---|---|
| Apple iTunes Search API | Primary search by track title or artist; artwork and store links | No API key |
| Deezer public catalogue | Automatic backup when Apple returns no results or is unavailable; includes 30-second previews where available | No API key for public catalogue search |
| music-utils public API | Primary search by a remembered lyric line against its already-indexed lyrics catalog | No API key |
| Lyrics.ovh suggestions | Backup suggestions for lyric-search words; the suggestion catalogue is powered by Deezer and searches track metadata, not full lyric text | No API key |
| LyricFinder and Genius | External backup destinations for lyric-fragment search when in-app indexes do not find a match | No API key |

The lyric-line endpoint is `https://music.gru0.dev/api/lyrics/find`. It searches the provider's existing index and does not initiate upstream lookups for the lyric query. Coverage is not exhaustive; songs not yet indexed may not appear. When the index is unavailable or has no match, FLAMEXBOT tries `https://api.lyrics.ovh/suggest/{query}`. This fallback searches track metadata through the Deezer catalogue; it is not a full-text lyric search. If neither in-app source returns tracks, the Mini App offers LyricFinder and Genius search links. Title/artist search tries Apple first and automatically falls back to Deezer; SoundCloud and Deezer web search links are shown if both catalogues fail. FLAMEXBOT does not require Musixmatch, a paid lyrics API, or a music API secret.

## Steam Web API Key

Get the Steam key from the official page:
https://steamcommunity.com/dev/apikey

Add it as `STEAM_WEB_API_KEY` in Supabase → Edge Functions → Secrets. The key stays server-side and is never sent to the Mini App. Steam OpenID account linking itself does not require the key; profile metadata, owned-game library, playtime, achievements and per-game stats do.

The Steam section supports manual library/statistics sync and unlinking. It also stores Steam level and up to ten recently played games with two-week and lifetime playtime. It checks the public profile state before reading the library; private or friends-only profiles are shown as private and their stale game data is cleared rather than presented as current. Steam also has a separate game-library privacy setting, so a public profile can still have an unavailable library; this is displayed as unavailable rather than as an empty library. Achievements and per-game stats are requested for up to five most-played games, because availability varies by game. Users can reconnect through Steam OpenID without sharing their password or Steam Guard code.

## Edge Function deployment settings

Deploy these functions from the matching repository paths:

| Function | JWT verification |
|---|---|
| `create-donation-invoice` | Enabled |
| `music-search` | Enabled |
| `steam-openid-start` | Enabled |
| `steam-openid-callback` | Disabled — Steam redirects to this public OpenID callback; it independently verifies the signed response and a one-time state token. |

The existing `flamexbot-bot` function also needs the updated source so that it can fulfill donation payments and process scheduled channel publications.

## Telegram channel permissions

For scheduled posts, add the existing FLAMEXBOT bot to **@flamexbot1** as an administrator and grant **Post Messages**. The worker checks this permission before sending. If permission is missing, the post is marked failed and is not automatically retried.

## Operational notes

- Donations use Telegram Stars currency `XTR`. Fulfillment happens only after Telegram sends `successful_payment`.
- Supporter titles are cumulative lifetime thresholds: 10, 100, 500, 1,000 and 1,500 Stars.
- Public donor names are hidden by default. A user must explicitly opt in; their profile must also be public.
- Channel posts are scheduled by the existing one-minute `flamexbot-time-tick` job. No additional cron job is required.
- Music search is limited to 20 requests per user per minute. Donation invoice creation is limited to 5 requests per user per 10 minutes.
- Steam library results depend on Steam profile privacy settings. Private libraries cannot be retrieved through the Steam Web API.


## Music and audio commands

- `.music query` searches the Deezer public catalogue and returns official track pages and previews.
- `.save query` stores the best matching Deezer result in the sender's private Telegram music collection; `.save` lists the last ten saved tracks and `.save remove <uuid>` removes one entry.
- `.sounds [query]` opens free sound-effect catalogues at Pixabay, Mixkit and Freesound. Check the licence of an individual recording before reusing it.
- `.shazam` recognizes a song in a replied-to Telegram audio/voice file through AudD. It requires the server-side Supabase Edge Function secret `AUDD_API_TOKEN`; create a token at https://dashboard.audd.io. The standard AudD endpoint accepts uploads up to 10 MB and analyzes the first short segment.
- `.fast [1.1–2.0]` and `.volume [10–300]` decode replied-to OGG/Opus voice messages, apply actual sample-rate speed change or gain, and re-encode as MP3. These two processing commands currently accept OGG/Opus voice files up to 10 minutes; MP3/M4A input is not falsely reported as processed.
