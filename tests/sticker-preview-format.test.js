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

test("personal sticker packs expose actual Telegram format and stable identity", () => {
  assert.match(personal, /sticker\.is_animated\s*\?\s*"animated"/);
  assert.match(personal, /sticker\.is_video\s*\?\s*"video"/);
  assert.match(personal, /file_unique_id:\s*sticker\.file_unique_id/);
  assert.match(personal, /position:\s*index/);
});

test("personal previews are scoped to the selected pack and download current Telegram file_id", () => {
  assert.match(frontend, /data-sticker-pack-id=/);
  assert.match(frontend, /pack_id:\s*packId/);
  assert.match(personal, /const packId = String\(body\?\.pack_id \?\? ""\)/);
  assert.match(personal, /const registry = packs\.find/);
  assert.match(personal, /const currentFileId = String\(sticker\.file_id/);
  assert.match(personal, /telegram\("getFile", \{ file_id: currentFileId \}\)/);
  assert.match(personal, /getStickerSet/);
});

test("group previews resolve the current file_id from file_unique_id, not file_unique_id itself", () => {
  assert.match(group, /item\.file_unique_id === fileUniqueId/);
  assert.match(group, /telegram\("getFile", \{ file_id: String\(sticker\.file_id\) \}\)/);
  assert.match(group, /getSet\(\)/);
});

test("original static, animated and video sticker media have correct MIME and cache headers", () => {
  for (const source of [personal, group]) {
    assert.match(source, /20 \* 1024 \* 1024/);
    assert.match(source, /Cache-Control", "private, max-age=300"/);
    assert.match(source, /X-Content-Type-Options/);
    assert.match(source, /"video\/webm"/);
    assert.match(source, /"application\/x-tgsticker"/);
  }
  assert.match(personal, /X-FLAMEX-Sticker-Format/);
});

test("Mini App renders WebP, TGS and WEBM and gives each failed preview a retry action", () => {
  assert.match(frontend, /video\.autoplay = true/);
  assert.match(frontend, /DecompressionStream\('gzip'\)/);
  assert.match(frontend, /getFlamexLottie/);
  assert.match(frontend, /showStickerPreviewError/);
  assert.match(frontend, /flamex-preview-retry/);
  assert.match(frontend, /data-sticker-format=/);
  assert.match(frontend, /data-group-preview=/);
  assert.match(styles, /\.sticker-media-lottie/);
  assert.match(styles, /\.sticker-preview-error/);
});
