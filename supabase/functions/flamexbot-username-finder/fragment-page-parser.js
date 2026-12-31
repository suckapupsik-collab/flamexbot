function decodeHtml(value){
 return String(value||"").replace(/&amp;/gi,"&").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,"<").replace(/&gt;/gi,">");
}
function visibleText(html){
 return decodeHtml(String(html||"").replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]+>/g," ")).replace(/\s+/g," ").trim();
}
function readMeta(html,key){
 const tags=String(html||"").match(/<meta\b[^>]*>/gi)||[];
 for(const tag of tags){
  const name=tag.match(/(?:property|name)=["']([^"']+)["']/i)?.[1]||"";
  if(name.toLowerCase()!==key.toLowerCase())continue;
  const content=tag.match(/content=["']([^"']*)["']/i)?.[1]||"";
  return decodeHtml(content);
 }
 return "";
}
function safeTarget(username,targetUrl){
 try{
  const target=new URL(targetUrl),parts=target.pathname.split("/").filter(Boolean);
  return target.hostname.toLowerCase()==="fragment.com"&&parts.length===2&&parts[0]==="username"&&parts[1].toLowerCase()===username.toLowerCase();
 }catch{return false;}
}
export function classifyFragmentUsernamePage({httpStatus,finalUrl,targetUrl,username,html}){
 const handle=String(username||"").toLowerCase();
 if(!/^[a-z][a-z0-9_]{4,31}$/.test(handle)||!safeTarget(handle,targetUrl))return {status:"error",error_code:"FRAGMENT_TARGET_MISMATCH",url:targetUrl};
 let final;
 try{final=new URL(finalUrl||targetUrl);}catch{return {status:"error",error_code:"FRAGMENT_FINAL_URL_INVALID",url:targetUrl};}
 if(!["fragment.com","www.fragment.com"].includes(final.hostname.toLowerCase()))return {status:"unavailable",error_code:"FRAGMENT_REDIRECT_OUTSIDE_DOMAIN",url:targetUrl};
 if(httpStatus===404||httpStatus===410)return {status:"not_found",error_code:"FRAGMENT_PAGE_NOT_FOUND",url:targetUrl};
 if(httpStatus===403||httpStatus===429)return {status:"unavailable",error_code:"FRAGMENT_PUBLIC_PAGE_BLOCKED",url:targetUrl};
 if(httpStatus<200||httpStatus>=300)return {status:"error",error_code:"FRAGMENT_HTTP_"+httpStatus,url:targetUrl};

 const source=String(html||"");
 const title=visibleText(source.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||readMeta(source,"og:title"));
 const description=readMeta(source,"og:description")||readMeta(source,"description");
 const body=visibleText(source),exact="@"+handle;
 const makeOfferTitle=title.trim().toLowerCase()==="make an offer for "+exact;
 const takenDescription=description.toLowerCase().startsWith(exact+" is taken");
 const alreadyClaimed=/someone already claimed this username on telegram/i.test(body);
 const bodyIdentifiesHandle=body.toLowerCase().includes(exact)||body.toLowerCase().includes("t.me/"+handle);
 if(makeOfferTitle&&takenDescription&&alreadyClaimed&&bodyIdentifiesHandle){
  return {status:"found",error_code:"FRAGMENT_USERNAME_TAKEN",title,url:targetUrl};
 }

 const buyTitle=title.trim().toLowerCase()==="buy "+exact;
 const auctionDescription=description.toLowerCase().includes("auction to get the telegram username "+exact+" is in progress");
 const onAuction=body.toLowerCase().includes("on auction")&&bodyIdentifiesHandle;
 const bidDetails=/highest bid/i.test(body)&&/minimum bid/i.test(body)&&/bid history/i.test(body);
 if(buyTitle&&auctionDescription&&onAuction&&bidDetails){
  return {status:"listed",title,url:targetUrl};
 }

 return {status:"inconclusive",title:title.slice(0,100),error_code:"FRAGMENT_STATE_NOT_CONFIRMED",url:targetUrl};
}
