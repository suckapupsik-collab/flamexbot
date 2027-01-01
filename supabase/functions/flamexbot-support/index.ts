import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const headers = { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods":"POST, OPTIONS", "Content-Type":"application/json", "Cache-Control":"no-store" };
const reply = (body: unknown, status=200) => new Response(JSON.stringify(body), { status, headers });
const escapeHtml = (value: unknown) => String(value ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
async function telegram(method: string, payload: Record<string, unknown>) {
  const response = await fetch("https://api.telegram.org/bot"+BOT_TOKEN+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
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
    const userId=authData.user.id;
    const admin=createClient(SUPABASE_URL,SERVICE_ROLE_KEY,{auth:{autoRefreshToken:false,persistSession:false}});
    const {data:ownerData,error:ownerError}=await admin.rpc("flamexbot_owner_identity_for_service_role");
    if(ownerError)throw ownerError;
    const owner=Array.isArray(ownerData)?ownerData[0]:ownerData;
    const isOwner=String(owner?.profile_id||"")===userId;
    const {data:staff,error:staffError}=await admin.from("flamexbot_support_staff").select("role,is_active").eq("profile_id",userId).maybeSingle();
    if(staffError)throw staffError;
    const isStaff=staff?.is_active===true;
    const canManageSupport=isOwner||(isStaff&&["support_admin","owner"].includes(String(staff?.role||"")));
    const body=await req.json().catch(()=>({}));
    const action=String(body?.action||"list");
    const isAgent= !canManageSupport && isStaff;

    // Customer self-service is deliberately separated from staff actions.
    // Every ticket lookup is scoped to the authenticated Supabase profile.
    if(action.startsWith("my_")){
      const {data:customer,error:customerError}=await admin.from("profiles")
        .select("id,telegram_id,is_banned").eq("id",userId).maybeSingle();
      if(customerError)throw customerError;
      if(!customer||customer.is_banned||!/^\\d{5,20}$/.test(String(customer.telegram_id||"")))return reply({error:"telegram_account_required"},403);
      const ownedTicket=async(ticketId:string)=>{
        if(!/^[0-9a-f-]{36}$/i.test(ticketId))return {ticket:null,error:"invalid_ticket_id"};
        const {data:ticket,error}=await admin.from("flamexbot_support_tickets").select("*")
          .eq("id",ticketId).eq("profile_id",userId).maybeSingle();
        if(error)throw error;
        return {ticket,error:ticket?null:"not_found"};
      };
      if(action==="my_list"){
        const status=String(body?.status||"");
        let query=admin.from("flamexbot_support_tickets")
          .select("id,ticket_number,category,subject,status,priority,created_at,updated_at,closed_at", {count:"exact"})
          .eq("profile_id",userId).order("updated_at",{ascending:false});
        if(["open","in_progress","waiting_user","resolved","closed"].includes(status))query=query.eq("status",status);
        const search=String(body?.search||"").trim().slice(0,80).replace(/[%_,.()]/g," ");
        if(search){
          if(/^#?\\d{1,12}$/.test(search))query=query.eq("ticket_number",Number(search.replace(/^#/,"")));
          else query=query.ilike("subject","%"+search+"%");
        }
        const limit=Math.max(1,Math.min(50,Number.isInteger(Number(body?.limit))?Number(body.limit):25));
        const offset=Math.max(0,Math.min(100000,Number.isInteger(Number(body?.offset))?Number(body.offset):0));
        const {data,error,count}=await query.range(offset,offset+limit-1);
        if(error)throw error;
        return reply({ok:true,tickets:data||[],total:count||0,offset,limit,has_more:offset+(data||[]).length<(count||0)});
      }
      if(action==="my_detail"){
        const access=await ownedTicket(String(body?.ticket_id||""));
        if(!access.ticket)return reply({error:access.error},access.error==="invalid_ticket_id"?400:404);
        const {data:messages,error}=await admin.from("flamexbot_support_messages")
          .select("id,author_telegram_id,author_role,message_text,attachments,created_at")
          .eq("ticket_id",access.ticket.id).eq("is_internal",false).order("created_at",{ascending:true}).limit(300);
        if(error)throw error;
        return reply({ok:true,ticket:access.ticket,messages:messages||[]});
      }
      if(action==="my_download_attachment"){
        const access=await ownedTicket(String(body?.ticket_id||""));
        if(!access.ticket)return reply({error:access.error},access.error==="invalid_ticket_id"?400:404);
        const messageId=String(body?.message_id||"");
        const index=Number(body?.index||0);
        if(!/^[0-9a-f-]{36}$/i.test(messageId)||!Number.isInteger(index)||index<0||index>4)return reply({error:"invalid_attachment_index"},400);
        const {data:message,error:messageError}=await admin.from("flamexbot_support_messages")
          .select("attachments,ticket_id,is_internal").eq("id",messageId).eq("ticket_id",access.ticket.id).eq("is_internal",false).maybeSingle();
        if(messageError)throw messageError;
        const attachment=Array.isArray(message?.attachments)?message.attachments[index]:null;
        if(!attachment?.file_id)return reply({error:"attachment_not_found"},404);
        const file=await telegram("getFile",{file_id:attachment.file_id});
        if(!file?.file_path||Number(file.file_size||0)>10*1024*1024)return reply({error:"attachment_too_large"},413);
        const downloaded=await fetch("https://api.telegram.org/file/bot"+BOT_TOKEN+"/"+file.file_path,{signal:AbortSignal.timeout(20000)});
        if(!downloaded.ok||!downloaded.body)return reply({error:"attachment_download_failed"},502);
        const mime=String(attachment.mime_type||downloaded.headers.get("content-type")||"application/octet-stream").split(";")[0];
        const filename=String(attachment.file_name||"support-attachment").replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,100);
        return new Response(downloaded.body,{status:200,headers:{
          "Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
          "Content-Type":mime,"Content-Disposition":'inline; filename="'+filename+'"',"Cache-Control":"private, no-store",
        }});
      }
      if(action==="my_reply"){
        const access=await ownedTicket(String(body?.ticket_id||""));
        if(!access.ticket)return reply({error:access.error},access.error==="invalid_ticket_id"?400:404);
        if(access.ticket.status==="closed")return reply({error:"ticket_closed",message:"Обращение закрыто. Сначала открой его повторно."},409);
        const content=String(body?.content||"").trim();
        if(!content||content.length>10000)return reply({error:"invalid_message"},400);
        const {error:insertError}=await admin.from("flamexbot_support_messages").insert({
          ticket_id:access.ticket.id,author_profile_id:userId,author_telegram_id:String(customer.telegram_id),
          author_role:"user",message_text:content,attachments:[],is_internal:false,
        });
        if(insertError)throw insertError;
        const now=new Date().toISOString();
        const {error:updateError}=await admin.from("flamexbot_support_tickets")
          .update({status:"open",updated_at:now,closed_at:null}).eq("id",access.ticket.id).eq("profile_id",userId);
        if(updateError)throw updateError;
        await admin.from("flamexbot_support_audit").insert({
          ticket_id:access.ticket.id,actor_profile_id:null,action:"user_reply",
          details:{profile_id:userId,telegram_user_id:String(customer.telegram_id)},
        });
        const {data:staffRows}=await admin.from("flamexbot_support_staff")
          .select("profiles(telegram_id)").eq("is_active",true);
        const recipients=new Set((staffRows||[]).map((row:any)=>String(row?.profiles?.telegram_id||"")).filter((id:string)=>/^\\d{5,20}$/.test(id)));
        const {data:ownerData}=await admin.rpc("flamexbot_owner_identity_for_service_role");
        const owner=Array.isArray(ownerData)?ownerData[0]:ownerData;
        if(owner?.profile_id){
          const {data:ownerProfile}=await admin.from("profiles").select("telegram_id").eq("id",owner.profile_id).maybeSingle();
          const ownerTelegramId=String(ownerProfile?.telegram_id||"");
          if(/^\\d{5,20}$/.test(ownerTelegramId))recipients.add(ownerTelegramId);
        }
        await Promise.allSettled([...recipients].map(id=>telegram("sendMessage",{
          chat_id:Number(id),text:"Новое сообщение от пользователя в обращении #"+access.ticket.ticket_number+": "+content.slice(0,700),
        })));
        return reply({ok:true,status:"open"});
      }
      if(action==="my_reopen"){
        const access=await ownedTicket(String(body?.ticket_id||""));
        if(!access.ticket)return reply({error:access.error},access.error==="invalid_ticket_id"?400:404);
        if(!["closed","resolved"].includes(String(access.ticket.status)))return reply({error:"ticket_not_reopenable",message:"Это обращение уже открыто."},409);
        const now=new Date().toISOString();
        const {error}=await admin.from("flamexbot_support_tickets").update({status:"open",closed_at:null,updated_at:now})
          .eq("id",access.ticket.id).eq("profile_id",userId);
        if(error)throw error;
        await admin.from("flamexbot_support_audit").insert({
          ticket_id:access.ticket.id,actor_profile_id:null,action:"user_reopened",
          details:{profile_id:userId,telegram_user_id:String(customer.telegram_id)},
        });
        const {data:staffRows}=await admin.from("flamexbot_support_staff").select("profiles(telegram_id)").eq("is_active",true);
        await Promise.allSettled((staffRows||[]).map((row:any)=>{
          const id=String(row?.profiles?.telegram_id||"");
          return /^\\d{5,20}$/.test(id)?telegram("sendMessage",{chat_id:Number(id),text:"Пользователь повторно открыл обращение #"+access.ticket.ticket_number+"."}):Promise.resolve();
        }));
        return reply({ok:true,status:"open"});
      }
      if(action==="my_rate"){
        const access=await ownedTicket(String(body?.ticket_id||""));
        if(!access.ticket)return reply({error:access.error},access.error==="invalid_ticket_id"?400:404);
        if(!["resolved","closed"].includes(String(access.ticket.status)))return reply({error:"ticket_not_resolved",message:"Оценить можно только решённое обращение."},409);
        if(access.ticket.rating!=null)return reply({error:"ticket_already_rated",message:"Это обращение уже оценено."},409);
        const rating=Number(body?.rating),comment=String(body?.comment||"").trim().slice(0,500);
        if(!Number.isInteger(rating)||rating<1||rating>5)return reply({error:"invalid_rating"},400);
        const {error}=await admin.from("flamexbot_support_tickets").update({
          rating,rating_comment:comment||null,updated_at:new Date().toISOString(),
        }).eq("id",access.ticket.id).eq("profile_id",userId);
        if(error)throw error;
        await admin.from("flamexbot_support_audit").insert({
          ticket_id:access.ticket.id,actor_profile_id:null,action:"user_rated",
          details:{profile_id:userId,rating},
        });
        return reply({ok:true,rating});
      }
      return reply({error:"unknown_customer_action"},400);
    }
    if(!isOwner&&!isStaff)return reply({error:"forbidden"},403);
    if(action==="template_list"){
      const {data,error}=await admin.from("flamexbot_support_reply_templates")
        .select("id,title,content,updated_at").eq("is_active",true).order("updated_at",{ascending:false}).limit(100);
      if(error)throw error;
      return reply({ok:true,templates:data||[]});
    }
    if(action==="template_save"){
      if(!canManageSupport)return reply({error:"support_admin_required"},403);
      const id=String(body?.id||"");
      const title=String(body?.title||"").trim();
      const content=String(body?.content||"").trim();
      if(title.length<2||title.length>80||content.length<1||content.length>10000)return reply({error:"invalid_template"},400);
      const record={title,content,is_active:true,created_by:userId,updated_at:new Date().toISOString()};
      if(id){
        if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:"invalid_template_id"},400);
        const {data,error}=await admin.from("flamexbot_support_reply_templates").update(record).eq("id",id).select("id,title,content,updated_at").maybeSingle();
        if(error)throw error;
        if(!data)return reply({error:"template_not_found"},404);
        return reply({ok:true,template:data});
      }
      const {data,error}=await admin.from("flamexbot_support_reply_templates").insert(record).select("id,title,content,updated_at").single();
      if(error)throw error;
      return reply({ok:true,template:data});
    }
    if(action==="template_delete"){
      if(!canManageSupport)return reply({error:"support_admin_required"},403);
      const id=String(body?.id||"");
      if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:"invalid_template_id"},400);
      const {error}=await admin.from("flamexbot_support_reply_templates").delete().eq("id",id);
      if(error)throw error;
      return reply({ok:true});
    }
    if(action==="category_list"){
      let query=admin.from("flamexbot_support_categories").select("slug,title,description,is_active,sort_order,updated_at").order("sort_order",{ascending:true}).order("title",{ascending:true});
      if(!canManageSupport)query=query.eq("is_active",true);
      const {data,error}=await query.limit(100);
      if(error)throw error;
      return reply({ok:true,categories:data||[]});
    }
    if(action==="category_save"){
      if(!canManageSupport)return reply({error:"support_admin_required"},403);
      const slug=String(body?.slug||"").trim().toLowerCase();
      const title=String(body?.title||"").trim();
      const description=String(body?.description||"").trim().slice(0,160);
      const sortOrder=Number(body?.sort_order??100);
      if(!/^[a-z0-9_]{2,32}$/.test(slug)||title.length<2||title.length>60||!Number.isInteger(sortOrder)||sortOrder<0||sortOrder>10000)return reply({error:"invalid_category"},400);
      const {data,error}=await admin.from("flamexbot_support_categories").upsert({
        slug,title,description,is_active:body?.is_active!==false,sort_order:sortOrder,updated_at:new Date().toISOString(),
      },{onConflict:"slug"}).select("slug,title,description,is_active,sort_order,updated_at").single();
      if(error)throw error;
      return reply({ok:true,category:data});
    }
    if(action==="category_disable"){
      if(!canManageSupport)return reply({error:"support_admin_required"},403);
      const slug=String(body?.slug||"").trim().toLowerCase();
      if(!/^[a-z0-9_]{2,32}$/.test(slug))return reply({error:"invalid_category_slug"},400);
      if(slug==="other")return reply({error:"default_category_required",message:"Категорию «Другое» нельзя отключить."},409);
      const {error}=await admin.from("flamexbot_support_categories").update({is_active:false,updated_at:new Date().toISOString()}).eq("slug",slug);
      if(error)throw error;
      return reply({ok:true});
    }
    const ticketQuery=()=>admin.from("flamexbot_support_tickets");
    const ensureTicketAccess=async(ticketId:string)=>{
      const {data:ticket,error}=await ticketQuery().select("*").eq("id",ticketId).maybeSingle();
      if(error)throw error;
      if(!ticket)return {ticket:null,error:"not_found"};
      if(isAgent&&ticket.assigned_to!==userId)return {ticket:null,error:"forbidden"};
      return {ticket,error:null};
    };
    if(action==="list"){
      let query=ticketQuery().select("id,ticket_number,profile_id,telegram_user_id,telegram_username,display_name,category,subject,status,priority,assigned_to,created_at,updated_at,closed_at").order("updated_at",{ascending:false}).limit(100);
      if(isAgent)query=query.eq("assigned_to",userId);
      if(body?.status&&["open","in_progress","waiting_user","resolved","closed"].includes(String(body.status)))query=query.eq("status",String(body.status));
      const search=String(body?.search||"").trim().slice(0,100);
      if(search){
        const safeSearch=search.replace(/[%_,.()]/g," ").replace(/\s+/g," ").trim().slice(0,80);
        if(/^\d{1,12}$/.test(safeSearch))query=query.or("ticket_number.eq."+Number(safeSearch)+",telegram_user_id.eq."+safeSearch);
        else query=query.or("subject.ilike.%"+safeSearch+"%,display_name.ilike.%"+safeSearch+"%,telegram_username.ilike.%"+safeSearch.replace(/^@/,"")+"%");
      }
      const {data,error}=await query;
      if(error)throw error;
      return reply({ok:true,tickets:data||[],is_owner:isOwner});
    }
    if(action==="detail"){
      const ticketId=String(body?.ticket_id||"");
      const access=await ensureTicketAccess(ticketId);
      if(!access.ticket)return reply({error:access.error},access.error==="forbidden"?403:404);
      const [{data:messages,error:messageError},{data:audit,error:auditError}]=await Promise.all([
        admin.from("flamexbot_support_messages").select("id,ticket_id,author_profile_id,author_telegram_id,author_role,message_text,attachments,telegram_message_id,is_internal,created_at").eq("ticket_id",ticketId).order("created_at",{ascending:true}),
        admin.from("flamexbot_support_audit").select("id,actor_profile_id,action,details,created_at").eq("ticket_id",ticketId).order("created_at",{ascending:true})
      ]);
      if(messageError)throw messageError;if(auditError)throw auditError;
      return reply({ok:true,ticket:access.ticket,messages:messages||[],audit:audit||[]});
    }
    if(action==="reply"||action==="internal_note"){
      const ticketId=String(body?.ticket_id||"");
      const access=await ensureTicketAccess(ticketId);
      if(!access.ticket)return reply({error:access.error},access.error==="forbidden"?403:404);
      const content=String(body?.content||"").trim();
      if(!content||content.length>10000)return reply({error:"invalid_message"},400);
      const internal=action==="internal_note";
      let telegramMessageId:number|null=null;
      if(!internal){
        const sent=await telegram("sendMessage",{chat_id:Number(access.ticket.telegram_user_id),text:"Ответ поддержки по обращению #"+access.ticket.ticket_number+":\n\n"+content});
        telegramMessageId=Number(sent?.message_id)||null;
      }
      const role=isOwner?"owner":"agent";
      const {error:insertError}=await admin.from("flamexbot_support_messages").insert({
        ticket_id:ticketId,author_profile_id:userId,author_role:internal?"internal":role,message_text:content,
        attachments:[],telegram_message_id:telegramMessageId,is_internal:internal,
      });
      if(insertError)throw insertError;
      const status=internal?access.ticket.status:"waiting_user";
      await admin.from("flamexbot_support_tickets").update({status,updated_at:new Date().toISOString()}).eq("id",ticketId);
      await admin.from("flamexbot_support_audit").insert({ticket_id:ticketId,actor_profile_id:isStaff?userId:null,action:internal?"internal_note":"reply_sent",details:{profile_id:userId}});
      return reply({ok:true,telegram_delivered:!internal});
    }
    if(action==="set_priority"){
      if(!canManageSupport)return reply({error:"support_admin_required"},403);
      const ticketId=String(body?.ticket_id||""),priority=String(body?.priority||"");
      if(!["normal","high","critical"].includes(priority))return reply({error:"invalid_priority"},400);
      const access=await ensureTicketAccess(ticketId);
      if(!access.ticket)return reply({error:access.error},access.error==="forbidden"?403:404);
      const {error}=await ticketQuery().update({priority,updated_at:new Date().toISOString()}).eq("id",ticketId);
      if(error)throw error;
      await admin.from("flamexbot_support_audit").insert({ticket_id:ticketId,actor_profile_id:isStaff?userId:null,action:"priority_changed",details:{priority}});
      return reply({ok:true,priority});
    }
    if(action==="status"){
      const ticketId=String(body?.ticket_id||""),status=String(body?.status||"");
      if(!["open","in_progress","waiting_user","resolved","closed"].includes(status))return reply({error:"invalid_status"},400);
      const access=await ensureTicketAccess(ticketId);
      if(!access.ticket)return reply({error:access.error},access.error==="forbidden"?403:404);
      const now=new Date().toISOString();
      const {error}=await ticketQuery().update({status,updated_at:now,closed_at:status==="closed"?now:null}).eq("id",ticketId);
      if(error)throw error;
      await admin.from("flamexbot_support_audit").insert({ticket_id:ticketId,actor_profile_id:isStaff?userId:null,action:"status_changed",details:{status,profile_id:userId}});
      if(access.ticket.status!==status){
        const labels:Record<string,string>={open:"Открыто",in_progress:"В работе",waiting_user:"Ожидает вашего ответа",resolved:"Решено",closed:"Закрыто"};
        await telegram("sendMessage",{chat_id:Number(access.ticket.telegram_user_id),text:"Статус обращения #"+access.ticket.ticket_number+" изменён: "+labels[status]+"."}).catch((notifyError:any)=>console.warn("SUPPORT_STATUS_NOTIFY_FAILED",notifyError?.message||notifyError));
      }
      return reply({ok:true,status});
    }
    if(action==="assign"){
      if(!canManageSupport)return reply({error:"support_admin_required"},403);
      const ticketId=String(body?.ticket_id||""),assignee=body?.assignee_profile_id?String(body.assignee_profile_id):null;
      if(assignee){
        const {data:target,error}=await admin.from("flamexbot_support_staff").select("profile_id,is_active").eq("profile_id",assignee).maybeSingle();
        if(error)throw error;
        if(!target?.is_active)return reply({error:"assignee_not_active"},404);
      }
      const {error}=await ticketQuery().update({assigned_to:assignee,updated_at:new Date().toISOString()}).eq("id",ticketId);
      if(error)throw error;
      await admin.from("flamexbot_support_audit").insert({ticket_id:ticketId,actor_profile_id:isStaff?userId:null,action:"assigned",details:{assignee_profile_id:assignee,profile_id:userId}});
      return reply({ok:true});
    }
    if(action==="staff_list"){
      if(!canManageSupport)return reply({error:"support_admin_required"},403);
      const {data,error}=await admin.from("flamexbot_support_staff").select("profile_id,role,is_active,created_at,profiles(display_name,username,telegram_id)").order("created_at",{ascending:true});
      if(error)throw error;
      return reply({ok:true,staff:data||[]});
    }
    if(action==="staff_add"||action==="staff_remove"){
      if(!isOwner)return reply({error:"owner_required"},403);
      const profileId=String(body?.profile_id||"");
      if(!/^[0-9a-f-]{36}$/i.test(profileId))return reply({error:"invalid_profile_id"},400);
      if(action==="staff_add"){
        if(profileId===userId)return reply({error:"owner_already_has_access"},400);
        const {data:profile,error}=await admin.from("profiles").select("id,telegram_id").eq("id",profileId).maybeSingle();
        if(error)throw error;
        if(!profile?.telegram_id)return reply({error:"telegram_account_required"},409);
        const role=String(body?.role||"agent");
        if(!["agent","support_admin"].includes(role))return reply({error:"invalid_staff_role"},400);
        const {error:upsertError}=await admin.from("flamexbot_support_staff").upsert({profile_id:profileId,role,is_active:true},{onConflict:"profile_id"});
        if(upsertError)throw upsertError;
      }else{
        const {error:deleteError}=await admin.from("flamexbot_support_staff").delete().eq("profile_id",profileId);
        if(deleteError)throw deleteError;
        await ticketQuery().update({assigned_to:null}).eq("assigned_to",profileId);
      }
      return reply({ok:true});
    }
    if(action==="download_attachment"){
      const ticketId=String(body?.ticket_id||""),messageId=String(body?.message_id||"");
      const index=Number(body?.index||0);
      if(!Number.isInteger(index)||index<0||index>4)return reply({error:"invalid_attachment_index"},400);
      const access=await ensureTicketAccess(ticketId);
      if(!access.ticket)return reply({error:access.error},access.error==="forbidden"?403:404);
      const {data:message,error:messageError}=await admin.from("flamexbot_support_messages")
        .select("attachments,ticket_id").eq("id",messageId).eq("ticket_id",ticketId).maybeSingle();
      if(messageError)throw messageError;
      const attachment=Array.isArray(message?.attachments)?message.attachments[index]:null;
      if(!attachment?.file_id)return reply({error:"attachment_not_found"},404);
      const file=await telegram("getFile",{file_id:attachment.file_id});
      if(!file?.file_path||Number(file.file_size||0)>10*1024*1024)return reply({error:"attachment_too_large"},413);
      const downloaded=await fetch("https://api.telegram.org/file/bot"+BOT_TOKEN+"/"+file.file_path,{signal:AbortSignal.timeout(20000)});
      if(!downloaded.ok||!downloaded.body)return reply({error:"attachment_download_failed"},502);
      const mime=String(attachment.mime_type||downloaded.headers.get("content-type")||"application/octet-stream").split(";")[0];
      const filename=String(attachment.file_name||"support-attachment").replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,100);
      return new Response(downloaded.body,{status:200,headers:{
        "Access-Control-Allow-Origin":"*",
        "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
        "Content-Type":mime,
        "Content-Disposition":'inline; filename="'+filename+'"',
        "Cache-Control":"private, no-store",
      }});
    }
    return reply({error:"unknown_action"},400);
  }catch(error){
    console.error("flamexbot-support:",(error as any)?.message||error);
    return reply({error:"request_failed",message:"Не удалось выполнить операцию поддержки."},500);
  }
});
