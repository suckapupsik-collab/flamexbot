# FLAMEXBOT Username Finder — checked single-result mode

Each click performs one search session and the UI receives no more than one result. The server generates a bounded internal pool, skips usernames already attempted by this user, checks up to three candidates sequentially, and returns only a result that is confirmed as free by `account.checkUsername` or is explicitly reported as a Fragment collectible. Occupied, invalid and unavailable candidates are recorded in history but never displayed as a suggested free name.

## Methods and semantics

- `account.checkUsername` is authoritative for an ordinary user's personal username. Only a true available response can produce `free`.
- `contacts.resolveUsername` is supplemental existence resolution. A resolved peer means occupied; a not-found response does not prove availability.
- Bot API `getChat` is supplemental only for public chats/channels/supergroups/bots. A failed getChat does not prove that a personal username is free.
- `channels.checkUsername` is not used in personal-user mode: it requires the concrete `InputChannel` of the channel/supergroup that will receive the username.
- `bots.checkUsername` is not used in personal-user mode: it is scoped to managed-bot creation and a username ending in `bot`.
- Fragment links are shown only when Telegram returns `USERNAME_PURCHASE_AVAILABLE`. The app does not invent auction prices, bids or offers and does not scrape around login or CAPTCHA.

## Worker configuration

The Supabase Edge Function requires server-only secrets:

- `USERNAME_MTPROTO_WORKER_URL`
- `USERNAME_MTPROTO_WORKER_KEY`

The dedicated persistent worker stores the owner-approved Telegram API ID, API hash and encrypted owner-account session in its own secret manager. Do not paste these credentials into the Mini App, browser, chat or Git repository. The worker must run one session, serialize requests, enforce FloodWait backoff and redact secrets.

### Health

`GET /health` returns `{ "ok": true, "mtproto_ready": true, "single_session": true }` only after the encrypted session is loaded and authorized.

### One username

`POST /v1/username/check` receives:
```json
{
  "username": "sample_name",
  "mode": "user",
  "method": "account.checkUsername",
  "supplemental_methods": ["contacts.resolveUsername", "bot_api.getChat"]
}
```

Return method-level results as `method_results` or `results`. Each item must include `method`, `ok`, optional `result` or `available`, and an optional Telegram `error_code`. The worker should return only safe status evidence: never return authorization headers, session strings, phone numbers, profile dumps or raw peer data.

A contradiction between the account check and a resolved public peer yields `SOURCE_CONFLICT`; it must never be shown as free. A timeout, missing method result or unrecognized Telegram error is an error, never a free result.

## Monitoring

The app's saved-name list is not an active monitor. Periodic checks and notifications stay disabled until a separately deployed scheduler has been built and tested.
