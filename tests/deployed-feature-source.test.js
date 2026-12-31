import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = async path => readFile(new URL(path, import.meta.url), "utf8");
const [supportInbox, wheelInvoice, premiumRefund, wheelRefund, botSource] = await Promise.all([
  read("../supabase/functions/flamexbot-support-inbox/index.ts"),
  read("../supabase/functions/create-wheel-invoice/index.ts"),
  read("../supabase/functions/admin-premium-refund/index.ts"),
  read("../supabase/functions/admin-wheel-refund/index.ts"),
  read("../supabase/functions/flamexbot-bot/index.ts"),
]);

test("admin support inbox source includes inbox text and attachment actions", () => {
  assert.match(supportInbox, /action === "inbox_list"/);
  assert.match(supportInbox, /action === "inbox_messages" \|\| action === "inbox_send"/);
  assert.match(supportInbox, /action === "send_media"/);
  assert.match(supportInbox, /action === "media"/);
  assert.match(supportInbox, /is_flamexbot_admin/);
});

test("wheel invoice uses the live configurable Stars price", () => {
  assert.match(wheelInvoice, /flamexbot_wheel_settings/);
  assert.match(wheelInvoice, /spin_price_stars/);
  assert.match(wheelInvoice, /priceStars/);
});

test("refund endpoints enforce founder identity and record refund state", () => {
  for (const source of [premiumRefund, wheelRefund]) {
    assert.match(source, /flamexbot_owner_identity_for_service_role/);
    assert.match(source, /owner\\?\.profile_id|owner\\.profile_id/);
    const privateOwnerMarkers = [["74a352c0-5a26-46a8","-9b88-e71d0c3a9879"].join(""),["778117","0049"].join("")];
    for (const marker of privateOwnerMarkers) assert.equal(source.includes(marker), false);
    assert.match(source, /refundStarPayment/);
    assert.match(source, /prepare_flamexbot_star_refund/);
    assert.match(source, /complete_flamexbot_star_refund/);
  }
});


test("channel membership timeouts fail closed and let Telegram retry without a second prompt request", () => {
  const checkAt = botSource.indexOf('console.error("Required channel membership check failed:"');
  const nextBranch = botSource.indexOf("      if (!subscribed) {", checkAt);
  assert.ok(checkAt >= 0, "bot must log channel membership lookup failures");
  assert.ok(nextBranch > checkAt, "membership error handling must precede the normal not-subscribed path");
  const catchBlock = botSource.slice(checkAt, nextBranch);
  assert.match(catchBlock, /return new Response\("Temporary channel membership check failure", \{ status: 503 \}\)/);
  assert.doesNotMatch(catchBlock, /sendRequiredSubscriptionPrompt/);
});
