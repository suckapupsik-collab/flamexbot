import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const migration=await readFile(new URL("../supabase/migrations/20261231092000_secure_flamexbot_wheel_spins.sql",import.meta.url),"utf8");
const invoice=await readFile(new URL("../supabase/functions/create-wheel-invoice/index.ts",import.meta.url),"utf8");
test("wheel draw uses PostgreSQL cryptographic random bytes",()=>{
 assert.match(migration,/extensions\.gen_random_bytes\(4\)/);
 assert.match(migration,/get_byte\(v_random_bytes,0\)/);
 assert.match(migration,/get_byte\(v_random_bytes,3\)/);
 assert.match(migration,/Caller-supplied random values are not supported/);
 assert.doesNotMatch(migration,/coalesce\(p_random_value,\s*random\(\)\)/i);
});
test("free wheel requests lock the profile and replay stored results before balance debit",()=>{
 const lock=migration.indexOf("for update;"),replay=migration.indexOf("where r.user_id=p_user_id and r.request_id=p_request_id;");
 const debit=migration.indexOf("wheel_free_spins=wheel_free_spins-1"),store=migration.indexOf("insert into public.flamexbot_wheel_spin_requests");
 assert.ok(lock>0&&replay>lock&&debit>replay&&store>debit);
 assert.match(migration,/primary key\(user_id,request_id\)/);
 assert.match(migration,/idempotent_replay/);
});
test("free wheel endpoint validates request_id and calls the two-argument RPC",()=>{
 assert.match(invoice,/body\?\.request_id/);
 assert.match(invoice,/p_request_id:requestId/);
});
