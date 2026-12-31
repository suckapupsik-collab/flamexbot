import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const WORKER_URL = Deno.env.get("USERNAME_MTPROTO_WORKER_URL") ?? "";
const WORKER_KEY = Deno.env.get("USERNAME_MTPROTO_WORKER_KEY") ?? "";

const supabaseAdmin = SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store, private",
  "Vary": "Authorization, Origin",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

const USERNAME_RE = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
const ROOTS = [
  "aero","aura","astra","avira","azura","blaze","cinder","cyra","dawn","echo",
  "ember","evora","fable","flare","flint","glow","halo","indra","ivory","juno",
  "kairo","kira","lumen","luma","lunar","lyra","maven","mira","nexa","nori",
  "nova","onyx","orbi","pixel","quartz","riven","sable","sora","solace","solis",
  "vanta","velox","vexa","viora","vivid","wave","xeno","yuna","zarya","zenith",
];
const ENDINGS = [
  "arc","core","dash","drift","echo","flow","fox","glow","grid","hub","lab",
  "lane","loop","luxe","mark","mode","nest","note","nova","orbit","pulse","ray",
  "rise","shift","spark","studio","sync","wave","works","zen",
];

function clampInt(value: unknown, fallback: number, min: number, max: number) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.min(max, Math.max(min, Math.floor(num))) : fallback;
}
function categoryFor(username: string) {
  if (username.length <= 7) return "Короткий";
  if (username.includes("_")) return "Комбинация";
  if (/\d/.test(username)) return "С цифрами";
  if (username.length >= 13) return "Редкий";
  return "Читаемый";
}
function qualityScore(username: string) {
  const len = username.length;
  let score = len <= 6 ? 97 : len <= 8 ? 92 : len <= 11 ? 84 : len <= 15 ? 75 : 64;
  if (/(.)\1{2,}/i.test(username)) score -= 18;
  if (/([a-z])\1/i.test(username)) score -= 5;
  const letters = username.replace(/[^a-z]/gi, "");
  const vowels = (letters.match(/[aeiouy]/gi) || []).length;
  const vowelRatio = letters.length ? vowels / letters.length : 0;
  if (vowelRatio >= 0.25 && vowelRatio <= 0.58) score += 7;
  else if (vowelRatio < 0.18 || vowelRatio > 0.72) score -= 8;
  if (/\d/.test(username)) score -= 7;
  if (username.includes("_")) score -= 6;
  if (username.includes("__")) score -= 14;
  if (/[0-9]{3,}/.test(username)) score -= 12;
  if (/^[a-z]+$/i.test(username)) score += 3;
  return Math.max(0, Math.min(100, Math.round(score)));
}
function shuffle<T>(input: T[]): T[] {
  const result = [...input];
  const random = new Uint32Array(1);
  for (let i=result.length-1;i>0;i--) {
    crypto.getRandomValues(random);
    const j=random[0]%(i+1);
    [result[i],result[j]]=[result[j],result[i]];
  }
  return result;
}
function generateCandidates(filters: Record<string, unknown>, count = 180) {
  const minLength=clampInt(filters.min_length,5,5,32);
  const maxLength=clampInt(filters.max_length,16,minLength,32);
  const allowDigits=filters.allow_digits===true;
  const allowUnderscore=filters.allow_underscore===true;
  const style=String(filters.style||"all");
  const pool=new Set<string>();
  for(const root of ROOTS){
    for(const ending of ENDINGS){
      pool.add(root+ending);
      if(allowUnderscore)pool.add(root+"_"+ending);
      if(allowDigits)pool.add(root+ending+String((root.length+ending.length)%9+1));
    }
  }
  const fragments=["ae","io","ly","vx","zy","or","el","xy","nu","ra","mi","zo","ka","vi","no","ar"];
  for(const first of fragments)for(const second of fragments){
    if(first!==second)pool.add(first+second+(allowUnderscore?"_x":"x"));
  }
  const candidates=shuffle([...pool])
    .filter(username=>username.length>=minLength&&username.length<=maxLength)
    .filter(username=>allowDigits||!/\d/.test(username))
    .filter(username=>allowUnderscore||!username.includes("_"))
    .map(username=>({username,length:username.length,quality_score:qualityScore(username),category:categoryFor(username)}))
    .filter(candidate=>{
      if(style==="short")return candidate.length<=8;
      if(style==="rare")return candidate.length>=9&&candidate.quality_score>=70;
      if(style==="readable")return candidate.category==="Читаемый"||candidate.category==="Короткий";
      return true;
    })
    .sort((a,b)=>b.quality_score-a.quality_score||a.length-b.length);
  return shuffle(candidates).slice(0,Math.min(240,Math.max(1,count)))
    .sort((a,b)=>b.quality_score-a.quality_score||a.length-b.length);
}

