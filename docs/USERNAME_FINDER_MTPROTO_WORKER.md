# FLAMEXBOT Username Finder — public-only mode

This implementation does not use MTProto. It does not read or require an API ID, API hash, or personal session string. The only Telegram credential is the existing bot token, stored as a Supabase Edge Function secret and never returned to the browser.

## Available checks

- Bot API getChat: successful resolution confirms an existing public chat or channel. It does not enumerate arbitrary personal Telegram profiles. A failed result is not proof that a personal username is registrable.
- Public t.me/<username> page: a positively identified public peer counts as occupied. A 404 is only a negative signal, never registration proof by itself.
- Public Fragment username page: FRAGMENT is returned only when the page contains the matching username and an active listing/auction marker. A price is shown only when parsed from the real page.
- Public search index: an exact t.me/<username> result is positive evidence. No indexed result is not proof of availability.
- Local format validation: rejects invalid characters and lengths before network requests.

## Result meanings

- occupied: a public Telegram peer was positively identified.
- fragment: an active Fragment listing/auction for the exact username was positively identified.
- suspected_free: Bot API and the public Telegram page both returned a negative lookup. This is only an inference; it is not confirmation that the name can be registered.
- unavailable: one or more sources were blocked or rate-limited.
- invalid: candidate failed local username syntax.
- error: technical failure or insufficient evidence.

There is deliberately no free or confirmed state. Personal username ownership/registration cannot be guaranteed with public-only methods.

## One result per search

The server builds a bounded candidate pool, skips usernames already in the user's private result history, checks at most three candidates in sequence, and returns at most one visible result. Occupied/error candidates are recorded in history and not shown as suggested usernames. Rate limiting is enforced per authenticated user. Saved names do not run active monitoring.

## Operational constraints

Public sites can block or throttle automated requests. The implementation does not bypass login, CAPTCHA, rate limits, or access controls. Telegram bot token, Supabase service-role key and profile storage paths remain server-side.
