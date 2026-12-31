import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const SUPABASE_URL=Deno.env.get("SUPABASE_URL")??"";
const SUPABASE_ANON_KEY=Deno.env.get("SUPABASE_ANON_KEY")??"";
const SERVICE_ROLE_KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")??"";
const BOT_TOKEN=Deno.env.get("TELEGRAM_BOT_TOKEN")??"";
const AVATAR_BUCKET="flamexbot-avatars";
const MAX_AVATAR_BYTES=5*1024*1024;
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store, private"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
const hex=(bytes:Uint8Array)=>Array.from(bytes,v=>v.toString(16).padStart(2,"0")).join("");
function constantTimeEqual(a:string,b:string){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
async function hmac(keyBytes:Uint8Array,value:string){const key=await crypto.subtle.importKey("raw",keyBytes,{name:"HMAC",hash:"SHA-256"},false,["sign"]);return new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(value)));}
async function verifyInitData(initData:string){
 if(!initData||initData.length>16384||!BOT_TOKEN)throw new Error("Данные Telegram отсутствуют.");
 const params=new URLSearchParams(initData),receivedHash=params.get("hash")||"";
 if(!/^[a-f0-9]{64}$/i.test(receivedHash))throw new Error("Подпись Telegram отсутствует.");
 const pairs:string[]=[];params.forEach((value,key)=>{if(key!=="hash")pairs.push(key+"="+value);});pairs.sort();
 const secret=await hmac(new TextEncoder().encode("WebAppData"),BOT_TOKEN);
 const expected=hex(await hmac(secret,pairs.join("\n")));
 if(!constantTimeEqual(expected,receivedHash.toLowerCase()))throw new Error("Подпись Telegram недействительна.");
 const authDate=Number(params.get("auth_date")),now=Math.floor(Date.now()/1000);
 if(!Number.isFinite(authDate)||authDate>now+300||now-authDate>86400)throw new Error("Данные Telegram устарели. Закрой и заново открой Mini App.");
 const raw=params.get("user");if(!raw)throw new Error("Telegram не передал данные пользователя.");
 const user=JSON.parse(raw);
 if(!Number.isSafeInteger(user?.id)||Number(user.id)<=0||!String(user.first_name||"").trim())throw new Error("Профиль Telegram некорректен.");
 return user as {id:number;first_name:string;last_name?:string;username?:string;photo_url?:string};
}
async function telegramApi(method:string,body:Record<string,unknown>){
 const response=await fetch("https://api.telegram.org/bot"+BOT_TOKEN+"/"+method,{
  method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)
 });
 const data=await response.json().catch(()=>({}));
 if(!response.ok||data?.ok!==true)throw new Error("TELEGRAM_"+method.toUpperCase()+"_"+String(data?.error_code||response.status).replace(/[^A-Z0-9_.-]/gi,"_"));
 return data.result;
}
function detectImageMime(bytes:Uint8Array,header:string){
 const mime=header.split(";")[0].trim().toLowerCase();
 if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return "image/jpeg";
 if(bytes.length>=8&&bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47)return "image/png";
 if(bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP")return "image/webp";
 return ["image/jpeg","image/png","image/webp"].includes(mime)?mime:null;
}
function fileExtension(mime:string){return mime==="image/png"?"png":mime==="image/webp"?"webp":"jpg";}
async function refreshTelegramAvatar(admin:any,profile:any,telegramId:string,fallbackPhotoUrl:string|null){
 const oldPath=String(profile.telegram_photo_storage_path||""),oldUnique=String(profile.telegram_photo_file_unique_id||"");
 const customAvatar=Boolean(profile.avatar_url)&&profile.avatar_url!==profile.telegram_photo_url;
 try{
  const photoSet=await telegramApi("getUserProfilePhotos",{user_id:Number(telegramId),offset:0,limit:1});
  const first=Array.isArray(photoSet?.photos)?photoSet.photos[0]:null;
  if(!Array.isArray(first)||first.length===0){
   const telegramUrl=String(fallbackPhotoUrl||profile.telegram_photo_url||"").trim()||null;
   const nextUrl=customAvatar?profile.avatar_url:telegramUrl;
   const now=new Date().toISOString();
   const {error}=await admin.from("profiles").update({
    telegram_photo_url:telegramUrl,telegram_photo_file_unique_id:null,telegram_photo_storage_path:null,
    telegram_photo_refreshed_at:now,avatar_url:nextUrl
   }).eq("id",profile.id);
   if(error)throw error;
   if(oldPath){const {error:removeError}=await admin.storage.from(AVATAR_BUCKET).remove([oldPath]);if(removeError)console.warn("TELEGRAM_AVATAR_CLEANUP_FAILED",removeError.message);}
   return {photoUrl:nextUrl,refreshed:true,source:customAvatar?"custom":telegramUrl?"telegram_webapp":"none"};
  }
  const selected=[...first].sort((a:any,b:any)=>
   (Number(b.width||0)*Number(b.height||0)||Number(b.file_size||0))-(Number(a.width||0)*Number(a.height||0)||Number(a.file_size||0))
  )[0];
  const uniqueId=String(selected?.file_unique_id||""),fileId=String(selected?.file_id||"");
  if(!uniqueId||!fileId)throw new Error("TELEGRAM_PROFILE_PHOTO_METADATA_MISSING");
  let photoUrl=String(profile.telegram_photo_url||fallbackPhotoUrl||""),storagePath=oldPath;
  if(uniqueId===oldUnique&&oldPath){
   const {data}=admin.storage.from(AVATAR_BUCKET).getPublicUrl(oldPath);
   photoUrl=data?.publicUrl||photoUrl;
  }else{
   const fileInfo=await telegramApi("getFile",{file_id:fileId});
   const filePath=String(fileInfo?.file_path||""),reported=Number(fileInfo?.file_size||0);
   if(!filePath||!Number.isSafeInteger(reported)||reported>MAX_AVATAR_BYTES)throw new Error("TELEGRAM_PROFILE_PHOTO_SIZE_INVALID");
   const download=await fetch("https://api.telegram.org/file/bot"+BOT_TOKEN+"/"+filePath,{signal:AbortSignal.timeout(20000)});
   if(!download.ok)throw new Error("TELEGRAM_PROFILE_PHOTO_DOWNLOAD_"+download.status);
   const bytes=new Uint8Array(await download.arrayBuffer());
   if(!bytes.length||bytes.length>MAX_AVATAR_BYTES)throw new Error("TELEGRAM_PROFILE_PHOTO_SIZE_INVALID");
   const mime=detectImageMime(bytes,download.headers.get("content-type")||"");
   if(!mime)throw new Error("TELEGRAM_PROFILE_PHOTO_MIME_UNSUPPORTED");
   const key=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(uniqueId))));
   storagePath="profiles/"+profile.id+"/"+key+"."+fileExtension(mime);
   const {error:uploadError}=await admin.storage.from(AVATAR_BUCKET).upload(storagePath,new Blob([bytes],{type:mime}),{contentType:mime,cacheControl:"31536000",upsert:true});
   if(uploadError)throw new Error("AVATAR_STORAGE_UPLOAD_FAILED_"+uploadError.message.slice(0,80));
   const {data}=admin.storage.from(AVATAR_BUCKET).getPublicUrl(storagePath);
   photoUrl=data?.publicUrl||"";
   if(!photoUrl)throw new Error("AVATAR_STORAGE_PUBLIC_URL_MISSING");
   if(oldPath&&oldPath!==storagePath){
    const {error:removeError}=await admin.storage.from(AVATAR_BUCKET).remove([oldPath]);
    if(removeError)console.warn("TELEGRAM_AVATAR_CLEANUP_FAILED",removeError.message);
   }
  }
  const now=new Date().toISOString(),nextAvatar=customAvatar?profile.avatar_url:photoUrl;
  const {error:updateError}=await admin.from("profiles").update({
   telegram_photo_url:photoUrl,avatar_url:nextAvatar,telegram_photo_file_unique_id:uniqueId,
   telegram_photo_storage_path:storagePath,telegram_photo_refreshed_at:now
  }).eq("id",profile.id);
  if(updateError)throw updateError;
  return {photoUrl:nextAvatar,refreshed:true};
 }catch(error){
  // Keep the last known working avatar when Telegram or Storage is temporarily unavailable.
  console.warn("TELEGRAM_AVATAR_REFRESH_FAILED",String((error as any)?.message||"unknown").slice(0,120));
  return {photoUrl:String(profile.avatar_url||profile.telegram_photo_url||fallbackPhotoUrl||"")||null,refreshed:false};
 }
}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 const authorization=req.headers.get("Authorization")||"",accessToken=authorization.startsWith("Bearer ")?authorization.slice(7):"";
 if(!accessToken)return json({error:"Требуется активная сессия FLAMEXBOT."},401);
 try{
  if(!SUPABASE_URL||!SUPABASE_ANON_KEY||!SERVICE_ROLE_KEY||!BOT_TOKEN)return json({error:"Сервис профиля Telegram временно недоступен."},503);
  const caller=createClient(SUPABASE_URL,SUPABASE_ANON_KEY,{global:{headers:{Authorization:authorization}},auth:{autoRefreshToken:false,persistSession:false}});
  const {data:auth,error:authError}=await caller.auth.getUser(accessToken);
  if(authError||!auth.user)return json({error:"Сессия FLAMEXBOT истекла."},401);
  const body=await req.json().catch(()=>({}));
  const tgUser=await verifyInitData(String(body?.initData||"")),telegramId=String(tgUser.id);
  const admin=createClient(SUPABASE_URL,SERVICE_ROLE_KEY,{auth:{autoRefreshToken:false,persistSession:false}});
  const {data:profile,error:profileError}=await admin.from("profiles")
   .select("id,telegram_id,username,avatar_url,telegram_photo_url,telegram_photo_file_unique_id,telegram_photo_storage_path,telegram_photo_refreshed_at")
   .eq("id",auth.user.id).maybeSingle();
  if(profileError)throw profileError;
  if(!profile||String(profile.telegram_id||"")!==telegramId)return json({error:"Telegram-профиль не совпадает с текущим аккаунтом FLAMEXBOT."},403);

  const telegramUsername=String(tgUser.username||"").trim()||null;
  let profileUsername=telegramUsername||profile.username||"tg_"+telegramId;
  if(telegramUsername){
   const {data:collision,error:collisionError}=await admin.from("profiles").select("id").eq("username",telegramUsername).neq("id",profile.id).maybeSingle();
   if(collisionError)throw collisionError;
   if(collision)profileUsername=profile.username||"tg_"+telegramId;
  }
  const displayName=[tgUser.first_name,tgUser.last_name].filter(Boolean).join(" ").replace(/\s+/g," ").trim().slice(0,80)||"Пользователь Telegram";
  const avatar=await refreshTelegramAvatar(admin,profile,telegramId,String(tgUser.photo_url||"").trim()||null);
  const updatedAt=new Date().toISOString();
  const {error:saveError}=await admin.from("profiles").update({
   telegram_username:telegramUsername,username:profileUsername,display_name:displayName,updated_at:updatedAt
  }).eq("id",profile.id);
  if(saveError)throw saveError;
  const avatarUrl=avatar.photoUrl||null;
  const {error:metadataError}=await admin.auth.admin.updateUserById(profile.id,{user_metadata:{
   ...auth.user.user_metadata,telegram_id:telegramId,telegram_username:telegramUsername,username:profileUsername,
   full_name:displayName,name:displayName,avatar_url:avatarUrl||"",photo_url:avatarUrl||""
  }});
  if(metadataError)console.warn("Telegram profile metadata refresh failed:",metadataError.message);
  return json({ok:true,telegram_username:telegramUsername,username:profileUsername,display_name:displayName,
   avatar_url:avatarUrl,avatar_refreshed:avatar.refreshed,updated_at:updatedAt});
 }catch(error){
  console.error("flamexbot-profile-sync:",String((error as any)?.message??"Profile sync failed").slice(0,220));
  return json({error:String((error as any)?.message??"Не удалось обновить профиль Telegram.").slice(0,220)},400);
 }
});
