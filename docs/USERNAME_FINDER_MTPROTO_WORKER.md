# FLAMEXBOT Username Finder

## Current behaviour

Username Finder is a candidate generator. It creates username ideas from a curated word bank, applies the selected length/style/digit/underscore filters, and ranks the results by readability and composition.

The feature does **not** check whether a username is free, occupied, collectible, or otherwise claimable. It does not call Telegram to resolve or reserve names, and it does not require Telegram API credentials, a Telegram user session, or an external worker.

The interface makes this limitation explicit. Every generated result is labelled as a candidate, never as free or available.

## User features

- Generate batches of candidates without entering a starting username.
- Filter by minimum and maximum length, style, digits, and underscores.
- Sort by quality score or length.
- Copy a candidate and open its public Telegram profile link.
- Save favourites and keep a separate personal list of up to 10 names.
- Persist searches, favourites, and saved names under the authenticated user's account with row-level security.

## Data handling

The feature uses the existing Supabase-authenticated Edge Function. It needs only the public project URL and publishable/anon key already used by the app. It does not request or store Telegram account credentials.

Historical username-check records, if any, are left untouched. The application no longer writes new checks or displays historical availability as current truth.
