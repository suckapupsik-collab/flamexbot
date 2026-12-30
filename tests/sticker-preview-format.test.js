import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const [personal, group, frontend, styles] = await Promise.all([
  read("../supabase/functions/flamexbot-sticker-packs/index.ts"),
  read("../supabase/functions/flamexbot-group-stickers/index.ts"),
  read("../src/main.js"),
  read("../src/style.css"),
]);

test("personal sticker packs expose every Telegram sticker format and retain order", () => {
  assert.match(personal, /sticker\.is_animated\s*\?\s*"animated"/);
  assert.match(personal, /sticker\.is_video\s*\?\s*"video"/);
  assert.match(personal, /position:\s*index/);
  assert.match(personal, /thumbnail_available:\s*Boolean\(sticker\.thumbnail\?\.file_id\)/);
});

test("personal TGS and WEBM previews are resolved through Telegram thumbnails", () => {
  assert.match(personal, /sticker\.thumbnail\?\.file_id/);
  assert.match(personal, /const previewFileId/);
  assert.match(personal, /getFile\", \{ file_id: previewFileId \}/);
  assert.match(personal, /BOT_TOKEN/);
  assert.match(personal, /video\/webm/);
  assert.match(personal, /application\/x-tgsticker/);
});

test("group sticker packs expose format metadata and keep the original sticker identity", () => {
  assert.match(group, /sticker\.is_animated\s*\?\s*"animated"/);
  assert.match(group, /sticker\.is_video\s*\?\s*"video"/);
  assert.match(group, /file_unique_id:\s*sticker\.file_unique_id/);
  assert.match(group, /position:\s*index/);
});

test("group previews use Telegram thumbnail rather than trying to render TGS/WEBM in img", () => {
  assert.match(group, /sticker\.thumbnail\?\.file_id/);
  assert.match(group, /getFile\", \{ file_id: previewFileId \}/);
  assert.match(group, /image\/webp/);
  assert.match(group, /image\/jpeg/);
});

test("personal and group sticker cards show format badges and still show all sticker entries", () => {
  assert.match(frontend, /АНИМАЦИЯ · TGS/);
  assert.match(frontend, /ВИДЕО · WEBM/);
  assert.match(frontend, /СТАТИЧНЫЙ · WEBP/);
  assert.match(frontend, /stickers\.map\(\(sticker, index\) =>/);
  assert.match(styles, /\.sticker-format-tag/);
});
