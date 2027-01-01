import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const [bot, main, donationInvoice, musicSearch, donationsSql, rateLimitSql, steamStart, steamCallback, steamSql, channelSql, donationRateLimitSql, donorSql, publicProfilesSql] = await Promise.all([
  read("../supabase/functions/flamexbot-bot/index.ts"),
  read("../src/main.js"),
  read("../supabase/functions/create-donation-invoice/index.ts"),
  read("../supabase/functions/music-search/index.ts"),
  read("../supabase/migrations/20270101205544_flamexbot_donations_core.sql"),
  read("../supabase/migrations/20270101210406_music_search_rate_limit.sql"),
  read("../supabase/functions/steam-openid-start/index.ts"),
  read("../supabase/functions/steam-openid-callback/index.ts"),
  read("../supabase/migrations/20270101210631_steam_openid_and_game_library.sql"),
  read("../supabase/migrations/20270101211107_channel_publications_and_holiday_scheduler.sql"),
  read("../supabase/migrations/20270101211419_donation_invoice_rate_limit.sql"),
  read("../supabase/migrations/20270101211445_public_opt_in_donor_board.sql"),
  read("../supabase/migrations/20270101211607_secure_public_profiles_view.sql"),
]);

test("Telegram Stars donations are fulfilled only after a validated successful payment", () => {
  assert.match(bot, /async function sendDonationInvoice/);
  assert.match(bot, /answerPreCheckoutQuery/);
  assert.match(bot, /payload\.startsWith\("flamexbot_donation:"\)/);
  assert.match(bot, /admin\.rpc\("apply_flamexbot_donation"/);
  assert.match(bot, /telegram_payment_charge_id/);
  assert.match(donationsSql, /telegram_payment_charge_id text unique/);
  assert.match(donationsSql, /on conflict\(user_id,title_id\) do nothing/);
});

test("supporter title thresholds and privacy defaults are fixed server-side", () => {
  for (const threshold of [10, 100, 500, 1000, 1500]) {
    assert.match(donationsSql, new RegExp(`\\b${threshold}\\b`));
  }
  assert.match(donationsSql, /allow_public_name boolean not null default false/);
  assert.match(donationsSql, /revoke all on public\.flamexbot_donations from anon, authenticated/);
  assert.match(donationsSql, /get_flamexbot_donation_summary/);
});

test("Mini App donation UI reads the user's ledger and saves explicit public-name consent", () => {
  assert.match(main, /async function renderWallet\(host\)/);
  assert.match(main, /get_flamexbot_donation_summary/);
  assert.match(main, /create-donation-invoice/);
  assert.match(main, /allow_public_name:checkbox\.checked/);
  assert.match(main, /donation-public-name/);
  assert.match(main, /get_flamexbot_public_donors/);
  assert.match(donorSql, /allow_public_name=true/);
  assert.match(donorSql, /show_public_profile=true/);
  assert.match(donationRateLimitSql, /interval '10 minutes'/);
  assert.match(donationRateLimitSql, /return v_count <= 5/);
  assert.match(bot, /consume_flamexbot_donation_invoice_limit/);
  assert.match(donationInvoice, /consume_flamexbot_donation_invoice_limit/);
});

test("donation invoice endpoint verifies the session and creates an XTR invoice", () => {
  assert.match(donationInvoice, /auth\.getUser\(token\)/);
  assert.match(donationInvoice, /user_id: profile\.id/);
  assert.match(donationInvoice, /stars_amount: stars/);
  assert.match(donationInvoice, /createInvoiceLink/);
  assert.match(donationInvoice, /currency:\s*"XTR"/);
  assert.doesNotMatch(donationInvoice, /provider_token/);
});

test("music discovery uses free no-key providers for title, artist and lyric-fragment search", () => {
  assert.match(main, /async function renderMusic\(host\)/);
  assert.match(main, /music-search/);
  assert.match(main, /matched_lyrics/);
  assert.match(musicSearch, /auth\.getUser\(token\)/);
  assert.match(musicSearch, /itunes\.apple\.com\/search/);
  assert.match(musicSearch, /music\.gru0\.dev\/api\/lyrics\/find/);
  assert.match(musicSearch, /api\.deezer\.com\/search\/track/);
  assert.match(musicSearch, /api\.lyrics\.ovh\/suggest/);
  assert.match(musicSearch, /lyricfinder\.net/);
  assert.match(musicSearch, /genius\.com\/search/);
  assert.doesNotMatch(musicSearch, /musixmatch\.com/);
  assert.match(main, /preview_url/);
  assert.match(musicSearch, /consume_flamexbot_music_search_limit/);
});

test("music search rate limiter caps bursts at twenty requests per minute", () => {
  assert.match(rateLimitSql, /interval '1 minute'/);
  assert.match(rateLimitSql, /least\(public\.flamexbot_music_search_limits\.request_count \+ 1,21\)/);
  assert.match(rateLimitSql, /return v_count <= 20/);
});

test("Steam linking uses one-time OpenID state and verifies the response server-side", () => {
  assert.match(steamStart, /auth\.getUser\(token\)/);
  assert.match(steamStart, /openid\.mode/);
  assert.match(steamStart, /steamcommunity\.com\/openid\/login/);
  assert.match(steamCallback, /check_authentication/);
  assert.match(steamCallback, /is_valid:true/);
  assert.match(steamCallback, /consume_flamexbot_steam_link_session/);
  assert.match(steamCallback, /GetPlayerSummaries/);
  assert.match(steamCallback, /GetOwnedGames/);
  assert.match(steamSql, /steam_id text not null unique/);
  assert.match(steamSql, /Users view own Steam account/);
  assert.match(main, /async function renderSteam\(host\)/);
  assert.match(main, /steam-openid-start/);
});

test("channel publishing is owner-only and scheduled by the existing minute tick", () => {
  assert.match(channelSql, /flamexbot_is_current_user_owner/);
  assert.match(channelSql, /revoke all on public\.flamexbot_channel_publications from anon, authenticated/);
  assert.match(channelSql, /status in \('queued','scheduled','publishing','published','failed','cancelled'\)/);
  assert.match(bot, /flamexbot_channel_publications/);
  assert.match(bot, /getChatMember/);
  assert.match(bot, /can_post_messages === true/);
  assert.match(bot, /telegram\("sendMessage"/);
  assert.match(main, /async function renderChannelAdmin\(host\)/);
  assert.match(main, /admin_create_flamexbot_channel_publication/);
  assert.match(main, /data-go="channel_admin"/);
});

test("public profile directory uses an invoker view over a safe RLS-filtered mirror", () => {
  assert.match(publicProfilesSql, /security_invoker = true/);
  assert.match(publicProfilesSql, /is_public=true/);
  assert.match(publicProfilesSql, /Public can read visible public profiles/);
  assert.match(publicProfilesSql, /sync_flamexbot_public_profile/);
  assert.doesNotMatch(publicProfilesSql, /telegram_id,.*ban_reason/s);
});

test("Music search includes free LRCLIB and MusicBrainz fallbacks", async () => {
  const source = await read("../supabase/functions/music-search/index.ts");
  assert.match(source, /searchLrclib/);
  assert.match(source, /https:\/\/lrclib\.net\/api\/search/);
  assert.match(source, /searchMusicBrainz/);
  assert.match(source, /https:\/\/musicbrainz\.org\/ws\/2\/recording/);
  assert.match(source, /FLAMEXBOT\/3\.0\.1/);
});
