import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const migration=await readFile(new URL("../supabase/migrations/20261231101000_flamexbot_username_rate_limit.sql",import.meta.url),"utf8");
test("username MTProto checks use an atomic per-user one-minute rate-limit bucket",()=>{
 assert.match(migration,/flamexbot_username_check_buckets/);
 assert.match(migration,/pg_advisory_xact_lock\(hashtext\(p_user_id::text\)\)/);
 assert.match(migration,/interval '1 minute'/);
 assert.match(migration,/least\(coalesce\(p_limit, 10\), 10\)/);
 assert.match(migration,/grant execute on function public\.claim_flamexbot_username_check_slot\(uuid, integer\) to service_role/);
});
