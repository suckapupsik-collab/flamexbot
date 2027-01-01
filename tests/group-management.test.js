import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('../src/enhance.css', import.meta.url), 'utf8');
const bot = await readFile(new URL('../supabase/functions/flamexbot-bot/index.ts', import.meta.url), 'utf8');
const manager = await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts', import.meta.url), 'utf8');
const schema = await readFile(new URL('../supabase/migrations/20270101183000_group_management_and_support_core.sql', import.meta.url), 'utf8');

test('group linking is based on Telegram my_chat_member and a live admin check', () => {
  assert.match(bot, /"my_chat_member"/);
  assert.match(bot, /handleManagedGroupBotStatus\(update\)/);
  assert.match(bot, /getChatMember/);
  assert.match(bot, /actor_not_admin/);
  assert.match(bot, /FLAMEXBOT_GROUP_RELINK_BLOCKED/);
  assert.match(bot, /flamexbot_managed_groups/);
});

test('group management API authenticates the Mini App user and rechecks Telegram rights', () => {
  assert.match(manager, /caller\.auth\.getUser\(token\)/);
  assert.match(manager, /owner_profile_id", profileId/);
  assert.match(manager, /telegram\("getChatMember"/);
  assert.match(manager, /telegram_admin_required/);
  assert.match(manager, /bot_delete_permission_required/);
  assert.match(manager, /bot_restrict_permission_required/);
});

test('group tables isolate ownership and prevent direct client mutations', () => {
  assert.match(schema, /owner_profile_id = auth\.uid\(\)/);
  assert.match(schema, /enable row level security/i);
  assert.match(schema, /revoke insert, update, delete on public\.flamexbot_managed_groups/i);
  assert.match(schema, /flamexbot_group_restrictions/);
  assert.match(schema, /flamexbot_group_automation_rules/);
});

test('Mini App exposes Groups and saves settings through the server function', () => {
  assert.match(main, /groups:'Группы'/);
  assert.match(main, /renderGroups\(host\)/);
  assert.match(main, /functions\.invoke\('flamexbot-group-manager'/);
  assert.match(main, /startgroup=connect_group/);
  assert.match(main, /host\.dataset\.groupHandlersBound/);
  assert.match(styles, /\.managed-groups-layout/);
});

test('New Year snow stays decorative and responds to reduced-motion changes without duplicate loops', () => {
  assert.match(main, /prefers-reduced-motion: reduce/);
  assert.match(main, /newYearSnowMotionHandler/);
  assert.match(main, /requestAnimationFrame\(draw\)/);
  assert.match(styles, /#flamex-new-year-snow\{pointer-events:none/);
  assert.match(main, /const resizeHandler = \(\) => resize\(\)/);
});

test('group message moderation is isolated from private account access gates', () => {
  assert.match(bot, /handleManagedGroupMessage\(update\.message\)/);
  assert.match(bot, /moderation\.links === true/);
  assert.match(bot, /moderation\.invites === true/);
  assert.match(bot, /moderation\.forwards === true/);
  assert.match(bot, /record_flamexbot_group_message/);
  assert.match(bot, /banChatMember/);
  assert.match(bot, /restrictChatMember/);
  assert.match(bot, /!\["group", "supergroup"\]\.includes\(String\(update\.message\?\.chat\?\.type/);
});

test('group member lookup is explicitly scoped to observed members and punishments call Telegram',async()=>{
  const manager=await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts',import.meta.url),'utf8');
  const bot=await readFile(new URL('../supabase/functions/flamexbot-bot/index.ts',import.meta.url),'utf8');
  const directory=await readFile(new URL('../supabase/migrations/20270101230000_group_member_directory.sql',import.meta.url),'utf8');
  assert.match(manager,/directory_scope: "observed_members_only"/);
  assert.match(manager,/action === "moderation_action"/);
  assert.match(manager,/banChatMember/);
  assert.match(manager,/restrictChatMember/);
  assert.match(manager,/unbanChatMember/);
  assert.match(bot,/record_flamexbot_group_member/);
  assert.match(directory,/record_flamexbot_group_member/);
});

test('group moderation supports per-group bad words and warning thresholds',async()=>{
  const manager=await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts',import.meta.url),'utf8');
  assert.match(manager,/incoming\.moderation\?\.bad_words/);
  assert.match(manager,/moderation\.bad_words\.length/);
  assert.match(main,/name="bad_words"/);
  assert.match(main,/warnings_before_mute/);
  assert.match(main,/warning_expiry_hours/);
});

test('raid protection counts join batches once and applies temporary Telegram restrictions',async()=>{
  const bot=await readFile(new URL('../supabase/functions/flamexbot-bot/index.ts',import.meta.url),'utf8');
  const manager=await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts',import.meta.url),'utf8');
  const migration=await readFile(new URL('../supabase/migrations/20270101235000_group_raid_protection.sql',import.meta.url),'utf8');
  const raidMembersMigration=await readFile(new URL('../supabase/migrations/20270101240000_group_raid_member_tracking.sql',import.meta.url),'utf8');
  assert.match(bot,/record_flamexbot_group_join_batch/);
  assert.match(bot,/raid_protection_triggered/);
  assert.match(bot,/Автоматическая защита от рейда/);
  assert.match(manager,/raidProtection/);
  assert.match(main,/name="raid_enabled"/);
  assert.match(migration,/record_flamexbot_group_join_batch/);
  assert.match(bot,/flamexbot_group_raid_members/);
  assert.match(bot,/restricted_count: restrictedCount/);
  assert.match(raidMembersMigration,/flamexbot_group_raid_members/);
});

test('raid protection cannot be enabled without Telegram restrict-members permission',async()=>{
  const manager=await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts',import.meta.url),'utf8');
  assert.match(manager,/raidProtection\.enabled === true && !botRights\.can_restrict_members/);
});

test('group automation rules are owner-scoped, validated, scheduled and idempotent',async()=>{
  const manager=await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts',import.meta.url),'utf8');
  const bot=await readFile(new URL('../supabase/functions/flamexbot-bot/index.ts',import.meta.url),'utf8');
  const migration=await readFile(new URL('../supabase/migrations/20270101241000_group_automation_rules.sql',import.meta.url),'utf8');
  assert.match(manager,/action === "list_automations"/);
  assert.match(manager,/action === "save_automation"/);
  assert.match(manager,/rule_type: "keyword_reply"/);
  assert.match(manager,/config: \{ trigger_type: triggerType/);
  assert.match(manager,/eq\("owner_profile_id",\s*profileId\)/);
  assert.match(bot,/flamexbot_group_automation_rules/);
  assert.match(bot,/flamexbot_group_automation_events/);
  assert.match(bot,/schedule_enabled/);
  assert.match(bot,/claimError/);
  assert.match(migration,/unique\(rule_id, telegram_chat_id, telegram_message_id\)/);
  assert.match(migration,/revoke all on public\.flamexbot_group_automation_rules/);
});

test('group settings copy verifies both Telegram groups and clones automation rules',async()=>{
  const manager=await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts',import.meta.url),'utf8');
  const main=await readFile(new URL('../src/main.js',import.meta.url),'utf8');
  assert.match(manager,/action === "copy_settings"/);
  assert.match(manager,/both_groups_admin_required/);
  assert.match(manager,/flamexbot_group_automation_rules/);
  assert.match(main,/managed-group-copy-settings/);
  assert.match(main,/source_group_id:form\.dataset\.groupId/);
});

test('group activity statistics are owner-scoped and shown in the group control panel',async()=>{
  const manager=await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts',import.meta.url),'utf8');
  const main=await readFile(new URL('../src/main.js',import.meta.url),'utf8');
  const analytics=await readFile(new URL('../supabase/migrations/20270101205000_group_member_stats_rpc.sql',import.meta.url),'utf8');
  assert.match(manager,/action === "group_stats"/);
  assert.match(manager,/eq\("owner_profile_id", profileId\)/);
  assert.match(analytics,/active_members_7d/);
  assert.match(manager,/top_members/);
  assert.match(manager,/getChatMember/);
  assert.match(main,/action:'group_stats'/);
  assert.match(main,/managed-group-stats-content/);
  assert.match(main,/data-group-stats-refresh/);
});

test('group automation cleanup is limited to bot replies and uses the scheduled time tick',async()=>{
  const manager=await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts',import.meta.url),'utf8');
  const bot=await readFile(new URL('../supabase/functions/flamexbot-bot/index.ts',import.meta.url),'utf8');
  const queue=await readFile(new URL('../supabase/migrations/20270101200000_group_automation_cleanup_queue.sql',import.meta.url),'utf8');
  const setting=await readFile(new URL('../supabase/migrations/20270101201000_group_automation_delete_after.sql',import.meta.url),'utf8');
  assert.match(manager,/delete_after_seconds/);
  assert.match(manager,/bot_delete_permission_required/);
  assert.match(bot,/flamexbot_group_message_cleanup/);
  assert.match(bot,/telegram\("deleteMessage"/);
  assert.match(bot,/GROUP_MESSAGE_CLEANUP/);
  assert.match(bot,/Math\.min\(169200/);
  assert.match(queue,/unique \(telegram_chat_id, telegram_message_id\)/);
  assert.match(queue,/enable row level security/i);
  assert.match(setting,/delete_after_seconds/);
});

test('group panel supports manual warnings, revocation and paginated moderation audit',()=>{
  assert.match(manager,/action === "issue_warning"/);
  assert.match(manager,/action === "revoke_warning"/);
  assert.match(manager,/action === "list_moderation_events"/);
  assert.match(manager,/warning_revoked/);
  assert.match(manager,/member_warned/);
  assert.match(manager,/eq\("owner_profile_id", profileId\)/);
  assert.match(main,/managed-group-warn/);
  assert.match(main,/data-group-warning-revoke/);
  assert.match(main,/loadGroupModerationEvents/);
  assert.match(main,/data-group-events-page/);
});

test('group add action opens Telegram natively instead of a browser tab',()=>{
  assert.match(main,/data-managed-group-add/);
  assert.match(main,/webApp\.openTelegramLink\(connectUrl\)/);
  assert.doesNotMatch(main,/<a class="primary managed-group-add"[^>]+target="_blank"/);
});

test('group owners can remove a group from the panel without kicking the bot from Telegram',()=>{
  assert.match(manager,/action === "remove_group"/);
  assert.match(manager,/telegram_bot_left: false/);
  assert.match(manager,/eq\("owner_profile_id", profileId\)/);
  assert.match(main,/data-managed-group-remove/);
  assert.match(main,/action:'remove_group'/);
  assert.match(main,/Бот останется в самой Telegram-группе/);
});


test('group owners can export bounded member and moderation statistics as CSV data',async()=>{
  const manager=await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts',import.meta.url),'utf8');
  const main=await readFile(new URL('../src/main.js',import.meta.url),'utf8');
  assert.match(manager,/action === "group_export"/);
  assert.match(manager,/flamexbot_group_stats/);
  assert.match(manager,/members_truncated/);
  assert.match(manager,/events_truncated/);
  assert.match(manager,/gte\("created_at", since\)/);
  assert.match(main,/data-group-stats-export/);
  assert.match(main,/action:'group_export'/);
  assert.match(main,/text\/csv;charset=utf-8/);
  assert.match(main,/5000 строками каждого раздела/);
});


test('group moderation exceptions are owner-scoped, audited and enforced by automoderation',async()=>{
  const manager=await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts',import.meta.url),'utf8');
  const bot=await readFile(new URL('../supabase/functions/flamexbot-bot/index.ts',import.meta.url),'utf8');
  const main=await readFile(new URL('../src/main.js',import.meta.url),'utf8');
  for(const action of ['list_exceptions','add_exception','remove_exception'])assert.match(manager,new RegExp('action === "'+action+'"'));
  assert.match(manager,/flamexbot_group_moderation_exceptions/);
  assert.match(manager,/moderation_exception_added/);
  assert.match(manager,/moderation_exception_removed/);
  for(const kind of ['all_moderation','anti_flood','link_filter','word_filter','forward_filter'])assert.ok(bot.includes('"'+kind+'"'));
  assert.match(main,/managed-group-exception/);
  assert.match(main,/data-group-exception-remove/);
});
