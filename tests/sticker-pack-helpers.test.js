import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  buildFlamexStickerSetTitle,
  getFlamexStickerSetName,
  isBusinessCommandText,
} from "../supabase/functions/flamexbot-bot/media-command-logic.js";

const botSource = await readFile(new URL("../supabase/functions/flamexbot-bot/index.ts", import.meta.url), "utf8");

test("sticker pack URL name belongs to one Telegram user and uses the bot suffix", () => {
  assert.equal(getFlamexStickerSetName(123456789), "flamex_123456789_by_flamexgame");
  assert.throws(() => getFlamexStickerSetName("not-a-telegram-id"), TypeError);
});

test("sticker pack title uses the owner's username and mandatory attribution", () => {
  const title = buildFlamexStickerSetTitle({ username: "Racer" });
  assert.equal(title, "@Racer Стикер пак | by @flamexgame");
  assert.ok(Array.from(title).length <= 64);
});

test("sticker pack title has a safe display-name fallback when username is absent", () => {
  const title = buildFlamexStickerSetTitle({ first_name: "Иван", last_name: "Петров" });
  assert.equal(title, "Иван Петров Стикер пак | by @flamexgame");
  assert.ok(Array.from(title).length <= 64);
});

test("Business command classifier accepts Russian aliases and slash/dot prefixes", () => {
  assert.equal(isBusinessCommandText(".кубик"), true);
  assert.equal(isBusinessCommandText("/обнять"), true);
  assert.equal(isBusinessCommandText(".ping"), true);
  assert.equal(isBusinessCommandText("обычный текст"), false);
});

test("sticker command registers per-user packs and restores the title on scheduled checks", () => {
  assert.match(botSource, /from\("flamexbot_sticker_packs"\)/);
  assert.match(botSource, /getStickerSet/);
  assert.match(botSource, /setStickerSetTitle/);
  assert.match(botSource, /last_checked_at/);
  assert.match(botSource, /Date\.now\(\) - 120_000/);
  assert.match(botSource, /FLAMEXBOT_STICKER_PACK_MAINTENANCE/);
});

test("Russian aliases use one shared command classifier across Business dispatch and archiving", () => {
  assert.match(botSource, /const earlyCommand = isBusinessCommandText\(earlyText\)/);
  assert.match(botSource, /const earlyArchiveIsCommand = isBusinessCommandText\(earlyArchiveText\)/);
  assert.match(botSource, /hasCommandPrefix = typeof update\.business_message\.text === "string" &&\s*isBusinessCommandText\(update\.business_message\.text\)/);
});
