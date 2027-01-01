import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { classifyFragmentUsernamePage } from "./fragment-page-parser.js";
import { classifyUsernameEvidence } from "./evidence-classifier.js";
const SUPABASE_URL=Deno.env.get("SUPABASE_URL")??"";
const SUPABASE_ANON_KEY=Deno.env.get("SUPABASE_ANON_KEY")??"";
const SUPABASE_SERVICE_ROLE_KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")??"";
const BOT_TOKEN=Deno.env.get("TELEGRAM_BOT_TOKEN")??"";
const supabaseAdmin=SUPABASE_SERVICE_ROLE_KEY?createClient(SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}}):null;
const corsHeaders={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store, private","Vary":"Authorization, Origin"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:corsHeaders});
const USERNAME_RE=/^[A-Za-z][A-Za-z0-9_]{4,31}$/;
const ROOTS=["aero","aura","astra","avira","azura","blaze","cinder","cyra","dawn","echo","ember","evora","fable","flare","flint","glow","halo","indra","ivory","juno","kairo","kira","lumen","luma","lunar","lyra","maven","mira","nexa","nori","nova","onyx","orbi","pixel","quartz","riven","sable","sora","solace","solis","vanta","velox","vexa","viora","vivid","wave","xeno","yuna","zarya","zenith","aether","bloom","charm","dream","mellow","muse","velvet","orbit","prism","rune","silk","serene"];
const ENDINGS=["arc","core","dash","drift","echo","flow","fox","glow","grid","hub","lab","lane","loop","luxe","mark","mode","nest","note","nova","orbit","pulse","ray","rise","shift","spark","studio","sync","wave","works","zen","bloom","dream","muse","mint","charm","verse","aura","light","craft","space"];
type Outcome="found"|"not_found"|"inconclusive"|"listed"|"unavailable"|"error"|"rate_limited";
type MethodResult={method:string;status:Outcome;checked_at:string;url?:string;title?:string;peer_type?:string;price_label?:string;error_code?:string};
function clampInt(v:unknown,d:number,min:number,max:number){const n=Number(v);return Number.isFinite(n)?Math.min(max,Math.max(min,Math.floor(n))):d;}
function categoryFor(u:string){if(u.length<=7)return "Короткий";if(u.includes("_"))return "Комбинация";if(/\d/.test(u))return "С цифрами";if(u.length>=13)return "Редкий";return "Читаемый";}
function qualityScore(u:string){
 const value=u.toLowerCase(),n=value.length,letters=value.replace(/[^a-z]/g,"");
 let score=n<=6?94:n<=8?90:n<=11?84:n<=15?76:66;
 if(/(.)\\1{2,}/i.test(value))score-=22;
 if(/([a-z])\\1/i.test(value))score-=5;
 if(/[^a-z]/i.test(value))score-=8;
 const vowels=(letters.match(/[aeiouy]/g)||[]).length,ratio=letters.length?vowels/letters.length:0;
 if(ratio>=.28&&ratio<=.56)score+=8;else if(ratio>=.22&&ratio<=.64)score+=3;else score-=9;
 if(/[bcdfghjklmnpqrstvwxz]{4,}/i.test(letters))score-=13;
 if(/[aeiouy]{3,}/i.test(letters))score-=7;
 if(/([a-z]{2,})\\1/i.test(letters))score-=12;
 const transitions=(letters.match(/[aeiouy]+/g)||[]).length;
 if(transitions>=2&&transitions<=4)score+=5;
 if(/^[a-z]+$/i.test(value))score+=4;
 if(/^[aeiou]/i.test(value))score+=1;
 if(/[aeiouy]$/i.test(value))score+=2;
 if(/^[xzq]/i.test(value))score+=1;
 if(/\\d/.test(value))score-=9;
 if(value.includes("_"))score-=8;
 if(value.includes("__"))score-=14;
 if(/[0-9]{3,}/.test(value))score-=12;
 return Math.max(0,Math.min(100,Math.round(score)));
}
function shuffle<T>(a:T[]){const x=[...a],r=new Uint32Array(1);for(let i=x.length-1;i>0;i--){crypto.getRandomValues(r);const j=r[0]%(i+1);[x[i],x[j]]=[x[j],x[i]];}return x;}
function generateCandidates(filters:Record<string,unknown>,count=180){
 const min=clampInt(filters.min_length,5,5,32),max=clampInt(filters.max_length,16,min,32),digits=filters.allow_digits===true,underscores=filters.allow_underscore===true,style=String(filters.style||"all"),pool=new Set<string>();
 for(const a of ROOTS)for(const b of ENDINGS){pool.add(a+b);if(underscores)pool.add(a+"_"+b);if(digits)pool.add(a+b+String((a.length+b.length)%9+1));}
 const chunks=["ae","io","ly","vx","zy","or","el","xy","nu","ra","mi","zo","ka","vi","no","ar"];
 for(const a of chunks)for(const b of chunks)if(a!==b)pool.add(a+b+(underscores?"_x":"x"));
 return shuffle([...pool]).filter(u=>u.length>=min&&u.length<=max).filter(u=>digits||!/\d/.test(u)).filter(u=>underscores||!u.includes("_"))
 .map(username=>({username,length:username.length,quality_score:qualityScore(username),category:categoryFor(username)}))
 .filter(x=>style==="short"?x.length<=8:style==="minimal"?x.length<=7&&x.quality_score>=80:style==="rare"?x.length>=9&&x.quality_score>=70:style==="readable"?["Читаемый","Короткий"].includes(x.category):true)
 .sort((a,b)=>b.quality_score-a.quality_score||a.length-b.length).slice(0,Math.min(600,Math.max(1,count)));
}
function makeResult(method:string,status:Outcome,details:Partial<MethodResult>={}):MethodResult{return {method,status,checked_at:new Date().toISOString(),...details};}
function textOf(html:string){return html.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]+>/g," ").replace(/&amp;/gi,"&").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,"<").replace(/&gt;/gi,">").replace(/\s+/g," ").trim();}
function meta(html:string,attribute:string,value:string){
 const key=attribute.replace(/[^a-z]/gi,""),v=value.replace(/[^a-z:._-]/gi,"");
 const p1=new RegExp("<meta[^>]+"+key+"=[\\\"']"+v+"[\\\"'][^>]+content=[\\\"']([^\\\"']*)[\\\"'][^>]*>","i");
 const p2=new RegExp("<meta[^>]+content=[\\\"']([^\\\"']*)[\\\"'][^>]+"+key+"=[\\\"']"+v+"[\\\"'][^>]*>","i");
 return textOf(html.match(p1)?.[1]||html.match(p2)?.[1]||"");
}
function block(html:string,name:string){const n=name.replace(/[^a-z_]/gi,"");return textOf(html.match(new RegExp("<div[^>]+class=[\\\"'][^\\\"']*"+n+"[^\\\"']*[\\\"'][^>]*>([\\s\\S]*?)</div>","i"))?.[1]||"");}
function outcome(method:string,status:Outcome,url:string,code:string,details:Partial<MethodResult>={}){return makeResult(method,status,{url,error_code:code,...details});}
async function checkBotApi(username:string):Promise<MethodResult>{
 const url="https://t.me/"+encodeURIComponent(username);
 if(!BOT_TOKEN)return outcome("telegram_bot_api.getChat","unavailable",url,"BOT_TOKEN_NOT_CONFIGURED");
 try{
  const res=await fetch("https://api.telegram.org/bot"+BOT_TOKEN+"/getChat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:"@"+username}),signal:AbortSignal.timeout(7000)});
  const data=await res.json().catch(()=>({}));
  if(res.ok&&data?.ok&&data?.result)return makeResult("telegram_bot_api.getChat","found",{url,title:String(data.result.title||data.result.first_name||data.result.username||"").slice(0,100),peer_type:String(data.result.type||"unknown").slice(0,24)});
  const description=String(data?.description||"");
  if(res.status===429||Number(data?.error_code)===429)return outcome("telegram_bot_api.getChat","rate_limited",url,"BOT_API_RATE_LIMIT");
  if(/chat not found|username not found|chat_id_invalid|peer_id_invalid/i.test(description))return outcome("telegram_bot_api.getChat","inconclusive",url,"BOT_API_DOES_NOT_RESOLVE_PERSONAL_USERNAMES");
  return outcome("telegram_bot_api.getChat",res.status===401||res.status===403?"unavailable":"error",url,"BOT_API_"+String(data?.error_code||"ERROR").replace(/[^A-Z0-9_.-]/gi,"_").slice(0,40));
 }catch(e){return outcome("telegram_bot_api.getChat","error",url,e?.name==="TimeoutError"||e?.name==="AbortError"?"BOT_API_TIMEOUT":"BOT_API_REQUEST_FAILED");}
}
async function checkTelegramPage(username:string):Promise<MethodResult>{
 const url="https://t.me/"+encodeURIComponent(username);
 try{
  const res=await fetch(url,{headers:{Accept:"text/html,application/xhtml+xml","User-Agent":"Mozilla/5.0 (compatible; FLAMEXBOT-PublicUsernameChecker/1.0)"},redirect:"follow",cache:"no-store",signal:AbortSignal.timeout(8000)});
  const final=new URL(res.url||url);
  if(!["t.me","www.t.me","telegram.me","www.telegram.me"].includes(final.hostname.toLowerCase()))return outcome("telegram_public_page","unavailable",url,"REDIRECT_OUTSIDE_TELEGRAM");
  if(res.status===404||res.status===410)return outcome("telegram_public_page","not_found",url,"PUBLIC_PAGE_NOT_FOUND");
  if(!res.ok)return outcome("telegram_public_page",res.status===403||res.status===429?"unavailable":"error",url,"TELEGRAM_PAGE_HTTP_"+res.status);
  const html=(await res.text()).slice(0,600000);
  const title=block(html,"tgme_page_title")||meta(html,"property","og:title");
  const extra=block(html,"tgme_page_extra"),description=block(html,"tgme_page_description")||meta(html,"property","og:description");
  const generic=!title||/^telegram(?:\s*:\s*contact)?(?:\s+@?[a-z0-9_]+)?$/i.test(title)||title.toLowerCase()===username.toLowerCase()||title.toLowerCase()==="@"+username.toLowerCase();
  const positive=/subscriber|member|online|last seen|подписчик|участник|был(а)? в сети/i.test(extra)||description.length>12||/tgme_page_photo/i.test(html);
  if(!generic&&positive)return makeResult("telegram_public_page","found",{url,title:title.slice(0,100)});
  return makeResult("telegram_public_page","inconclusive",{url,...(title?{title:title.slice(0,100)}:{}),error_code:"PUBLIC_PAGE_DID_NOT_CONFIRM_PEER"});
 }catch(e){return outcome("telegram_public_page","error",url,e?.name==="TimeoutError"||e?.name==="AbortError"?"TELEGRAM_PAGE_TIMEOUT":"TELEGRAM_PAGE_REQUEST_FAILED");}
}
async function checkFragment(username:string):Promise<MethodResult>{
 const url="https://fragment.com/username/"+encodeURIComponent(username);
 try{
  const res=await fetch(url,{headers:{Accept:"text/html,application/xhtml+xml","User-Agent":"Mozilla/5.0 (compatible; FLAMEXBOT-PublicUsernameChecker/1.0)"},redirect:"follow",cache:"no-store",signal:AbortSignal.timeout(6000)});
  const finalUrl=res.url||url;
  let finalHost="";
  try{finalHost=new URL(finalUrl).hostname.toLowerCase();}catch{return outcome("fragment_public_page","error",url,"FRAGMENT_FINAL_URL_INVALID");}
  if(!["fragment.com","www.fragment.com"].includes(finalHost))return outcome("fragment_public_page","unavailable",url,"FRAGMENT_REDIRECT_OUTSIDE_DOMAIN");
  const html=res.ok?(await res.text()).slice(0,700000):"";
  const parsed=classifyFragmentUsernamePage({httpStatus:res.status,finalUrl,targetUrl:url,username,html});
  return makeResult("fragment_public_page",parsed.status,{url:parsed.url||url,...(parsed.title?{title:parsed.title.slice(0,100)}:{}),...(parsed.error_code?{error_code:parsed.error_code}:{})});
 }catch(e){return outcome("fragment_public_page","unavailable",url,e?.name==="TimeoutError"||e?.name==="AbortError"?"FRAGMENT_TIMEOUT":"FRAGMENT_REQUEST_FAILED");}
}


async function checkPublicSearch(username:string):Promise<MethodResult>{
 const url="https://html.duckduckgo.com/html/?q="+encodeURIComponent("site:t.me/"+username);
 try{
  const res=await fetch(url,{headers:{Accept:"text/html,application/xhtml+xml","User-Agent":"Mozilla/5.0 (compatible; FLAMEXBOT-PublicUsernameChecker/1.0)"},redirect:"follow",cache:"no-store",signal:AbortSignal.timeout(7000)});
  if(res.status===403||res.status===429)return outcome("public_search_index","unavailable",url,"PUBLIC_SEARCH_BLOCKED");
  if(!res.ok)return outcome("public_search_index","error",url,"PUBLIC_SEARCH_HTTP_"+res.status);
  const html=(await res.text()).slice(0,500000);
  if(/captcha|unusual traffic|automated queries/i.test(html.slice(0,50000)))return outcome("public_search_index","unavailable",url,"PUBLIC_SEARCH_CHALLENGE");
  const links=[...html.matchAll(/(?:href|data-href)=[\\\"']([^\\\"']+)[\\\"']/gi)].map(m=>m[1].replace(/&amp;/g,"&"));
  for(const link of links){
   try{
    let u=new URL(link,"https://html.duckduckgo.com");
    if(u.hostname.endsWith("duckduckgo.com")&&u.searchParams.has("uddg"))u=new URL(u.searchParams.get("uddg")||"");
    const host=u.hostname.toLowerCase().replace(/^www\./,"");
    if(host!=="t.me"&&host!=="telegram.me")continue;
    const parts=u.pathname.split("/").filter(Boolean),handle=parts[0]==="s"?parts[1]:parts[0];
    if(handle&&handle.toLowerCase()===username.toLowerCase())return makeResult("public_search_index","found",{url:"https://t.me/"+encodeURIComponent(username)});
   }catch{/* Ignore malformed public search results. */}
  }
  return outcome("public_search_index","not_found",url,"NO_EXACT_PUBLIC_INDEX_RESULT");
 }catch(e){return outcome("public_search_index","unavailable",url,e?.name==="TimeoutError"||e?.name==="AbortError"?"PUBLIC_SEARCH_TIMEOUT":"PUBLIC_SEARCH_REQUEST_FAILED");}
}
async function checkCandidate(username:string){
 const checkedAt=new Date().toISOString();
 if(!USERNAME_RE.test(username))return {status:"invalid" as const,checked_at:checkedAt,error_code:"USERNAME_INVALID",methods:[] as MethodResult[]};
 const methods=await Promise.all([
  checkBotApi(username),
  checkTelegramPage(username),
  checkFragment(username),
  checkPublicSearch(username),
 ]);
 const classification=classifyUsernameEvidence(methods);
 return {...classification,methods,checked_at:checkedAt};
}




Deno.serve(async(request:Request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:corsHeaders});
 if(request.method!=="POST")return reply({error:"Method not allowed"},405);
 const authorization=request.headers.get("Authorization")||"",token=authorization.replace(/^Bearer\s+/i,"");
 if(!token||!SUPABASE_URL||!SUPABASE_ANON_KEY)return reply({error:"Требуется авторизация FLAMEXBOT."},401);
 const supabase=createClient(SUPABASE_URL,SUPABASE_ANON_KEY,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data:authData,error:authError}=await supabase.auth.getUser(token);
 if(authError||!authData.user)return reply({error:"Сессия истекла. Войди в FLAMEXBOT заново."},401);
 if(!supabaseAdmin)return reply({error:"Сервис поиска временно недоступен.",code:"SERVER_STORAGE_NOT_CONFIGURED"},503);
 const userId=authData.user.id,body=await request.json().catch(()=>({} as any)),action=String(body?.action||"status");
 if(action==="status")return reply({
  ok:true,candidate_generation:"ready",results_per_search:1,max_saved_items:10,
  checker:{configured:true,mode:"public-only",guarantees_personal_username_availability:false,
   reason:"Публичные проверки через Bot API, t.me, Fragment и поисковый индекс не подтверждают право зарегистрировать личный username. Статус «Предположительно свободен» не является гарантией."},
  methods:["telegram_bot_api.getChat","telegram_public_page","fragment_public_page","public_search_index","local_format"],
 });
 if(action==="search"||action==="generate"){
  const filters=body?.filters&&typeof body.filters==="object"?body.filters:{},pool=generateCandidates(filters,600);
  const {data:search,error:searchError}=await supabaseAdmin.from("flamexbot_username_searches").insert({
   user_id:userId,filters,generated_count:pool.length,status:"generated",result_status:"public_check_pending",attempt_count:0,
  }).select("id,created_at").single();
  if(searchError)return reply({error:"Не удалось сохранить поиск.",code:"SEARCH_SAVE_FAILED"},500);

  const staleBefore=new Date(Date.now()-10*60*1000).toISOString();
  const {error:staleError}=await supabaseAdmin.from("flamexbot_username_result_history").update({
   status:"error",error_code:"CHECK_TIMEOUT",checked_at:new Date().toISOString(),
  }).eq("user_id",userId).eq("status","checking").lt("created_at",staleBefore);
  if(staleError)return reply({ok:false,result:null,search,error:"Не удалось восстановить незавершённую историю проверок.",code:"STALE_HISTORY_RECOVERY_FAILED"},503);

  const {data:oldRows,error:historyError}=await supabaseAdmin.from("flamexbot_username_result_history")
    .select("username").eq("user_id",userId).order("created_at",{ascending:false}).limit(5000);
  if(historyError)return reply({ok:false,result:null,search,error:"Не удалось прочитать историю поиска.",code:"HISTORY_READ_FAILED"},500);
  const seen=new Set((oldRows||[]).map(row=>String(row.username).toLowerCase()));
  const candidates=pool.filter(x=>!seen.has(x.username.toLowerCase())).slice(0,5);
  if(!candidates.length){
   await supabaseAdmin.from("flamexbot_username_searches").update({
    result_status:"pool_exhausted",attempt_count:0,status:"completed",
   }).eq("id",search.id).eq("user_id",userId);
   return reply({ok:true,result:null,search,attempt_count:0,status:"not_found",
    message:"Новые варианты закончились: ранее проверенные имена повторно не выдаются."});
  }

  let attempts=0,duplicatesSkipped=0,fallbackResult:null|{candidate:any;checked:any}=null;
  for(const candidate of candidates){
   const {data:allowed,error:limitError}=await supabase.rpc("claim_flamexbot_username_check_slot",{p_limit:10});
   if(limitError){
    await supabaseAdmin.from("flamexbot_username_searches").update({
     result_status:"rate_limit_error",attempt_count:attempts,status:"completed",error_code:"RATE_LIMIT_CHECK_FAILED",
    }).eq("id",search.id).eq("user_id",userId);
    return reply({ok:false,result:null,search,attempt_count:attempts,error:"Не удалось проверить лимит частоты запросов.",code:"RATE_LIMIT_CHECK_FAILED"},503);
   }
   if(allowed!==true){
    await supabaseAdmin.from("flamexbot_username_searches").update({
     result_status:"rate_limited",attempt_count:attempts,status:"completed",error_code:"USERNAME_CHECK_RATE_LIMIT",
    }).eq("id",search.id).eq("user_id",userId);
    return reply({ok:false,result:null,search,attempt_count:attempts,error:"Лимит публичных проверок исчерпан. Подожди минуту и попробуй снова.",code:"USERNAME_CHECK_RATE_LIMIT",retry_after_seconds:60},429);
   }

   const {data:reservation,error:reserveError}=await supabaseAdmin.from("flamexbot_username_result_history").insert({
    user_id:userId,search_id:search.id,username:candidate.username,status:"checking",
    quality_score:candidate.quality_score,methods:[],checked_at:new Date().toISOString(),
   }).select("id").single();
   if(reserveError?.code==="23505"){duplicatesSkipped++;continue;}
   if(reserveError||!reservation?.id){
    await supabaseAdmin.from("flamexbot_username_searches").update({
     result_status:"history_reservation_failed",attempt_count:attempts,status:"completed",error_code:"HISTORY_RESERVATION_FAILED",
    }).eq("id",search.id).eq("user_id",userId);
    console.error("USERNAME_HISTORY_RESERVATION_FAILED",reserveError?.code||"NO_ROW");
    return reply({ok:false,result:null,search,attempt_count:attempts,error:"Не удалось зарезервировать username в истории. Повтори поиск.",code:"HISTORY_RESERVATION_FAILED"},503);
   }

   let checked;
   try{checked=await checkCandidate(candidate.username);}catch(error){
    checked={status:"error",checked_at:new Date().toISOString(),error_code:"UNEXPECTED_CHECK_ERROR",methods:[]};
    console.error("USERNAME_CHECK_UNEXPECTED_FAILURE",String(error?.message||"UNKNOWN").slice(0,100));
   }
   attempts++;
   const {error:historyWriteError}=await supabaseAdmin.from("flamexbot_username_result_history").update({
    status:checked.status,methods:checked.methods||[],error_code:checked.error_code||null,checked_at:checked.checked_at,
   }).eq("id",reservation.id).eq("user_id",userId);
   if(historyWriteError){
    console.error("USERNAME_HISTORY_FINALIZE_FAILED",historyWriteError.code||"DB_ERROR");
    return reply({ok:false,result:null,search,attempt_count:attempts,error:"Проверка завершилась, но её результат не удалось сохранить. Открой историю перед повтором.",code:"HISTORY_FINALIZE_FAILED"},503);
   }

   const {error:checkWriteError}=await supabaseAdmin.from("flamexbot_username_checks").insert({
    user_id:userId,username:candidate.username,status:checked.status,error_code:checked.error_code||null,
    checked_at:checked.checked_at,methods:checked.methods||[],confirmed:false,
   });
   if(checkWriteError)console.warn("USERNAME_CHECK_AUDIT_WRITE_FAILED",checkWriteError.code||"DB_ERROR");
   const watchStatus=checked.status==="inconclusive"?"unknown":checked.status;
   const {error:watchError}=await supabaseAdmin.from("flamexbot_username_watches").update({
    status:watchStatus,last_checked_at:checked.checked_at,last_error_code:checked.error_code||null,updated_at:checked.checked_at,
   }).eq("user_id",userId).eq("username",candidate.username);
   if(watchError)console.warn("USERNAME_WATCH_REFRESH_FAILED",watchError.code||"DB_ERROR");

   if(!fallbackResult&&(checked.status==="inconclusive"||checked.status==="unavailable"))fallbackResult={candidate,checked};

   if(checked.status==="suspected_free"||checked.status==="fragment"){
    const value={username:candidate.username,length:candidate.length,quality_score:candidate.quality_score,category:candidate.category,
     status:checked.status,checked_at:checked.checked_at,methods:checked.methods,error_code:checked.error_code||null,
     availability_guaranteed:false,...(checked.note?{note:checked.note}:{}),...(checked.fragment_url?{fragment_url:checked.fragment_url}:{})};
    const {error:searchUpdateError}=await supabaseAdmin.from("flamexbot_username_searches").update({
     result_status:checked.status,selected_username:candidate.username,methods:checked.methods,attempt_count:attempts,status:"completed",error_code:null,
    }).eq("id",search.id).eq("user_id",userId);
    if(searchUpdateError)return reply({ok:false,result:null,search,attempt_count:attempts,error:"Результат сохранён в истории, но карточка поиска не обновилась.",code:"SEARCH_RESULT_SAVE_FAILED"},503);
    return reply({ok:true,result:value,search,attempt_count:attempts,status:"found"});
   }
  }

  if(fallbackResult){
   const {candidate,checked}=fallbackResult;
   const note=checked.status==="inconclusive"
    ?"Публичные источники не смогли подтвердить, занят ли этот username. Это не означает, что имя свободно — проверь его вручную в Telegram."
    :"Часть публичных источников недоступна. Статус username не установлен; это не подтверждение доступности.";
   const value={username:candidate.username,length:candidate.length,quality_score:candidate.quality_score,category:candidate.category,
    status:checked.status,checked_at:checked.checked_at,methods:checked.methods||[],error_code:checked.error_code||null,
    availability_guaranteed:false,note};
   const {error:searchUpdateError}=await supabaseAdmin.from("flamexbot_username_searches").update({
    result_status:checked.status,selected_username:candidate.username,methods:checked.methods||[],attempt_count:attempts,status:"completed",error_code:checked.error_code||null,
   }).eq("id",search.id).eq("user_id",userId);
   if(searchUpdateError)return reply({ok:false,result:null,search,attempt_count:attempts,error:"Результат сохранён в истории, но карточка поиска не обновилась.",code:"SEARCH_RESULT_SAVE_FAILED"},503);
   return reply({ok:true,result:value,search,attempt_count:attempts,status:checked.status,message:note});
  }

  await supabaseAdmin.from("flamexbot_username_searches").update({
   result_status:"not_found",attempt_count:attempts,status:"completed",error_code:null,
  }).eq("id",search.id).eq("user_id",userId);
  return reply({ok:true,result:null,search,attempt_count:attempts,status:"not_found",
   message:duplicatesSkipped===candidates.length
    ?"Другой параллельный поиск уже зарезервировал эти варианты. Нажми «Следующий юзернейм» ещё раз."
    :"Проверенные варианты заняты. Попробуй следующий поиск."});
 }
 if(action==="history"){
  const {data,error}=await supabase.from("flamexbot_username_result_history").select("username,status,quality_score,methods,error_code,checked_at,created_at").order("created_at",{ascending:false}).limit(20);
  return error?reply({error:"Не удалось загрузить историю проверок."},500):reply({ok:true,history:data||[]});
 }
 if(action==="favorites"){
  const {data,error}=await supabase.from("flamexbot_username_favorites").select("*").order("created_at",{ascending:false}).limit(100);
  return error?reply({error:"Не удалось загрузить избранное."},500):reply({ok:true,favorites:data||[]});
 }
 if(action==="favorite_add"){
  const username=String(body?.username||"").replace(/^@/,"").toLowerCase();
  if(!USERNAME_RE.test(username))return reply({error:"Некорректный username."},400);
  const {error}=await supabase.from("flamexbot_username_favorites").upsert({user_id:userId,username,quality_score:clampInt(body?.quality_score,0,0,100),category:String(body?.category||"candidate").slice(0,40)},{onConflict:"user_id,username",ignoreDuplicates:true});
  return error?reply({error:"Не удалось сохранить username."},500):reply({ok:true});
 }
 if(action==="favorite_remove"){
  const username=String(body?.username||"").replace(/^@/,"").toLowerCase();
  const {error}=await supabase.from("flamexbot_username_favorites").delete().eq("user_id",userId).eq("username",username);
  return error?reply({error:"Не удалось удалить из избранного."},500):reply({ok:true});
 }
 if(action==="watches"){
  const {data,error}=await supabase.from("flamexbot_username_watches").select("*").order("created_at",{ascending:false}).limit(10);
  return error?reply({error:"Не удалось загрузить список сохранённых имён."},500):reply({ok:true,watches:data||[]});
 }
 if(action==="watch_add"){
  const username=String(body?.username||"").replace(/^@/,"").toLowerCase();
  if(!USERNAME_RE.test(username))return reply({error:"Некорректный username."},400);
  const {error}=await supabase.from("flamexbot_username_watches").upsert({user_id:userId,username,status:"pending_setup",is_enabled:false,notify_when_available:false,updated_at:new Date().toISOString()},{onConflict:"user_id,username",ignoreDuplicates:true});
  if(error)return reply({error:error.message?.includes("USERNAME_WATCH_LIMIT_REACHED")?"Можно сохранить не больше 10 имён.":"Не удалось сохранить имя.",code:"WATCH_SAVE_FAILED"},400);
  return reply({ok:true,state:"saved"});
 }
 if(action==="watch_remove"){
  const username=String(body?.username||"").replace(/^@/,"").toLowerCase();
  const {error}=await supabase.from("flamexbot_username_watches").delete().eq("user_id",userId).eq("username",username);
  return error?reply({error:"Не удалось удалить имя из списка."},500):reply({ok:true});
 }
 return reply({error:"Неизвестное действие Username Finder."},400);
});
