import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const bot=await readFile(new URL("../supabase/functions/flamexbot-bot/index.ts",import.meta.url),"utf8");
test("Inline Mode has dedicated Username Finder article route with no cached status",()=>{
 const a=bot.indexOf("async function answerFlamexInlineQuery"),b=bot.indexOf("\nasync function ",a+30);
 const handler=bot.slice(a,b);
 assert.match(handler,/usernames\?\|search/);
 assert.match(handler,/id: "flamex-username-finder"/);
 assert.match(handler,/type: "article"/);
 assert.match(handler,/cache_time: 0/);
 assert.match(handler,/web_app: \{ url: "https:\/\/flamexbot\.pages\.dev\/\?startapp=usernames" \}/);
 assert.match(handler,/\.join\("\\n"\)/);
 assert.match(handler,/is_personal: true/);
 assert.match(handler,/startapp=usernames/);
});