async function workerHealth() {
  if(!WORKER_URL||!WORKER_KEY) {
    return {configured:false,code:"CHECKER_NOT_CONFIGURED",reason:"Нужен отдельный проверяющий MTProto worker с пользовательской сессией, одобренной владельцем проекта. API ID, API hash и session string не хранятся в Mini App."};
  }
  try {
    const response=await fetch(new URL("/health",WORKER_URL),{
      headers:{Authorization:"Bearer "+WORKER_KEY},
      cache:"no-store",
      signal:AbortSignal.timeout(5000),
    });
    if(!response.ok)throw new Error("worker status "+response.status);
    const health=await response.json();
    const ready=health?.ok===true&&health?.mtproto_ready===true&&health?.single_session===true;
    return {
      configured:ready,
      code:ready?"READY":health?.code||"CHECKER_NOT_READY",
      reason:health?.reason|| (ready?"MTProto worker готов к проверкам.":"Worker доступен, но его пользовательская сессия или single-session режим не готовы."),
    };
  } catch {
    return {configured:false,code:"CHECKER_UNAVAILABLE",reason:"Не удалось связаться с проверяющим сервисом. Ни один username не был отмечен как свободный."};
  }
}

function getMethodResult(payload:any, aliases:string[], canonical:string) {
  const containers=[payload?.method_results,payload?.methods,payload?.results,payload?.checks];
  for(const container of containers){
    if(Array.isArray(container)){
      const found=container.find((item:any)=>aliases.includes(String(item?.method||item?.name||item?.key||"")));
      if(found)return found;
    } else if(container&&typeof container==="object"){
      for(const alias of aliases){
        if(container[alias]!==undefined)return container[alias];
      }
    }
  }
  return null;
}
function methodCode(result:any) {
  return String(result?.error_code||result?.code||result?.error?.message||"");
}
function isSuccessfulResolve(result:any) {
  if(!result||result.ok!==true)return false;
  return Boolean(result.peer||result.chat||result.user||result.resolved||result.result?.peer||result.result?.user);
}
function isSuccessfulBotChat(result:any) {
  return Boolean(result&&result.ok===true&&(result.chat||result.result?.id||result.result?.type));
}
function safeMethodSummary(payload:any) {
  const output:Array<{method:string;status:string;error_code?:string}>=[];
  const rows=Array.isArray(payload?.method_results)?payload.method_results:
    Array.isArray(payload?.results)?payload.results:
    Array.isArray(payload?.checks)?payload.checks:[];
  for(const row of rows){
    const method=String(row?.method||row?.name||"");
    if(!["account.checkUsername","contacts.resolveUsername","bot_api.getChat"].includes(method))continue;
    const code=methodCode(row);
    const status=code.startsWith("FLOOD_WAIT")?"rate_limited":row?.ok===true?"ok":"error";
    output.push({method,status,...(code?{error_code:code.slice(0,80)}:{})});
  }
  if(!output.length&&Array.isArray(payload?.methods_used)){
    for(const method of payload.methods_used){
      const value=String(method);
      if(["account.checkUsername","contacts.resolveUsername","bot_api.getChat"].includes(value))
        output.push({method:value,status:"reported"});
    }
  }
  return output;
}
function normalizeCheck(payload:any) {
  const account=getMethodResult(payload,["account_check","account.checkUsername"],"account.checkUsername");
  const contacts=getMethodResult(payload,["contacts_resolve","contacts.resolveUsername"],"contacts.resolveUsername");
  const botChat=getMethodResult(payload,["bot_api_get_chat","bot_api.getChat","getChat"],"bot_api.getChat");
  const accountCode=methodCode(account)||String(payload?.error_code||payload?.code||"");
  const flood=[accountCode,methodCode(contacts),methodCode(botChat)].find(code=>code.startsWith("FLOOD_WAIT"));
  const methods=safeMethodSummary(payload);
  const conflict=isSuccessfulResolve(contacts)||isSuccessfulBotChat(botChat);
  const accountAvailable=account?.ok===true&&(
    account.available===true||account.result===true||account.value===true||account.status==="free"
  );
  const accountOccupied=account?.ok===true&&(
    account.available===false||account.result===false||account.value===false||account.status==="occupied"
  );

  if(flood)return {status:"error",error_code:flood,methods,retry_after_seconds:clampInt(flood.match(/\d+/)?.[0],30,1,86400)};
  if(accountCode==="USERNAME_PURCHASE_AVAILABLE")return {status:"fragment",error_code:accountCode,methods};
  if(accountCode==="USERNAME_INVALID")return {status:"invalid",error_code:accountCode,methods};
  if(accountCode==="USERNAME_OCCUPIED"||accountOccupied)return {status:"occupied",error_code:"USERNAME_OCCUPIED",methods};
  if(accountCode==="USERNAME_NOT_AVAILABLE")return {status:"unavailable",error_code:accountCode,methods};
  if(accountAvailable&&conflict)return {status:"error",error_code:"SOURCE_CONFLICT",methods};
  if(accountAvailable)return {status:"free",error_code:null,methods,confirmed:true};
  if(isSuccessfulResolve(contacts)||isSuccessfulBotChat(botChat))return {status:"occupied",error_code:"USERNAME_OCCUPIED",methods};
  if(accountCode==="USERNAME_NOT_OCCUPIED")return {status:"error",error_code:"ACCOUNT_CHECK_REQUIRED",methods};
  return {status:"error",error_code:accountCode||"UNRECOGNIZED_TELEGRAM_RESPONSE",methods};
}

