import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const SUPABASE_URL=Deno.env.get("SUPABASE_URL")??"";
const SUPABASE_ANON_KEY=Deno.env.get("SUPABASE_ANON_KEY")??"";
const SERVICE_ROLE_KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")??"";
const BOT_TOKEN=Deno.env.get("TELEGRAM_BOT_TOKEN")??"";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
async function telegram(method:string,payload:Record<string,unknown>={}){
 const response=await fetch("https://api.telegram.org/bot"+BOT_TOKEN+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok||result?.ok!==true)throw new Error(String(result?.description||method+" failed"));
 return result.result;
}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers});
 if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
 const authorization=req.headers.get("Authorization")||"";
 const token=authorization.startsWith("Bearer ")?authorization.slice(7):"";
 if(!token||!SUPABASE_URL||!SUPABASE_ANON_KEY||!SERVICE_ROLE_KEY||!BOT_TOKEN)return reply({error:"unauthorized"},401);
 try{
  const caller=createClient(SUPABASE_URL,SUPABASE_ANON_KEY,{global:{headers:{Authorization:authorization}},auth:{autoRefreshToken:false,persistSession:false}});
  const {data:authData,error:authError}=await caller.auth.getUser(token);
  if(authError||!authData.user)return reply({error:"unauthorized"},401);
  const admin=createClient(SUPABASE_URL,SERVICE_ROLE_KEY,{auth:{autoRefreshToken:false,persistSession:false}});
  const profileId=authData.user.id;
  const {data:profile,error:profileError}=await admin.from("profiles").select("id,telegram_id,is_banned").eq("id",profileId).maybeSingle();
  if(profileError)throw profileError;
  if(!profile||profile.is_banned)return reply({error:"forbidden"},403);
  const body=await req.json().catch(()=>({}));
  const action=String(body?.action||"list_rules");
  if(action==="list_rules"){
   const {data:rules,error}=await admin.from("flamexbot_personal_auto_reply_rules").select("*").eq("profile_id",profileId).order("priority",{ascending:true}).order("created_at",{ascending:false}).limit(50);
   if(error)throw error;
   return reply({ok:true,rules:rules||[]});
  }
  if(action==="save_rule"){
   const {data:connection,error:connectionError}=await admin.from("flamexbot_business_connections")
    .select("is_enabled,rights").eq("profile_id",profileId).maybeSingle();
   if(connectionError)throw connectionError;
   if(connection?.is_enabled!==true||connection?.rights?.can_reply!==true)return reply({error:"business_connection_required",message:"Подключи Telegram Business и разреши FLAMEXBOT отправлять ответы."},409);

   const input=body?.rule&&typeof body.rule==="object"?body.rule:{};
   const name=String(input.name||"").trim(),replyText=String(input.reply_text||"").trim();
   const triggerType=String(input.trigger_type||"keyword");
   if(name.length<2||name.length>80||replyText.length<1||replyText.length>2000||!["any","keyword","phrase","user","absence"].includes(triggerType))return reply({error:"invalid_rule"},400);
   const keywords=Array.isArray(input.keywords)?input.keywords.map((x:unknown)=>String(x).trim().slice(0,64)).filter((x:string)=>x.length>=2).slice(0,20):[];
   const targetTelegramIds=Array.isArray(input.target_telegram_ids)?[...new Set(input.target_telegram_ids.map((x:unknown)=>String(x).trim()).filter((x:string)=>/^\d{5,20}$/.test(x)))].slice(0,100):[];
   if(["keyword","phrase"].includes(triggerType)&&!keywords.length)return reply({error:"keywords_required"},400);
   if(triggerType==="user"&&!targetTelegramIds.length)return reply({error:"target_users_required"},400);
   if(triggerType==="absence"&&input.schedule_enabled!==true)return reply({error:"absence_schedule_required",message:"Для режима отсутствия задай расписание активности."},400);
   const excluded=Array.isArray(input.excluded_telegram_ids)?input.excluded_telegram_ids.map((x:unknown)=>String(x).trim()).filter((x:string)=>/^\d{5,20}$/.test(x)).slice(0,100):[];
   const cooldown=Number(input.cooldown_seconds??3600),maxReplies=Number(input.max_replies_per_chat??1),delay=Number(input.delay_seconds??0),priority=Number(input.priority??100);
   if(!Number.isInteger(cooldown)||cooldown<0||cooldown>86400||!Number.isInteger(maxReplies)||maxReplies<1||maxReplies>20||!Number.isInteger(delay)||delay<0||delay>30||!Number.isInteger(priority)||priority<0||priority>1000)return reply({error:"invalid_limits"},400);
   const scheduleEnabled=input.schedule_enabled===true;
   const start=String(input.active_start||""),end=String(input.active_end||"");
   if(scheduleEnabled&&(!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(end)))return reply({error:"invalid_schedule"},400);
   const record={profile_id:profileId,name,enabled:input.enabled!==false,trigger_type:triggerType,keywords,target_telegram_ids:targetTelegramIds,reply_text:replyText,
    schedule_enabled:scheduleEnabled,active_start:scheduleEnabled?start:null,active_end:scheduleEnabled?end:null,
    cooldown_seconds:cooldown,max_replies_per_chat:maxReplies,delay_seconds:delay,excluded_telegram_ids:excluded,priority,updated_at:new Date().toISOString()};
   const id=String(input.id||"");
   let result;
   if(id){
    if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:"invalid_rule_id"},400);
    const {data,error}=await admin.from("flamexbot_personal_auto_reply_rules").update(record).eq("id",id).eq("profile_id",profileId).select("*").maybeSingle();
    if(error)throw error;if(!data)return reply({error:"rule_not_found"},404);result=data;
   }else{
    const {data,error}=await admin.from("flamexbot_personal_auto_reply_rules").insert(record).select("*").single();
    if(error)throw error;result=data;
   }
   return reply({ok:true,rule:result});
  }
  if(action==="delete_rule"||action==="toggle_rule"){
   const id=String(body?.id||"");if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:"invalid_rule_id"},400);
   const query=admin.from("flamexbot_personal_auto_reply_rules");
   if(action==="delete_rule"){
    const {error}=await query.delete().eq("id",id).eq("profile_id",profileId);if(error)throw error;
   }else{
    const {error}=await query.update({enabled:body?.enabled===true,updated_at:new Date().toISOString()}).eq("id",id).eq("profile_id",profileId);if(error)throw error;
   }
   return reply({ok:true});
  }
  if(action==="history"){
   const {data,error}=await admin.from("flamexbot_personal_automation_events").select("id,rule_id,telegram_chat_id,telegram_user_id,message_id,trigger_type,status,reason,created_at").eq("profile_id",profileId).order("created_at",{ascending:false}).limit(100);
   if(error)throw error;return reply({ok:true,events:data||[]});
  }
  if(action==="quick_replies_list"){
   const {data,error}=await admin.from("flamexbot_personal_quick_replies")
    .select("id,name,category,content,created_at,updated_at").eq("profile_id",profileId)
    .order("category",{ascending:true}).order("name",{ascending:true}).limit(100);
   if(error)throw error;
   return reply({ok:true,quick_replies:data||[]});
  }
  if(action==="quick_reply_save"){
   const input=body?.quick_reply&&typeof body.quick_reply==="object"?body.quick_reply:{};
   const id=String(input.id||"");
   const name=String(input.name||"").trim(),category=String(input.category||"Общее").trim(),content=String(input.content||"").trim();
   if(name.length<2||name.length>80||category.length<2||category.length>40||content.length<1||content.length>2000)return reply({error:"invalid_quick_reply"},400);
   const record={profile_id:profileId,name,category,content,updated_at:new Date().toISOString()};
   if(id){
    if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:"invalid_quick_reply_id"},400);
    const {data,error}=await admin.from("flamexbot_personal_quick_replies").update(record).eq("id",id).eq("profile_id",profileId)
     .select("id,name,category,content,created_at,updated_at").maybeSingle();
    if(error)throw error;if(!data)return reply({error:"quick_reply_not_found"},404);
    return reply({ok:true,quick_reply:data});
   }
   const {data,error}=await admin.from("flamexbot_personal_quick_replies").insert(record)
    .select("id,name,category,content,created_at,updated_at").single();
   if(error?.code==="23505")return reply({error:"quick_reply_name_exists",message:"Шаблон с таким названием уже существует."},409);
   if(error)throw error;
   return reply({ok:true,quick_reply:data});
  }
  if(action==="quick_reply_delete"){
   const id=String(body?.id||"");
   if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:"invalid_quick_reply_id"},400);
   const {error}=await admin.from("flamexbot_personal_quick_replies").delete().eq("id",id).eq("profile_id",profileId);
   if(error)throw error;
   return reply({ok:true});
  }
  if(action==="business_status"){
   const {data,error}=await admin.from("flamexbot_business_connections").select("is_enabled,rights,connected_at,updated_at").eq("profile_id",profileId).maybeSingle();
   if(error)throw error;
   return reply({ok:true,connected:data?.is_enabled===true,can_reply:data?.rights?.can_reply===true,rights:data?.rights||{},updated_at:data?.updated_at||null});
  }
  if(action==="gift_image"){
   const fileId=String(body?.file_id||"");
   if(!fileId||fileId.length>512)return reply({error:"invalid_file_id"},400);
   const file=await telegram("getFile",{file_id:fileId});
   if(!file?.file_path||Number(file.file_size||0)>5*1024*1024)return reply({error:"gift_image_unavailable"},404);
   const downloaded=await fetch("https://api.telegram.org/file/bot"+BOT_TOKEN+"/"+file.file_path,{signal:AbortSignal.timeout(15000)});
   if(!downloaded.ok||!downloaded.body)return reply({error:"gift_image_unavailable"},502);
   const contentType=String(downloaded.headers.get("content-type")||"image/webp").split(";")[0];
   if(!contentType.startsWith("image/"))return reply({error:"gift_image_not_static"},415);
   return new Response(downloaded.body,{status:200,headers:{
    "Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
    "Content-Type":contentType,"Cache-Control":"private, max-age=300"
   }});
  }
  if(action==="gifts_available"){
   const result=await telegram("getAvailableGifts",{});
   return reply({ok:true,gifts:Array.isArray(result?.gifts)?result.gifts:[],refreshed_at:new Date().toISOString()});
  }
  if(action==="gifts_user"){
   if(!profile.telegram_id||!/^\d{5,20}$/.test(String(profile.telegram_id)))return reply({ok:false,available:false,reason:"telegram_not_linked",gifts:[]},409);
   try{
    const result=await telegram("getUserGifts",{user_id:Number(profile.telegram_id),limit:100});
    return reply({ok:true,available:true,gifts:Array.isArray(result?.gifts)?result.gifts:[],next_offset:result?.next_offset||null,refreshed_at:new Date().toISOString()});
   }catch(error){
    return reply({ok:false,available:false,reason:"telegram_unavailable",message:String((error as any)?.message||error).slice(0,240),gifts:[]},200);
   }
  }
  return reply({error:"unknown_action"},400);
 }catch(error){
  console.error("flamexbot-personal-assistant:",(error as any)?.message||error);
  return reply({error:"request_failed",message:"Не удалось выполнить операцию личного помощника."},500);
 }
});
