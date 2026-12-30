import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const bot=await readFile(new URL("../supabase/functions/flamexbot-bot/index.ts",import.meta.url),"utf8");
const a=bot.indexOf("async function answerFlamexInlineQuery(");
const b=bot.indexOf("\nasync function processTelegramUpdate",a);
const handler=bot.slice(a,b);
test("Inline Mode offers Username Finder and Quotes via keyword searches",()=>{
 assert.match(handler,/usernames\?\|username\|search\|юзернейм/);
 assert.match(handler,/flamex_usernames/);
 assert.match(handler,/flamex_quotes/);
 assert.match(handler,/miniAppUrl \+ "usernames"/);
 assert.match(handler,/miniAppUrl \+ "quotes"/);
});
test("empty inline query includes Username Finder and Quotes entries",()=>{
 const empty=handler.slice(handler.indexOf("} else if (!normalized)"),handler.indexOf("} else if (/(usernames?"));
 assert.match(empty,/flamex_usernames/);
 assert.match(empty,/flamex_quotes/);
});
test("Inline Mode caps results at 50 and uses personal no-cache answers",()=>{
 assert.match(handler,/results\.slice\(0, 50\)/);
 assert.match(handler,/cache_time:\s*0/);
 assert.match(handler,/is_personal:\s*true/);
 assert.match(handler,/next_offset:\s*""/);
 assert.match(handler,/web_app:\s*\{/);
});
