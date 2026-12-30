import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const edge=await readFile(new URL("../supabase/functions/flamexbot-username-finder/index.ts",import.meta.url),"utf8");
test("username MTProto checks are rate limited before contacting the worker",()=>{
 const slot=edge.indexOf("claim_flamexbot_username_check_slot");
 const fetch=edge.indexOf('fetch(new URL("/v1/username/check"');
 assert.ok(slot>0&&fetch>slot);
 assert.match(edge,/p_limit:\s*10/);
 assert.match(edge,/USERNAME_CHECK_RATE_LIMIT/);
});
test("check history is stored with service_role and FLOOD_WAIT stays an error",()=>{
 assert.match(edge,/supabaseAdmin\.from\("flamexbot_username_checks"\)\.insert/);
 assert.match(edge,/code\.startsWith\("FLOOD_WAIT"\)/);
 assert.match(edge,/retry_after_seconds/);
 assert.doesNotMatch(edge,/contacts\.resolveUsername/);
});