async function checkCandidate(username:string) {
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),15000);
  try{
    const response=await fetch(new URL("/v1/username/check",WORKER_URL),{
      method:"POST",
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+WORKER_KEY},
      body:JSON.stringify({
        username,
        mode:"user",
        method:"account.checkUsername",
        supplemental_methods:["contacts.resolveUsername","bot_api.getChat"],
      }),
      cache:"no-store",
      signal:controller.signal,
    });
    const payload=await response.json().catch(()=>({}));
    if(!response.ok&&!payload?.methods&&!payload?.method_results&&!payload?.results){
      return {status:"error",error_code:String(payload?.error_code||payload?.code||"WORKER_HTTP_"+response.status),methods:[]};
    }
    return normalizeCheck(payload);
  } catch(error) {
    return {status:"error",error_code:error?.name==="AbortError"?"CHECK_TIMEOUT":"CHECK_REQUEST_FAILED",methods:[]};
  } finally {
    clearTimeout(timeout);
  }
}

Deno.serve(async(request:Request)=>{
  if(request.method==="OPTIONS")return new Response("ok",{headers:corsHeaders});
  if(request.method!=="POST")return reply({error:"Method not allowed"},405);
  const authorization=request.headers.get("Authorization")||"";
  const token=authorization.replace(/^Bearer\s+/i,"");
  if(!token||!SUPABASE_URL||!SUPABASE_ANON_KEY)return reply({error:"Требуется авторизация FLAMEXBOT."},401);
  const supabase=createClient(SUPABASE_URL,SUPABASE_ANON_KEY,{
    global:{headers:{Authorization:"Bearer "+token}},
    auth:{persistSession:false,autoRefreshToken:false},
  });
  const {data:authData,error:authError}=await supabase.auth.getUser(token);
  if(authError||!authData.user)return reply({error:"Сессия истекла. Войди в FLAMEXBOT заново."},401);
  if(!supabaseAdmin)return reply({error:"Сервис поиска временно недоступен.",code:"SERVER_STORAGE_NOT_CONFIGURED"},503);
  const userId=authData.user.id;
  const body=await request.json().catch(()=>({} as any));
  const action=String(body?.action||"status");

  if(action==="status"){
    const checker=await workerHealth();
    return reply({ok:true,candidate_generation:"ready",checker,max_saved_items:10,results_per_search:1});
  }
  if(action==="search"||action==="generate"){
    const checker=await workerHealth();
    const filters=body?.filters&&typeof body.filters==="object"?body.filters:{};
    const candidatePool=generateCandidates(filters,240);
    const {data:search,error:searchError}=await supabaseAdmin.from("flamexbot_username_searches").insert({
      user_id:userId,
      filters,
      generated_count:candidatePool.length,
      status:"generated",
      result_status:checker.configured?"checking":"checker_not_configured",
      attempt_count:0,
    }).select("id,created_at").single();
    if(searchError)return reply({error:"Не удалось сохранить поиск.",code:"SEARCH_SAVE_FAILED"},500);

    if(!checker.configured){
      await supabaseAdmin.from("flamexbot_username_searches").update({
        result_status:"checker_not_configured",
        error_code:checker.code,
        attempt_count:0,
      }).eq("id",search.id).eq("user_id",userId);
      return reply({
        ok:true,result:null,search,attempt_count:0,
        message:checker.reason,
        error_code:checker.code,
        status:"not_found",
      });
    }

    const {data:historyRows,error:historyError}=await supabaseAdmin.from("flamexbot_username_result_history")
      .select("username").eq("user_id",userId).limit(5000);
    if(historyError)return reply({ok:false,result:null,error:"Не удалось прочитать историю поиска.",code:"HISTORY_READ_FAILED"},500);
    const seen=new Set((historyRows||[]).map(row=>String(row.username).toLowerCase()));
    const candidates=candidatePool.filter(item=>!seen.has(item.username.toLowerCase())).slice(0,3);
    if(!candidates.length){
      await supabaseAdmin.from("flamexbot_username_searches").update({result_status:"pool_exhausted"}).eq("id",search.id).eq("user_id",userId);
      return reply({ok:true,result:null,search,attempt_count:0,status:"not_found",message:"Доступный пул вариантов закончился. Все ранее проверенные имена исключены из повторной выдачи."});
    }

    let attemptCount=0;
    for(const candidate of candidates){
      const {data:slotAllowed,error:slotError}=await supabase.rpc("claim_flamexbot_username_check_slot",{p_limit:10});
      if(slotError)return reply({ok:false,result:null,search,attempt_count:attemptCount,error:"Не удалось проверить лимит частоты запросов.",code:"RATE_LIMIT_CHECK_FAILED"},503);
      if(slotAllowed!==true)return reply({ok:false,result:null,search,attempt_count:attemptCount,error:"Достигнут лимит проверок. Попробуй через минуту.",code:"USERNAME_CHECK_RATE_LIMIT",retry_after_seconds:60},429);

      const checkedAt=new Date().toISOString();
      const checked=await checkCandidate(candidate.username);
      attemptCount++;
      const historyRow={
        user_id:userId,search_id:search.id,username:candidate.username,status:checked.status,
        quality_score:candidate.quality_score,methods:checked.methods||[],error_code:checked.error_code||null,checked_at:checkedAt,
      };
      const {error:historyWriteError}=await supabaseAdmin.from("flamexbot_username_result_history").insert(historyRow);
      if(historyWriteError&&historyWriteError.code!=="23505")console.error("USERNAME_HISTORY_WRITE_FAILED",historyWriteError.code||"DB_ERROR");
      if(["free","fragment","occupied","unavailable","invalid","error"].includes(checked.status)){
        await supabaseAdmin.from("flamexbot_username_checks").insert({
          user_id:userId,username:candidate.username,status:checked.status,
          error_code:checked.error_code||null,checked_at:checkedAt,
          methods:checked.methods||[],confirmed:checked.confirmed===true,
        }).then(({error}:any)=>{if(error)console.warn("USERNAME_CHECK_AUDIT_WRITE_FAILED",error.code||"DB_ERROR");});
      }

      if(checked.status==="free"||checked.status==="fragment"){
        const result={
          username:candidate.username,length:candidate.length,quality_score:candidate.quality_score,
          category:candidate.category,status:checked.status,checked_at:checkedAt,methods:checked.methods||[],
          error_code:checked.error_code||null,confirmed:checked.status==="free"&&checked.confirmed===true,
        };
        await supabaseAdmin.from("flamexbot_username_searches").update({
          result_status:checked.status,selected_username:candidate.username,
          methods:checked.methods||[],attempt_count:attemptCount,error_code:null,status:"completed",
        }).eq("id",search.id).eq("user_id",userId);
        return reply({ok:true,result,search,attempt_count:attemptCount,status:"found"});
      }
      if(String(checked.error_code||"").startsWith("FLOOD_WAIT")){
        await supabaseAdmin.from("flamexbot_username_searches").update({
          result_status:"rate_limited",attempt_count:attemptCount,error_code:checked.error_code,methods:checked.methods||[],
        }).eq("id",search.id).eq("user_id",userId);
        return reply({ok:false,result:null,search,attempt_count:attemptCount,status:"not_found",error_code:checked.error_code,
          retry_after_seconds:checked.retry_after_seconds||30,message:"Telegram временно ограничил проверки. Повтори попытку позже."},429);
      }
    }

    await supabaseAdmin.from("flamexbot_username_searches").update({
      result_status:"not_found",attempt_count:attemptCount,status:"completed",
    }).eq("id",search.id).eq("user_id",userId);
    return reply({ok:true,result:null,search,attempt_count:attemptCount,status:"not_found",
      message:"Не удалось найти свободный юзернейм. Попробуй ещё раз."});
  }

  if(action==="history"){
    const {data,error}=await supabase.from("flamexbot_username_result_history")
      .select("username,status,quality_score,methods,error_code,checked_at,created_at")
      .order("created_at",{ascending:false}).limit(20);
    return error?reply({error:"Не удалось загрузить историю проверок."},500):reply({ok:true,history:data||[]});
  }
  if(action==="favorites"){
    const {data,error}=await supabase.from("flamexbot_username_favorites").select("*").order("created_at",{ascending:false}).limit(100);
    return error?reply({error:"Не удалось загрузить избранное."},500):reply({ok:true,favorites:data||[]});
  }
  if(action==="favorite_add"){
    const username=String(body?.username||"").replace(/^@/,"").toLowerCase();
    if(!USERNAME_RE.test(username))return reply({error:"Некорректный username."},400);
    const {error}=await supabase.from("flamexbot_username_favorites").upsert({
      user_id:userId,username,quality_score:clampInt(body?.quality_score,0,0,100),
      category:String(body?.category||"candidate").slice(0,40),
    },{onConflict:"user_id,username",ignoreDuplicates:true});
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
    const {error}=await supabase.from("flamexbot_username_watches").upsert({
      user_id:userId,username,status:"pending_setup",is_enabled:false,
      notify_when_available:false,updated_at:new Date().toISOString(),
    },{onConflict:"user_id,username",ignoreDuplicates:true});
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
