import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const names=["achievements","assistant","bot-inbox","chats","developer","fire","premium","requests","directory","groups","support","year-recap","friends","daily-rewards","history","home","profile","quotes","season","settings","shop","sticker-packs","steam","music","about","sticker","streaks","tariffs","task-activity","task-bonus","task-command","task-photo","task-quote","task-referral","task-special","task-sticker","tools","username-finder","users","wallet","wheel"];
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

test("every declared SVG is well-formed XML with balanced element tags",async()=>{
 const contents=await Promise.all(names.map(async name=>({name,svg:await read(name)})));
 for(const {name,svg} of contents){
  const tags=svg.match(/<[^>]+>/g)||[];
  const stack=[];
  for(const token of tags){
   if(token.startsWith("<!--")||token.startsWith("<?")||token.startsWith("<!"))continue;
   const closing=token.startsWith("</");
   const tag=(token.slice(closing?2:1).match(/^[A-Za-z][A-Za-z0-9_.:-]*/)||[])[0]||"";
   if(!tag)continue;
   if(closing){
    const open=stack.pop();
    assert.equal(open,tag,`${name}.svg closes </${tag}> while <${open||"NONE"}> is open`);
   }else if(!token.endsWith("/>")){
    stack.push(tag);
   }
  }
  assert.deepEqual(stack,[],`${name}.svg has unclosed XML elements`);
 }
});
