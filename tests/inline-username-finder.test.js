import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const bot=await readFile(new URL("../supabase/functions/flamexbot-bot/index.ts",import.meta.url),"utf8");

test("Inline Mode handler and answerInlineQuery calls are fully removed",()=>{
 assert.doesNotMatch(bot,/answerFlamexInlineQuery|answerInlineQuery|inline_query_id/);
 assert.match(bot,/supports_inline_queries:\s*false/);
});

test("Username Finder remains available through the Mini App, not Inline Mode",async()=>{
 const ui=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
 assert.match(ui,/data-go="usernames"/);
 assert.match(ui,/flamexbot-username-finder/);
 assert.doesNotMatch(ui,/switch_inline_query|shareMessage\(/);
});
