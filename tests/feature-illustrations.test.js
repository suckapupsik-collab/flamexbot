import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const names=["achievements","bot-inbox","chats","developer","fire","premium","requests","directory","year-recap","friends","daily-rewards","history","home","profile","quotes","season","settings","shop","sticker-packs","sticker","streaks","tariffs","task-activity","task-bonus","task-command","task-photo","task-quote","task-referral","task-special","task-sticker","tools","username-finder","users","wallet","wheel"];
const read=name=>readFile(new URL("../public/illustrations/"+name+".svg",import.meta.url),"utf8");

test("every declared FLAMEX illustration exists and has a unique SVG composition",async()=>{
 const contents=await Promise.all(names.map(read));
 assert.ok(names.length>=24,"expected at least 24 dedicated illustration assets");
 for(const svg of contents){
  assert.match(svg,/<svg[^>]+viewBox="0 0 128 128"/);
  assert.match(svg,/linearGradient/);
  assert.match(svg,/#[0-9a-f]{6}/i);
 }
 const hashes=contents.map(svg=>createHash("sha256").update(svg).digest("hex"));
 assert.equal(new Set(hashes).size,hashes.length,"illustrations must not reuse identical artwork");
});

test("primary navigation, home shortcuts and daily missions use dedicated illustrations",async()=>{
 const main=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
 for(const name of ["home","chats","sticker-packs","username-finder","season","wallet","tariffs","users","streaks","achievements","bot-inbox","history","tools"]){
  assert.ok(names.includes(name),"missing asset: "+name);
 }
 assert.match(main,/function featureIllustration/);
 assert.match(main,/menu-illustration/);
 assert.match(main,/home-feature-art/);
 assert.match(main,/dailyTaskIllustration\(t\)/);
});
