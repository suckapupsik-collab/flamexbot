import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('support reply templates are owner-managed and available to support agents', async () => {
  const support = await readFile(new URL('../supabase/functions/flamexbot-support/index.ts', import.meta.url), 'utf8');
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../supabase/migrations/20270101203000_support_reply_templates.sql', import.meta.url), 'utf8');
  const categoriesMigration = await readFile(new URL('../supabase/migrations/20270101204000_support_categories.sql', import.meta.url), 'utf8');
  const bot = await readFile(new URL('../supabase/functions/flamexbot-bot/index.ts', import.meta.url), 'utf8');
  assert.match(support, /action==="template_list"/);
  assert.match(support, /action==="template_save"/);
  assert.match(support, /action==="template_delete"/);
  assert.match(support, /if\(!isOwner\)return reply\(\{error:"owner_required"\},403\)/);
  assert.match(support, /flamexbot_support_reply_templates/);
  assert.match(main, /action: 'template_list'/);
  assert.match(main, /data-support-template-use/);
  assert.match(main, /data-support-template-edit/);
  assert.match(main, /data-support-template-delete/);
  assert.match(main, /\{ticket_number\}/);
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on public\.flamexbot_support_reply_templates/);
});
