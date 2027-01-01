# FLAMEXBOT — external integrations

This file documents the server-side settings required by the new features. Secret values must be added in Supabase Edge Function Secrets; never commit them to Git or send them in chat.

## External services

No external API key is required for music search.

| Service | Purpose | Authentication |
|---|---|---|
| Apple iTunes Search API | Search by track title or artist; album artwork and store links | No API key |
| music-utils public API | Search by a remembered lyric line against its already-indexed lyrics catalog | No API key |

The lyric-line endpoint is `https://music.gru0.dev/api/lyrics/find`. It searches the provider's existing index and does not initiate upstream lookups for the lyric query. Coverage is not exhaustive; songs not yet indexed may not appear. If this public index is unavailable or has no match, the Mini App offers a direct free search at `https://lyricfinder.net/?q=...`. FLAMEXBOT does not require a paid lyrics API or a music API secret.

## Steam Web API Key

Get the Steam key from the official page:
https://steamcommunity.com/dev/apikey

Add it as `STEAM_WEB_API_KEY` in Supabase → Edge Functions → Secrets. The key stays server-side and is never sent to the Mini App. Steam OpenID account linking itself does not require the key; profile metadata and owned-game library sync do.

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
