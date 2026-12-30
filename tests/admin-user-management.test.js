import test from "node:test";import assert from "node:assert/strict";import {readFile} from "node:fs/promises";
const src=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
test("management screens do not expose badge replace/remove controls",()=>{
 const a=src.indexOf("async function renderUsers("),b=src.indexOf("async function renderAdminUser(",a),c=src.indexOf("let activeFortuneWheel",b);
 for(const part of [src.slice(a,b),src.slice(b,c)])assert.doesNotMatch(part,/badge_grant|badge_revoke|Заменить значок|Снять значок|data-role-picker/);
 assert.match(src.slice(a,b),/badgeMarkup\(badges/);
 assert.match(src.slice(b,c),/badgeMarkup\(badges/);
});
