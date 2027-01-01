import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('group member directory supports bounded pagination and search with an exact total', async () => {
  const manager = await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts', import.meta.url), 'utf8');
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../src/enhance.css', import.meta.url), 'utf8');
  assert.match(manager, /action === "list_members"/);
  assert.match(manager, /Math\.min\(100, Number\(body\?\.limit\)/);
  assert.match(manager, /Math\.min\(100000, Number\(body\?\.offset\)/);
  assert.match(manager, /\.range\(offset, offset \+ limit - 1\)/);
  assert.match(manager, /count: "exact"/);
  assert.match(manager, /has_more:/);
  assert.match(manager, /directory_scope: "observed_members_only"/);
  assert.match(main, /loadGroupMembers=async/);
  assert.match(main, /data-group-members-page/);
  assert.match(main, /Показано /);
  assert.match(styles, /\.managed-group-pagination/);
});

test('group analytics aggregate totals, recent activity and moderation counts in a restricted RPC', async () => {
  const manager = await readFile(new URL('../supabase/functions/flamexbot-group-manager/index.ts', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../supabase/migrations/20270101205000_group_member_stats_rpc.sql', import.meta.url), 'utf8');
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(manager, /rpc\("flamexbot_group_stats", \{ p_group_id: groupId \}\)/);
  assert.match(migration, /sum\(message_count\)/);
  assert.match(migration, /active_members_7d/);
  assert.match(migration, /warnings_7d/);
  assert.match(migration, /bans_7d/);
  assert.match(migration, /mutes_7d/);
  assert.match(migration, /event_breakdown_7d/);
  assert.match(migration, /security definer/i);
  assert.match(migration, /revoke all on function public\.flamexbot_group_stats/);
  assert.match(migration, /grant execute on function public\.flamexbot_group_stats/);
  assert.match(main, /Сообщений участников/);
  assert.match(main, /Модерация за 7 дней/);
  assert.match(main, /Типы событий за 7 дней/);
});
