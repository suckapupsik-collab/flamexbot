import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  convertFlamexFont,
  getAudioCommandSource,
  getStoryTileBounds,
} from "../supabase/functions/flamexbot-bot/media-command-logic.js";

test("3×3 story tiles cover every source pixel with no gaps or overlaps", () => {
  const width = 101;
  const height = 100;
  const tiles = [];
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      tiles.push(getStoryTileBounds(width, height, row, column));
    }
  }
  assert.equal(tiles.length, 9);
  assert.equal(tiles[0].x, 0);
  assert.equal(tiles[0].y, 0);
  assert.equal(tiles[8].x + tiles[8].width, width);
  assert.equal(tiles[8].y + tiles[8].height, height);
  assert.equal(tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0), width * height);
});

test("story tile bounds reject impossible indices and too-small source images", () => {
  assert.throws(() => getStoryTileBounds(2, 100, 0, 0), RangeError);
  assert.throws(() => getStoryTileBounds(100, 100, 3, 0), RangeError);
});

test("font converter transforms Latin characters without corrupting Cyrillic or punctuation", () => {
  assert.equal(convertFlamexFont("FLAMEX!"), "𝔽𝕃𝔸𝕄𝔼𝕏!");
  assert.equal(convertFlamexFont("Привет, Max!"), "Привет, 𝕄𝕒𝕩!");
});

test("audio source detection separates Telegram audio, voice and supported audio documents", () => {
  assert.equal(getAudioCommandSource({ voice: { file_id: "voice-id" } }).kind, "voice");
  assert.equal(getAudioCommandSource({ audio: { file_id: "audio-id" } }).kind, "audio");
  assert.deepEqual(
    getAudioCommandSource({ document: { file_id: "doc-id", file_name: "track.mp3", mime_type: "audio/mpeg" } }),
    { kind: "document", fileId: "doc-id", fileName: "track.mp3", mimeType: "audio/mpeg", extension: "mp3" }
  );
  assert.equal(getAudioCommandSource({ document: { file_id: "doc-id", file_name: "manual.pdf", mime_type: "application/pdf" } }), null);
});

const botSource = await readFile(new URL("../supabase/functions/flamexbot-bot/index.ts", import.meta.url), "utf8");

test("photo story fragments are encoded to Telegram's required 1080×1920 size", () => {
  assert.match(botSource, /\.resize\(1080, 1920\)/);
  assert.match(botSource, /getStoryTileBounds\(image\.width, image\.height, row, col\)/);
  assert.doesNotMatch(botSource, /\.resize\(720, 1280\)/);
});

test("static stickers use compressed WebP and stay within Telegram's 512 KB limit", () => {
  assert.match(botSource, /image\.encodeWebP\(\{ quality, alphaQuality: 100, effort: 5 \}\)/);
  assert.match(botSource, /stickerBytes\.byteLength > 512 \* 1024/);
  assert.match(botSource, /flamex-sticker\.webp/);
});

test("monitor commands are included in the dispatch allow-list", () => {
  assert.match(botSource, /\["mute","monitor","stopmonitor","monitorlog","copyp"/);
});

test("font command sends escaped styled text without the default emoji prefix", () => {
  assert.match(botSource, /const formatted = \/\[А-Яа-яЁё\]\/\.test\(converted\)/);
  assert.match(botSource, /await reply\(formatted, "HTML"\)/);
});

test("audio command blocks an invalid voice-to-music file_id conversion", () => {
  assert.match(botSource, /command === "audio" && audioSource\.kind === "voice"/);
  assert.match(botSource, /Для \.audio отправь MP3 или M4A/);
});
