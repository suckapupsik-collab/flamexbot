# FLAMEXBOT — external integrations

This file documents the server-side settings required by the new features. Secret values must be added in Supabase Edge Function Secrets; never commit them to Git or send them in chat.

## Supabase Edge Function Secrets

Open the FLAMEXBOT Supabase project → **Edge Functions → Secrets** and add:

| Secret | Required for | Notes |
|---|---|---|
| `MUSIXMATCH_API_KEY` | Search by a fragment of song lyrics | Title and artist search work without this key through the Apple iTunes Search API. Lyrics-fragment search returns a clear setup message until the key is configured. |
| `STEAM_WEB_API_KEY` | Steam profile details and owned-games library | Steam OpenID account linking can complete without this key, but profile metadata and the game library will remain unavailable. |

Official key pages:
- Musixmatch developer portal: https://developer.musixmatch.com/
- Steam Web API key: https://steamcommunity.com/dev/apikey

The keys are read only by Edge Functions and are never sent to the Mini App.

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
