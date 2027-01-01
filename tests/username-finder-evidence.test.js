import test from "node:test";
import assert from "node:assert/strict";
import { classifyUsernameEvidence } from "../supabase/functions/flamexbot-username-finder/evidence-classifier.js";

const method=(method,status,url)=>({method,status,url});

test("a confirmed Fragment auction takes priority over a public Telegram profile",()=>{
  const result=classifyUsernameEvidence([
    method("telegram_bot_api.getChat","found","https://t.me/example"),
    method("telegram_public_page","found","https://t.me/example"),
    method("fragment_public_page","listed","https://fragment.com/username/example"),
    method("public_search_index","not_found"),
  ]);
  assert.equal(result.status,"fragment");
  assert.equal(result.fragment_url,"https://fragment.com/username/example");
});

test("a confirmed Telegram peer is classified as occupied when there is no auction",()=>{
  const result=classifyUsernameEvidence([
    method("telegram_public_page","found","https://t.me/example"),
    method("fragment_public_page","inconclusive"),
  ]);
  assert.equal(result.status,"occupied");
});

test("a missing Telegram page, search result and inconclusive Fragment page are only suspected free",()=>{
  const result=classifyUsernameEvidence([
    method("telegram_public_page","not_found"),
    method("public_search_index","not_found"),
    method("fragment_public_page","inconclusive"),
  ]);
  assert.equal(result.status,"suspected_free");
  assert.equal(result.availability_guaranteed,false);
});

test("unavailable public sources are not reported as free",()=>{
  const result=classifyUsernameEvidence([
    method("telegram_public_page","unavailable"),
    method("public_search_index","not_found"),
    method("fragment_public_page","inconclusive"),
  ]);
  assert.equal(result.status,"unavailable");
});

test("insufficient evidence remains an error",()=>{
  const result=classifyUsernameEvidence([
    method("telegram_public_page","inconclusive"),
    method("public_search_index","not_found"),
    method("fragment_public_page","inconclusive"),
  ]);
  assert.equal(result.status,"inconclusive");
});
