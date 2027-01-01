import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
async function telegram(method: string, payload: Record<string, unknown>) {
  const response = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/" + method, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result?.ok !== true) throw new Error(String(result?.description || method + " failed"));
  return result.result;
}
function isGroupAdmin(member: any) {
  return ["creator", "administrator"].includes(String(member?.status || ""));
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const authorization = req.headers.get("Authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY || !BOT_TOKEN) return reply({ error: "unauthorized" }, 401);
  try {
    const caller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: authData, error: authError } = await caller.auth.getUser(token);
    if (authError || !authData.user) return reply({ error: "unauthorized" }, 401);
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const profileId = authData.user.id;
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,telegram_id,is_banned").eq("id", profileId).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.is_banned || !/^\d{5,20}$/.test(String(profile.telegram_id || ""))) {
      return reply({ error: "telegram_account_required", message: "Сначала привяжи Telegram к аккаунту FLAMEXBOT." }, 403);
    }
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "list");

    if (action === "remove_group") {
      const groupId = String(body?.group_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(groupId)) return reply({ error: "invalid_group_id" }, 400);
      const { data: group, error: groupError } = await admin.from("flamexbot_managed_groups")
        .select("id,title").eq("id", groupId).eq("owner_profile_id", profileId).maybeSingle();
      if (groupError) throw groupError;
      if (!group) return reply({ error: "group_not_found" }, 404);
      const { error: deleteError } = await admin.from("flamexbot_managed_groups")
        .delete().eq("id", groupId).eq("owner_profile_id", profileId);
      if (deleteError) throw deleteError;
      return reply({ ok: true, removed_group_id: groupId, title: group.title, telegram_bot_left: false });
    }

    if (action === "list") {
      const { data: groups, error: groupsError } = await admin.from("flamexbot_managed_groups")
        .select("id,telegram_chat_id,chat_type,title,username,bot_status,bot_permissions,member_count,moderation_enabled,updated_at")
        .eq("owner_profile_id", profileId).order("updated_at", { ascending: false }).limit(50);
      if (groupsError) throw groupsError;
      const bot = await telegram("getMe", {});
      const items = await Promise.all((groups || []).map(async (group: any) => {
        let userAdmin = false, botAdmin = false, memberCount = group.member_count;
        try {
          const [userMember, botMember, count] = await Promise.all([
            telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(profile.telegram_id) }),
            telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(bot.id) }),
            telegram("getChatMemberCount", { chat_id: Number(group.telegram_chat_id) }).catch(() => null),
          ]);
          userAdmin = isGroupAdmin(userMember);
          botAdmin = isGroupAdmin(botMember);
          if (Number.isSafeInteger(count)) memberCount = count;
        } catch { userAdmin = false; botAdmin = false; }
        const [{ data: settings }, { data: events }, { count: warnings }, { count: restrictions }] = await Promise.all([
          admin.from("flamexbot_group_settings").select("*").eq("group_id", group.id).maybeSingle(),
          admin.from("flamexbot_group_events").select("id,event_type,actor_telegram_id,target_telegram_id,details,created_at").eq("group_id", group.id).order("created_at", { ascending: false }).limit(8),
          admin.from("flamexbot_group_warnings").select("id", { count: "exact", head: true }).eq("group_id", group.id).gt("expires_at", new Date().toISOString()),
          admin.from("flamexbot_group_restrictions").select("id", { count: "exact", head: true }).eq("group_id", group.id).is("revoked_at", null).or("ends_at.is.null,ends_at.gt." + new Date().toISOString()),
        ]);
        return { ...group, member_count: memberCount, user_is_admin: userAdmin, bot_is_admin: botAdmin,
          manageable: userAdmin && botAdmin, settings: settings || null, events: events || [],
          warnings_count: warnings || 0, active_restrictions: restrictions || 0 };
      }));
      return reply({ ok: true, groups: items });
    }

    if (action === "list_members" || action === "list_moderation" || action === "list_moderation_events" || action === "moderation_action" || action === "revoke_restriction" || action === "issue_warning" || action === "revoke_warning" || action === "group_stats" || action === "group_export" || action === "list_exceptions" || action === "add_exception" || action === "remove_exception") {
      const groupId = String(body?.group_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(groupId)) return reply({ error: "invalid_group_id" }, 400);
      const { data: group, error: groupError } = await admin.from("flamexbot_managed_groups")
        .select("id,telegram_chat_id,owner_profile_id").eq("id", groupId).eq("owner_profile_id", profileId).maybeSingle();
      if (groupError) throw groupError;
      if (!group) return reply({ error: "group_not_found" }, 404);
      const bot = await telegram("getMe", {});
      const [userMember, botMember] = await Promise.all([
        telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(profile.telegram_id) }),
        telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(bot.id) }),
      ]);
      if (!isGroupAdmin(userMember)) return reply({ error: "telegram_admin_required" }, 403);
      if (!isGroupAdmin(botMember)) return reply({ error: "bot_admin_required" }, 409);

      if (action === "group_stats") {
        const [
          { data: aggregate, error: aggregateError },
          { data: topMembers, error: topMembersError },
          { data: recentEvents, error: recentEventsError },
        ] = await Promise.all([
          admin.rpc("flamexbot_group_stats", { p_group_id: groupId }),
          admin.from("flamexbot_group_members").select("telegram_user_id,username,first_name,last_name,message_count,last_seen_at")
            .eq("group_id", groupId).order("message_count", { ascending: false }).order("last_seen_at", { ascending: false }).limit(5),
          admin.from("flamexbot_group_events").select("event_type,created_at,details,actor_telegram_id,target_telegram_id")
            .eq("group_id", groupId).order("created_at", { ascending: false }).limit(20),
        ]);
        if (aggregateError) throw aggregateError;
        if (topMembersError) throw topMembersError;
        if (recentEventsError) throw recentEventsError;
        return reply({ ok: true, stats: {
          ...(aggregate || {}),
          top_members: topMembers || [],
          recent_events: recentEvents || [],
        }});
      }

      if (action === "group_export") {
        const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
        const [
          { data: aggregate, error: aggregateError },
          { data: members, error: membersError, count: memberCount },
          { data: events, error: eventsError, count: eventCount },
        ] = await Promise.all([
          admin.rpc("flamexbot_group_stats", { p_group_id: groupId }),
          admin.from("flamexbot_group_members")
            .select("telegram_user_id,username,first_name,last_name,message_count,first_seen_at,last_seen_at", { count: "exact" })
            .eq("group_id", groupId).order("last_seen_at", { ascending: false }).range(0, 4999),
          admin.from("flamexbot_group_events")
            .select("event_type,created_at,details,actor_telegram_id,target_telegram_id", { count: "exact" })
            .eq("group_id", groupId).gte("created_at", since).order("created_at", { ascending: false }).range(0, 4999),
        ]);
        if (aggregateError) throw aggregateError;
        if (membersError) throw membersError;
        if (eventsError) throw eventsError;
        return reply({ ok: true, stats: aggregate || {}, members: members || [], events: events || [],
          limits: { members_total: memberCount || 0, events_total: eventCount || 0,
            members_truncated: (memberCount || 0) > (members || []).length,
            events_truncated: (eventCount || 0) > (events || []).length,
            events_since: since } });
      }

      if (action === "list_members") {
        const search = String(body?.search || "").trim().replace(/^@/, "").replace(/[%_,.()]/g, " ").slice(0, 80);
        const limit = Math.max(1, Math.min(100, Number.isInteger(Number(body?.limit)) ? Number(body.limit) : 25));
        const offset = Math.max(0, Math.min(100000, Number.isInteger(Number(body?.offset)) ? Number(body.offset) : 0));
        let query = admin.from("flamexbot_group_members")
          .select("telegram_user_id,username,first_name,last_name,message_count,first_seen_at,last_seen_at", { count: "exact" })
          .eq("group_id", groupId).order("last_seen_at", { ascending: false }).order("telegram_user_id", { ascending: true })
          .range(offset, offset + limit - 1);
        if (search) {
          if (/^\d{5,20}$/.test(search)) query = query.or("telegram_user_id.eq." + search + ",username.ilike.%"+search+"%");
          else query = query.or("username.ilike.%"+search+"%,first_name.ilike.%"+search+"%,last_name.ilike.%"+search+"%");
        }
        const { data, error, count } = await query;
        if (error) throw error;
        const total = count || 0;
        return reply({ ok: true, members: data || [], total, offset, limit, has_more: offset + (data || []).length < total,
          directory_scope: "observed_members_only" });
      }

      if (action === "list_exceptions") {
        const { data, error } = await admin.from("flamexbot_group_moderation_exceptions").select("id,telegram_user_id,exception_type,reason,created_at").eq("group_id", groupId).order("created_at", { ascending: false }).limit(200);
        if (error) throw error;
        return reply({ ok: true, exceptions: data || [] });
      }
      if (action === "add_exception") {
        const targetId = String(body?.target_telegram_id || ""), exceptionType = String(body?.exception_type || "all_moderation");
        const reason = String(body?.reason || "").trim().slice(0, 300);
        const allowed = ["all_moderation","anti_flood","link_filter","word_filter","forward_filter"];
        if (!/^\\d{5,20}$/.test(targetId) || !allowed.includes(exceptionType)) return reply({ error: "invalid_exception" }, 400);
        const targetMember = await telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(targetId) });
        if (["left","kicked"].includes(String(targetMember?.status || ""))) return reply({ error: "target_not_in_group" }, 409);
        if (isGroupAdmin(targetMember)) return reply({ error: "target_is_admin" }, 409);
        const { data, error } = await admin.from("flamexbot_group_moderation_exceptions").upsert({
          group_id: groupId, telegram_user_id: targetId, exception_type: exceptionType, reason, created_by_telegram_id: String(profile.telegram_id)
        }, { onConflict: "group_id,telegram_user_id,exception_type" }).select("id,telegram_user_id,exception_type,reason,created_at").single();
        if (error) throw error;
        const { error: eventError } = await admin.from("flamexbot_group_events").insert({
          group_id: groupId, event_type: "moderation_exception_added", actor_telegram_id: String(profile.telegram_id), target_telegram_id: targetId,
          details: { exception_type: exceptionType, reason }
        });
        if (eventError) throw eventError;
        return reply({ ok: true, exception: data });
      }
      if (action === "remove_exception") {
        const exceptionId = Number(body?.exception_id);
        if (!Number.isSafeInteger(exceptionId) || exceptionId <= 0) return reply({ error: "invalid_exception_id" }, 400);
        const { data: existing, error: existingError } = await admin.from("flamexbot_group_moderation_exceptions").select("id,telegram_user_id,exception_type,reason").eq("id", exceptionId).eq("group_id", groupId).maybeSingle();
        if (existingError) throw existingError;
        if (!existing) return reply({ error: "exception_not_found" }, 404);
        const { error } = await admin.from("flamexbot_group_moderation_exceptions").delete().eq("id", exceptionId).eq("group_id", groupId);
        if (error) throw error;
        const { error: eventError } = await admin.from("flamexbot_group_events").insert({
          group_id: groupId, event_type: "moderation_exception_removed", actor_telegram_id: String(profile.telegram_id),
          target_telegram_id: String(existing.telegram_user_id), details: { exception_type: existing.exception_type, reason: existing.reason }
        });
        if (eventError) throw eventError;
        return reply({ ok: true });
      }

      if (action === "list_moderation") {
        const [{ data: restrictions, error: restrictionsError }, { data: warnings, error: warningsError }] = await Promise.all([
          admin.from("flamexbot_group_restrictions").select("*").eq("group_id", groupId).is("revoked_at", null).order("created_at", { ascending: false }).limit(100),
          admin.from("flamexbot_group_warnings").select("*").eq("group_id", groupId).order("created_at", { ascending: false }).limit(100),
        ]);
        if (restrictionsError) throw restrictionsError;
        if (warningsError) throw warningsError;
        return reply({ ok: true, restrictions: restrictions || [], warnings: warnings || [] });
      }

      if (action === "list_moderation_events") {
        const limit = Math.max(1, Math.min(50, Number.isInteger(Number(body?.limit)) ? Number(body.limit) : 25));
        const offset = Math.max(0, Math.min(100000, Number.isInteger(Number(body?.offset)) ? Number(body.offset) : 0));
        const eventType = String(body?.event_type || "");
        let query = admin.from("flamexbot_group_events")
          .select("id,event_type,actor_telegram_id,target_telegram_id,details,created_at", { count: "exact" })
          .eq("group_id", groupId).order("created_at", { ascending: false }).range(offset, offset + limit - 1);
        if (eventType && /^[a-z_]{2,48}$/.test(eventType)) query = query.eq("event_type", eventType);
        const { data, error, count } = await query;
        if (error) throw error;
        const total = count || 0;
        return reply({ ok: true, events: data || [], total, offset, limit, has_more: offset + (data || []).length < total });
      }

      if (action === "issue_warning") {
        const targetId = String(body?.target_telegram_id || "");
        const reason = String(body?.reason || "").trim().slice(0, 500);
        const expiresHours = Number(body?.expires_in_hours ?? 168);
        if (!/^\\d{5,20}$/.test(targetId) || reason.length < 2 || !Number.isInteger(expiresHours) || expiresHours < 1 || expiresHours > 2160) {
          return reply({ error: "invalid_warning", message: "Проверь Telegram ID, причину и срок предупреждения." }, 400);
        }
        const targetMember = await telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(targetId) });
        if (isGroupAdmin(targetMember)) return reply({ error: "target_is_admin", message: "Нельзя выдать предупреждение администратору группы." }, 409);
        if (["left", "kicked"].includes(String(targetMember?.status || ""))) return reply({ error: "target_not_in_group", message: "Участник больше не состоит в группе." }, 409);
        const expiresAt = new Date(Date.now() + expiresHours * 3600000).toISOString();
        const { data: warning, error } = await admin.from("flamexbot_group_warnings").insert({
          group_id: groupId, telegram_user_id: targetId, reason,
          actor_telegram_id: String(profile.telegram_id), expires_at: expiresAt,
        }).select("*").single();
        if (error) throw error;
        const { error: eventError } = await admin.from("flamexbot_group_events").insert({
          group_id: groupId, event_type: "member_warned", actor_telegram_id: String(profile.telegram_id),
          target_telegram_id: targetId, details: { reason, expires_in_hours: expiresHours, warning_id: warning.id },
        });
        if (eventError) throw eventError;
        return reply({ ok: true, warning });
      }

      if (action === "revoke_warning") {
        const warningId = Number(body?.warning_id);
        if (!Number.isSafeInteger(warningId) || warningId <= 0) return reply({ error: "invalid_warning_id" }, 400);
        const { data: warning, error: warningError } = await admin.from("flamexbot_group_warnings")
          .select("*").eq("id", warningId).eq("group_id", groupId).maybeSingle();
        if (warningError) throw warningError;
        if (!warning) return reply({ error: "warning_not_found" }, 404);
        const { error: deleteError } = await admin.from("flamexbot_group_warnings").delete().eq("id", warningId).eq("group_id", groupId);
        if (deleteError) throw deleteError;
        const { error: eventError } = await admin.from("flamexbot_group_events").insert({
          group_id: groupId, event_type: "warning_revoked", actor_telegram_id: String(profile.telegram_id),
          target_telegram_id: String(warning.telegram_user_id), details: { warning_id: warningId, reason: warning.reason },
        });
        if (eventError) throw eventError;
        return reply({ ok: true });
      }

      if (action === "moderation_action") {
        if (botMember.can_restrict_members !== true) return reply({ error: "bot_restrict_permission_required" }, 409);
        const targetId = String(body?.target_telegram_id || "");
        const kind = String(body?.kind || "");
        const duration = Number(body?.duration_seconds ?? 0);
        const reason = String(body?.reason || "").trim().slice(0, 500);
        if (!/^\d{5,20}$/.test(targetId) || !["mute","ban"].includes(kind)) return reply({ error: "invalid_moderation_target" }, 400);
        if (!Number.isInteger(duration) || duration < 0 || duration > 2592000 || (kind === "mute" && duration < 60) || (kind === "ban" && duration > 0 && duration < 60)) return reply({ error: "invalid_duration" }, 400);
        const targetMember = await telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(targetId) });
        if (isGroupAdmin(targetMember)) return reply({ error: "target_is_admin", message: "Нельзя применить наказание к администратору группы." }, 409);
        const now = new Date();
        const until = duration > 0 ? Math.floor(now.getTime() / 1000) + duration : null;
        if (kind === "ban") {
          const payload: Record<string, unknown> = { chat_id: Number(group.telegram_chat_id), user_id: Number(targetId), revoke_messages: false };
          if (until) payload.until_date = until;
          await telegram("banChatMember", payload);
        } else {
          const permissions = { can_send_messages: false, can_send_audios: false, can_send_documents: false, can_send_photos: false,
            can_send_videos: false, can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false,
            can_send_other_messages: false, can_add_web_page_previews: false };
          await telegram("restrictChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(targetId), permissions,
            until_date: until, use_independent_chat_permissions: true });
        }
        const { data: restriction, error: insertError } = await admin.from("flamexbot_group_restrictions").insert({
          group_id: groupId, telegram_user_id: targetId, restriction_type: kind, reason,
          actor_telegram_id: String(profile.telegram_id), ends_at: until ? new Date(until * 1000).toISOString() : null,
          telegram_applied: true,
        }).select("*").single();
        if (insertError) throw insertError;
        await admin.from("flamexbot_group_events").insert({
          group_id: groupId, event_type: kind === "ban" ? "member_banned" : "member_muted",
          actor_telegram_id: String(profile.telegram_id), target_telegram_id: targetId, details: { reason, duration_seconds: duration },
        });
        return reply({ ok: true, restriction });
      }

      if (action === "revoke_restriction") {
        if (botMember.can_restrict_members !== true) return reply({ error: "bot_restrict_permission_required" }, 409);
        const restrictionId = Number(body?.restriction_id);
        if (!Number.isSafeInteger(restrictionId) || restrictionId <= 0) return reply({ error: "invalid_restriction_id" }, 400);
        const { data: restriction, error: restrictionError } = await admin.from("flamexbot_group_restrictions")
          .select("*").eq("id", restrictionId).eq("group_id", groupId).is("revoked_at", null).maybeSingle();
        if (restrictionError) throw restrictionError;
        if (!restriction) return reply({ error: "restriction_not_found" }, 404);
        if (restriction.restriction_type === "ban") {
          await telegram("unbanChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(restriction.telegram_user_id), only_if_banned: true });
        } else {
          const chatInfo = await telegram("getChat", { chat_id: Number(group.telegram_chat_id) });
          if (!chatInfo?.permissions) return reply({ error: "default_permissions_unavailable", message: "Telegram не предоставил настройки прав группы. Снять мут автоматически нельзя." }, 409);
          await telegram("restrictChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(restriction.telegram_user_id), permissions: chatInfo.permissions, use_independent_chat_permissions: true });
        }
        const now = new Date().toISOString();
        await admin.from("flamexbot_group_restrictions").update({ revoked_at: now }).eq("id", restrictionId);
        await admin.from("flamexbot_group_events").insert({
          group_id: groupId, event_type: "restriction_revoked", actor_telegram_id: String(profile.telegram_id),
          target_telegram_id: String(restriction.telegram_user_id), details: { restriction_type: restriction.restriction_type },
        });
        return reply({ ok: true });
      }
    }

    if (action === "copy_settings") {
      const sourceId = String(body?.source_group_id || "");
      const targetId = String(body?.target_group_id || "");
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (!uuid.test(sourceId) || !uuid.test(targetId) || sourceId === targetId) return reply({ error: "invalid_group_pair" }, 400);
      const { data: groups, error: groupsError } = await admin.from("flamexbot_managed_groups")
        .select("id,telegram_chat_id").eq("owner_profile_id", profileId).in("id", [sourceId, targetId]);
      if (groupsError) throw groupsError;
      const source = (groups || []).find((item: any) => item.id === sourceId);
      const target = (groups || []).find((item: any) => item.id === targetId);
      if (!source || !target) return reply({ error: "group_not_found" }, 404);
      const bot = await telegram("getMe", {});
      const checks = await Promise.all([source, target].map(async (item: any) => {
        const [userMember, botMember] = await Promise.all([
          telegram("getChatMember", { chat_id: Number(item.telegram_chat_id), user_id: Number(profile.telegram_id) }),
          telegram("getChatMember", { chat_id: Number(item.telegram_chat_id), user_id: Number(bot.id) }),
        ]);
        return isGroupAdmin(userMember) && isGroupAdmin(botMember);
      }));
      if (!checks.every(Boolean)) return reply({ error: "both_groups_admin_required" }, 403);
      const { data: settings, error: settingsError } = await admin.from("flamexbot_group_settings").select("*").eq("group_id", sourceId).maybeSingle();
      if (settingsError) throw settingsError;
      if (settings) {
        const { error } = await admin.from("flamexbot_group_settings").upsert({
          group_id: targetId, moderation: settings.moderation, welcome: settings.welcome,
          goodbye: settings.goodbye, rules_text: settings.rules_text, raid_protection: settings.raid_protection,
          updated_at: new Date().toISOString(),
        }, { onConflict: "group_id" });
        if (error) throw error;
      }
      const { data: rules, error: rulesError } = await admin.from("flamexbot_group_automation_rules")
        .select("name,rule_type,config,enabled,trigger_type,keywords,reply_text,schedule_enabled,active_start,active_end,cooldown_seconds,delete_after_seconds,priority")
        .eq("group_id", sourceId);
      if (rulesError) throw rulesError;
      const { error: clearError } = await admin.from("flamexbot_group_automation_rules").delete().eq("group_id", targetId);
      if (clearError) throw clearError;
      if (rules?.length) {
        const clones = rules.map((rule: any) => ({ ...rule, group_id: targetId }));
        const { error } = await admin.from("flamexbot_group_automation_rules").insert(clones);
        if (error) throw error;
      }
      await admin.from("flamexbot_group_events").insert({
        group_id: targetId, event_type: "settings_copied", actor_telegram_id: String(profile.telegram_id),
        details: { source_group_id: sourceId, copied_automations: rules?.length || 0 },
      });
      return reply({ ok: true, copied_automations: rules?.length || 0 });
    }

    if (["list_automations","save_automation","delete_automation","toggle_automation"].includes(action)) {
      const groupId = String(body?.group_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(groupId)) return reply({ error: "invalid_group_id" }, 400);
      const { data: group, error: groupError } = await admin.from("flamexbot_managed_groups")
        .select("id,telegram_chat_id,owner_profile_id").eq("id", groupId).eq("owner_profile_id", profileId).maybeSingle();
      if (groupError) throw groupError;
      if (!group) return reply({ error: "group_not_found" }, 404);
      const bot = await telegram("getMe", {});
      const [userMember, botMember] = await Promise.all([
        telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(profile.telegram_id) }),
        telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(bot.id) }),
      ]);
      if (!isGroupAdmin(userMember)) return reply({ error: "telegram_admin_required" }, 403);
      if (!isGroupAdmin(botMember)) return reply({ error: "bot_admin_required" }, 409);
      if (action === "list_automations") {
        const { data, error } = await admin.from("flamexbot_group_automation_rules").select("*")
          .eq("group_id", groupId).order("priority", { ascending: true }).order("created_at", { ascending: false }).limit(50);
        if (error) throw error;
        return reply({ ok: true, rules: data || [] });
      }
      if (action === "save_automation") {
        const input = body?.rule && typeof body.rule === "object" ? body.rule : {};
        const name = String(input.name || "").trim();
        const replyText = String(input.reply_text || "").trim();
        const triggerType = String(input.trigger_type || "keyword");
        const keywords = Array.isArray(input.keywords) ? [...new Set(input.keywords.map((item: unknown) => String(item).trim().toLocaleLowerCase()).filter((item: string) => item.length >= 2 && item.length <= 64))].slice(0, 20) : [];
        const cooldown = Number(input.cooldown_seconds ?? 60);
        const priority = Number(input.priority ?? 100);
        const deleteAfterSeconds = Number(input.delete_after_seconds ?? 0);
        const scheduleEnabled = input.schedule_enabled === true;
        const start = String(input.active_start || ""), end = String(input.active_end || "");
        if (name.length < 2 || name.length > 80 || replyText.length < 1 || replyText.length > 4000 ||
          !["any","keyword"].includes(triggerType) || (triggerType === "keyword" && !keywords.length) ||
          !Number.isInteger(cooldown) || cooldown < 0 || cooldown > 86400 ||
          !Number.isInteger(priority) || priority < 0 || priority > 1000 ||
          !Number.isInteger(deleteAfterSeconds) || deleteAfterSeconds < 0 || deleteAfterSeconds > 169200 ||
          (scheduleEnabled && (!/^([01]\\d|2[0-3]):[0-5]\\d$/.test(start) || !/^([01]\\d|2[0-3]):[0-5]\\d$/.test(end)))) {
          return reply({ error: "invalid_automation_rule" }, 400);
        }
        if (deleteAfterSeconds > 0 && botMember.can_delete_messages !== true) return reply({ error: "bot_delete_permission_required", message: "Для планового удаления ответов дай боту право удалять сообщения." }, 409);
        const record = { group_id: groupId, rule_type: "keyword_reply",
          config: { trigger_type: triggerType, keywords, reply_text: replyText, schedule_enabled: scheduleEnabled,
            active_start: scheduleEnabled ? start : null, active_end: scheduleEnabled ? end : null,
            cooldown_seconds: cooldown, delete_after_seconds: deleteAfterSeconds, priority },
          name, trigger_type: triggerType, keywords, reply_text: replyText,
          schedule_enabled: scheduleEnabled, active_start: scheduleEnabled ? start : null, active_end: scheduleEnabled ? end : null,
          cooldown_seconds: cooldown, delete_after_seconds: deleteAfterSeconds, priority, enabled: input.enabled !== false, updated_at: new Date().toISOString() };
        const id = String(input.id || "");
        let saved;
        if (id) {
          if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: "invalid_automation_id" }, 400);
          const { data, error } = await admin.from("flamexbot_group_automation_rules").update(record)
            .eq("id", id).eq("group_id", groupId).select("*").maybeSingle();
          if (error) throw error;
          if (!data) return reply({ error: "automation_not_found" }, 404);
          saved = data;
        } else {
          const { data, error } = await admin.from("flamexbot_group_automation_rules").insert(record).select("*").single();
          if (error) throw error;
          saved = data;
        }
        await admin.from("flamexbot_group_events").insert({ group_id: groupId, event_type: "automation_updated",
          actor_telegram_id: String(profile.telegram_id), details: { rule_id: saved.id, name } });
        return reply({ ok: true, rule: saved });
      }
      const id = String(body?.id || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: "invalid_automation_id" }, 400);
      if (action === "delete_automation") {
        const { error } = await admin.from("flamexbot_group_automation_rules").delete().eq("id", id).eq("group_id", groupId);
        if (error) throw error;
      } else {
        const { error } = await admin.from("flamexbot_group_automation_rules").update({ enabled: body?.enabled === true, updated_at: new Date().toISOString() })
          .eq("id", id).eq("group_id", groupId);
        if (error) throw error;
      }
      return reply({ ok: true });
    }

    if (action === "update_settings") {
      const groupId = String(body?.group_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(groupId)) return reply({ error: "invalid_group_id" }, 400);
      const { data: group, error: groupError } = await admin.from("flamexbot_managed_groups")
        .select("id,telegram_chat_id,owner_profile_id,bot_status,bot_permissions").eq("id", groupId).eq("owner_profile_id", profileId).maybeSingle();
      if (groupError) throw groupError;
      if (!group) return reply({ error: "group_not_found" }, 404);
      const bot = await telegram("getMe", {});
      const [userMember, botMember] = await Promise.all([
        telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(profile.telegram_id) }),
        telegram("getChatMember", { chat_id: Number(group.telegram_chat_id), user_id: Number(bot.id) }),
      ]);
      if (!isGroupAdmin(userMember)) return reply({ error: "telegram_admin_required", message: "У тебя больше нет прав администратора этой группы." }, 403);
      if (!isGroupAdmin(botMember)) return reply({ error: "bot_admin_required", message: "FLAMEXBOT должен быть администратором группы." }, 409);
      const botRights = {
        can_delete_messages: botMember.can_delete_messages === true,
        can_restrict_members: botMember.can_restrict_members === true,
      };
      const incoming = body?.settings && typeof body.settings === "object" ? body.settings : {};
      const { data: current, error: currentError } = await admin.from("flamexbot_group_settings").select("*").eq("group_id", groupId).maybeSingle();
      if (currentError) throw currentError;
      const moderation = { ...(current?.moderation || {}) };
      for (const key of ["enabled","links","invites","bad_words","anti_flood","anti_spam","forwards","new_members_restricted","admin_exempt"]) {
        if (typeof incoming.moderation?.[key] === "boolean") moderation[key] = incoming.moderation[key];
      }
      if (incoming.moderation?.bad_words !== undefined) {
        const words = Array.isArray(incoming.moderation.bad_words) ? incoming.moderation.bad_words : [];
        moderation.bad_words = [...new Set(words.map((word: unknown) => String(word).trim().toLocaleLowerCase()).filter((word: string) => word.length >= 2 && word.length <= 64))].slice(0, 100);
      }
      for (const key of ["warnings_before_mute","warnings_before_ban","warning_expiry_hours"]) {
        if (incoming.moderation?.[key] !== undefined) {
          const value = Number(incoming.moderation[key]);
          const limits: Record<string, [number, number]> = { warnings_before_mute: [1, 20], warnings_before_ban: [1, 30], warning_expiry_hours: [1, 8760] };
          const [min, max] = limits[key];
          if (!Number.isInteger(value) || value < min || value > max) return reply({ error: "invalid_moderation_value", field: key }, 400);
          moderation[key] = value;
        }
      }
      const welcome = { ...(current?.welcome || {}), ...(incoming.welcome || {}) };
      const goodbye = { ...(current?.goodbye || {}), ...(incoming.goodbye || {}) };
      for (const item of [welcome, goodbye]) {
        if (typeof item.enabled !== "boolean" && item.enabled !== undefined) return reply({ error: "invalid_automation" }, 400);
        if (typeof item.text === "string" && item.text.length > 1000) return reply({ error: "automation_text_too_long" }, 400);
      }
      const rulesText = incoming.rules_text === undefined ? String(current?.rules_text || "") : String(incoming.rules_text);
      if (rulesText.length > 4000) return reply({ error: "rules_too_long" }, 400);
      const raidProtection = { ...(current?.raid_protection || {}), ...(incoming.raid_protection || {}) };
      if (incoming.raid_protection?.enabled !== undefined && typeof incoming.raid_protection.enabled !== "boolean") return reply({ error: "invalid_raid_setting" }, 400);
      for (const [key, min, max] of [["join_threshold",2,100],["window_seconds",5,120]] as const) {
        if (incoming.raid_protection?.[key] !== undefined) {
          const value = Number(incoming.raid_protection[key]);
          if (!Number.isInteger(value) || value < min || value > max) return reply({ error: "invalid_raid_setting", field: key }, 400);
          raidProtection[key] = value;
        }
      }
      const moderationActive = ["enabled","links","invites","anti_flood","anti_spam","forwards"].some(key => moderation[key] === true) || (Array.isArray(moderation.bad_words) && moderation.bad_words.length > 0);
      if (moderationActive && !botRights.can_delete_messages) {
        return reply({ error: "bot_delete_permission_required", message: "Для модерации выдай FLAMEXBOT право удалять сообщения." }, 409);
      }
      const punishmentActive = moderation.new_members_restricted === true ||
        Number(moderation.warnings_before_mute) > 0 || Number(moderation.warnings_before_ban) > 0;
      if (punishmentActive && moderation.enabled === true && !botRights.can_restrict_members) {
        return reply({ error: "bot_restrict_permission_required", message: "Для мутов и банов выдай FLAMEXBOT право ограничивать участников." }, 409);
      }
      if (raidProtection.enabled === true && !botRights.can_restrict_members) {
        return reply({ error: "bot_restrict_permission_required", message: "Для защиты от рейдов выдай FLAMEXBOT право ограничивать участников." }, 409);
      }
      const now = new Date().toISOString();
      const { error: saveError } = await admin.from("flamexbot_group_settings").upsert({
        group_id: groupId, moderation, welcome, goodbye, rules_text: rulesText, raid_protection: raidProtection, updated_at: now,
      }, { onConflict: "group_id" });
      if (saveError) throw saveError;
      const { error: groupUpdateError } = await admin.from("flamexbot_managed_groups")
        .update({ moderation_enabled: moderationActive && moderation.enabled === true, bot_status: "administrator", bot_permissions: { ...(group.bot_permissions || {}), ...botRights }, updated_at: now, last_error: null })
        .eq("id", groupId);
      if (groupUpdateError) throw groupUpdateError;
      await admin.from("flamexbot_group_events").insert({
        group_id: groupId, event_type: "settings_updated", actor_telegram_id: String(profile.telegram_id),
        details: { moderation_enabled: moderationActive && moderation.enabled === true },
      });
      return reply({ ok: true, settings: { moderation, welcome, goodbye, rules_text: rulesText, raid_protection: raidProtection } });
    }
    return reply({ error: "unknown_action" }, 400);
  } catch (error) {
    console.error("flamexbot-group-manager:", error?.message || error);
    return reply({ error: "request_failed", message: "Не удалось выполнить операцию. Проверь подключение бота и права администратора." }, 500);
  }
});
