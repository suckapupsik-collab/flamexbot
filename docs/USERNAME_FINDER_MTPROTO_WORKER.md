# FLAMEXBOT Username Finder — MTProto worker contract

## Current production behaviour

The Mini App generates and scores username candidates without requiring a seed username. Candidate status stays `unknown` until a real MTProto response is received. The Bot API does not expose a method that checks whether an arbitrary personal username can be claimed.

The production Edge Function does not contain a Telegram user session. It proxies checks only when a separate worker is configured. Until then:

- `GET`-equivalent `status` action returns `MTPROTO_WORKER_REQUIRED`.
- `check` returns `status: "unknown"`; it never marks a candidate as free.
- Watch records are saved as `pending_setup` with `is_enabled = false`. No periodic checks or availability notifications are claimed.
- Generation, scoring, favourites, search history and the saved-watch list work independently of MTProto.

## Required owner approval

A worker must use a separate Telegram account that belongs to the project owner and is explicitly approved for this purpose. Do not use a Mini App user's personal session or ask users to paste session strings into the app or chat.

The owner must provide the worker's credentials through the worker host's secret manager. Never commit API hashes, session strings, 2FA passwords, login codes or encryption keys to this repository.

## Deployment topology

Run exactly one long-lived MTProto worker process for the account session. Do not horizontally scale the same Telegram session across multiple hosts or changing egress IPs. The worker must serialize MTProto operations, enforce a global queue, persist its session securely, and honour Telegram rate limits.

The Supabase Edge Function calls the worker with two server-only secrets:

- `USERNAME_MTPROTO_WORKER_URL`: HTTPS base URL of the worker.
- `USERNAME_MTPROTO_WORKER_KEY`: high-entropy service-to-service bearer key.

The worker stores its own secrets outside GitHub:

- Telegram API ID and API hash.
- Encrypted owner-account MTProto session.
- A session encryption key stored separately from the ciphertext.
- The service-to-service bearer key.

## HTTP contract

### Health

`GET /health`

Ready response:

```json
{
  "ok": true,
  "mtproto_ready": true,
  "single_session": true
}
```

The worker must return `mtproto_ready: false` until the account session has been authenticated and its encrypted storage has been loaded successfully.

### Check one username

`POST /v1/username/check`

Required header:

`Authorization: Bearer <USERNAME_MTPROTO_WORKER_KEY>`

Request:

```json
{
  "username": "example_name",
  "method": "account.checkUsername"
}
```

The worker must call the real MTProto `account.checkUsername` method using the dedicated owner account. It must not use `contacts.resolveUsername` as an availability check.

Responses:

- `{ "status": "free" }`: MTProto confirmed the username is available for an ordinary account.
- `{ "status": "occupied", "error_code": "USERNAME_OCCUPIED" }`: username is in use.
- `{ "status": "fragment", "error_code": "USERNAME_PURCHASE_AVAILABLE" }`: Telegram reports a collectible username available through Fragment; do not call it an ordinary free username.
- `{ "status": "invalid", "error_code": "USERNAME_INVALID" }`: username syntax or policy is invalid.
- `{ "status": "unavailable" }`: Telegram explicitly says it cannot be assigned.
- `{ "status": "error", "error_code": "FLOOD_WAIT_30", "retry_after_seconds": 30 }`: rate limited. The worker must pause the queue for the returned interval.

Never return `free` for a timeout, network failure, unsupported MTProto response, unavailable session or unrecognised Telegram error.

## MTProto semantics

- Use `account.checkUsername` for an ordinary user-account username.
- Use `channels.checkUsername` only for a channel/supergroup that the owner account administers and whose own username is being checked. That method does not replace the ordinary-account check.
- Map `USERNAME_PURCHASE_AVAILABLE` to the separate Fragment status.
- Treat `FLOOD_WAIT_X` as a queue backoff signal. Do not retry immediately.
- Recheck a candidate immediately before displaying a fresh status. A username may be claimed by someone else after a check.

## Rate limits and monitoring

The Edge Function currently limits a user to 10 requested checks per minute. The worker must also enforce a single-session global queue and a conservative Telegram-wide limit. For monitoring, the worker should poll only rows with `is_enabled = true`, recheck a changed status before notification, and persist the check history. Do not activate pending watches or send notifications until that scheduler has been deployed and tested.

## Security checklist before enabling

1. Obtain explicit owner approval for the dedicated Telegram account.
2. Store the MTProto session encrypted at rest; keep its encryption key in a separate secret manager.
3. Restrict worker ingress to the Edge Function and authenticate every request with the internal bearer key.
4. Redact authorization headers, session strings, API hashes, login codes and 2FA secrets from logs.
5. Keep one worker instance and serialise checks.
6. Verify health, a known occupied username, an invalid username, a genuinely free test username, Fragment handling and a simulated `FLOOD_WAIT`.
7. Only then set `USERNAME_MTPROTO_WORKER_URL` and `USERNAME_MTPROTO_WORKER_KEY` in Supabase Edge Function secrets.
