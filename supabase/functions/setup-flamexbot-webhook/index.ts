import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const FOUNDER_TELEGRAM_ID = "7781170049";
const WEBHOOK_URL = "https://yxmfhnbqzudoiwjlrpui.supabase.co/functions/v1/flamexbot-bot";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const response = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);
  if (!BOT_TOKEN || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY) {
    return response({ error: "Telegram webhook is not configured" }, 503);
  }

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return response({ error: "Unauthorized" }, 401);
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return response({ error: "Unauthorized" }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("telegram_id,is_banned").eq("id", authData.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (profile?.is_banned) return response({ error: "Account is blocked" }, 403);
    if (String(profile?.telegram_id ?? "") !== FOUNDER_TELEGRAM_ID) {
      return response({ error: "Only the FLAMEXBOT founder can configure the Telegram webhook" }, 403);
    }

    const { data: webhookSecret, error: webhookSecretError } = await admin.rpc(
      "get_flamexbot_telegram_webhook_secret",
    );
    if (webhookSecretError || typeof webhookSecret !== "string" || webhookSecret.length < 32 || webhookSecret.length > 256) {
      throw new Error("Could not read the Telegram webhook secret from Vault");
    }

    const inlineSettingsResponse = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/setMySettings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        supports_inline_queries: true,
        inline_query_placeholder: "Стикеры, цитаты и быстрые действия",
      }),
    });
    const inlineSettingsResult = await inlineSettingsResponse.json();
    if (!inlineSettingsResponse.ok || !inlineSettingsResult.ok) {
      throw new Error(inlineSettingsResult.description ?? "Could not enable Telegram Inline Mode");
    }

    let guestSetupError: string | null = null;
    const guestSettingsResponse = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/setMySettings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ supports_guest_queries: true }),
    });
    const guestSettingsResult = await guestSettingsResponse.json();
    if (!guestSettingsResponse.ok || !guestSettingsResult.ok) {
      guestSetupError = String(guestSettingsResult.description ?? "Could not enable Telegram Guest Mode").slice(0, 180);
      console.warn("Guest Mode needs Telegram account configuration:", guestSetupError);
    }

    const [currentBotInfoResponse, currentWebhookResponse] = await Promise.all([
      fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/getMe"),
      fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/getWebhookInfo"),
    ]);
    const currentBotInfo = await currentBotInfoResponse.json();
    const currentWebhookInfo = await currentWebhookResponse.json();
    if (!currentBotInfoResponse.ok || !currentBotInfo?.ok) {
      throw new Error(currentBotInfo?.description ?? "Could not verify bot settings before webhook setup");
    }
    if (!currentWebhookResponse.ok || !currentWebhookInfo?.ok) {
      throw new Error(currentWebhookInfo?.description ?? "Could not inspect current webhook subscriptions; refusing to replace them blindly");
    }
    const requiredUpdates = [
      "message", "inline_query", "guest_message", "callback_query",
      "pre_checkout_query", "business_connection", "business_message",
      "edited_business_message", "deleted_business_messages",
    ];
    const previousUpdates = Array.isArray(currentWebhookInfo?.result?.allowed_updates)
      ? currentWebhookInfo.result.allowed_updates.filter((value: unknown) => typeof value === "string")
      : [];
    const allowedUpdates = [...new Set([...previousUpdates, ...requiredUpdates])];

    const telegramResponse = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/setWebhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: WEBHOOK_URL,
        secret_token: webhookSecret,
        allowed_updates: allowedUpdates,
        drop_pending_updates: false,
      }),
    });
    const result = await telegramResponse.json();
    if (!telegramResponse.ok || !result.ok) throw new Error(result.description ?? "Telegram webhook setup failed");
    const [verifiedBotResponse, verifiedWebhookResponse] = await Promise.all([
      fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/getMe"),
      fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/getWebhookInfo"),
    ]);
    const verifiedBot = await verifiedBotResponse.json();
    const verifiedWebhook = await verifiedWebhookResponse.json();
    const guestModeEnabled = verifiedBot?.ok === true && verifiedBot?.result?.supports_guest_queries === true;
    const inlineModeEnabled = verifiedBot?.ok === true && verifiedBot?.result?.supports_inline_queries === true;
    const guestUpdateAllowed = verifiedWebhook?.ok === true &&
      Array.isArray(verifiedWebhook?.result?.allowed_updates) &&
      verifiedWebhook.result.allowed_updates.includes("guest_message");
    if (!inlineModeEnabled || !guestUpdateAllowed) {
      throw new Error("Telegram did not confirm Inline Mode and guest_message webhook subscription");
    }

    const { error: retireError } = await admin.rpc("retire_flamexbot_telegram_webhook_legacy_secret");
    if (retireError) console.warn("Legacy Telegram webhook token retirement skipped:", retireError.message);
    else console.info("FLAMEXBOT_TELEGRAM_WEBHOOK_SECRET_ROTATED_FROM_VAULT");
    return response({
      ok: true,
      configured: true,
      inline_mode_enabled: inlineModeEnabled,
      guest_mode_enabled: guestModeEnabled,
      guest_message_allowed: guestUpdateAllowed,
      guest_mode_setup_required: !guestModeEnabled,
      guest_mode_setup_error: guestModeEnabled ? null : guestSetupError,
      allowed_updates: verifiedWebhook.result.allowed_updates,
    });
  } catch (error) {
    console.error("setup-flamexbot-webhook:", error?.message ?? error);
    return response({ error: "Could not configure Telegram webhook" }, 502);
  }
});
