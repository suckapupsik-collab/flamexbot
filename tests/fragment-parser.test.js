import test from "node:test";
import assert from "node:assert/strict";
import { classifyFragmentUsernamePage } from "../supabase/functions/flamexbot-username-finder/fragment-page-parser.js";

const makeOffer = username => ({
 httpStatus:200,finalUrl:"https://fragment.com/username/"+username,targetUrl:"https://fragment.com/username/"+username,username,
 html:`<html><head><title>Make an offer for @${username}</title><meta property="og:description" content="@${username} is taken – send an offer to its owner"></head><body><p>Someone already claimed this username on Telegram.</p><p>@${username}</p><p>t.me/${username}</p><p>Auction Your Username</p><p>Make an offer</p></body></html>`
});
const activeAuction = username => ({
 httpStatus:200,finalUrl:"https://fragment.com/username/"+username,targetUrl:"https://fragment.com/username/"+username,username,
 html:`<html><head><title>Buy @${username}</title><meta property="og:description" content="An auction to get the Telegram username @${username} is in progress."></head><body><h1>${username}.t.me</h1><p>@${username}</p><p>On auction</p><p>Highest Bid</p><p>Minimum Bid</p><h2>Bid History</h2></body></html>`
});

test("Make-an-offer page is an occupied username, not an auction",()=>{
 const value=classifyFragmentUsernamePage(makeOffer("glowray"));
 assert.equal(value.status,"found");
 assert.equal(value.error_code,"FRAGMENT_USERNAME_TAKEN");
});
test("confirmed active auction is classified as Fragment",()=>{
 assert.equal(classifyFragmentUsernamePage(activeAuction("tokyo")).status,"listed");
});
test("generic Fragment navigation words never create a false listing",()=>{
 const value=classifyFragmentUsernamePage({...makeOffer("glowray"),html:"<html><head><title>glowray – Fragment</title></head><body>Auction Your Username. Make an offer. Place bid.</body></html>"});
 assert.equal(value.status,"inconclusive");
});
test("HTTP errors and redirects remain distinct",()=>{
 const base=activeAuction("tokyo");
 assert.equal(classifyFragmentUsernamePage({...base,httpStatus:404}).status,"not_found");
 assert.equal(classifyFragmentUsernamePage({...base,httpStatus:403}).status,"unavailable");
 assert.equal(classifyFragmentUsernamePage({...base,finalUrl:"https://example.com/username/tokyo"}).status,"unavailable");
 assert.equal(classifyFragmentUsernamePage({...base,targetUrl:"https://fragment.com/username/other"}).status,"error");
});
