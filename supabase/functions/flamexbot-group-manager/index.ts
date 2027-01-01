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
      const moderationActive = ["enabled","links","invites","bad_words","anti_flood","anti_spam","forwards"].some(key => moderation[key] === true);
      if (moderationActive && !botRights.can_delete_messages) {
        return reply({ error: "bot_delete_permission_required", message: "Для модерации выдай FLAMEXBOT право удалять сообщения." }, 409);
      }
      const punishmentActive = moderation.new_members_restricted === true ||
        Number(moderation.warnings_before_mute) > 0 || Number(moderation.warnings_before_ban) > 0;
      if (punishmentActive && moderation.enabled === true && !botRights.can_restrict_members) {
        return reply({ error: "bot_restrict_permission_required", message: "Для мутов и банов выдай FLAMEXBOT право ограничивать участников." }, 409);
      }
      const now = new Date().toISOString();
      const { error: saveError } = await admin.from("flamexbot_group_settings").upsert({
        group_id: groupId, moderation, welcome, goodbye, rules_text: rulesText, updated_at: now,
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
      return reply({ ok: true, settings: { moderation, welcome, goodbye, rules_text: rulesText } });
    }
    return reply({ error: "unknown_action" }, 400);
  } catch (error) {
    console.error("flamexbot-group-manager:", error?.message || error);
    return reply({ error: "request_failed", message: "Не удалось выполнить операцию. Проверь подключение бота и права администратора." }, 500);
  }
});
