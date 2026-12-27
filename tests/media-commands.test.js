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
  assert.equal(getAudioCommandSource({ audio: { file_id: "audio-id", file_name: "talk.ogg", mime_type: "audio/ogg" } }).extension, "ogg");
  assert.deepEqual(
    getAudioCommandSource({ document: { file_id: "doc-id", file_name: "track.mp3", mime_type: "audio/mpeg" } }),
    { kind: "document", fileId: "doc-id", fileName: "track.mp3", mimeType: "audio/mpeg", extension: "mp3" }
  );
  assert.equal(getAudioCommandSource({ document: { file_id: "doc-id", file_name: "manual.pdf", mime_type: "application/pdf" } }), null);
  assert.equal(getAudioCommandSource({ document: { file_id: "doc-id", file_name: "voice.ogg", mime_type: "application/octet-stream" } }).extension, "ogg");
});

const botSource = await readFile(new URL("../supabase/functions/flamexbot-bot/index.ts", import.meta.url), "utf8");

test("photo story fragments are encoded to Telegram's required 1080×1920 size", () => {
  assert.match(botSource, /\.resize\(1080, 1920\)/);
  assert.match(botSource, /getStoryTileBounds\(image\.width, image\.height, row, col\)/);
  assert.doesNotMatch(botSource, /\.resize\(720, 1280\)/);
});

test("static stickers use alpha-preserving quantized PNG encoding under the size guard", () => {
  assert.match(botSource, /image\.encodePNG\(\{ colors, compression: 9, dither: "none" \}\)/);
  assert.match(botSource, /stickerBytes\.byteLength > 512 \* 1024/);
  assert.match(botSource, /flamex-sticker\.png/);
  assert.doesNotMatch(botSource, /image\.encodeWebP/);
});

test("monitor commands are included in the dispatch allow-list", () => {
  assert.match(botSource, /\["mute","monitor","stopmonitor","monitorlog","copyp"/);
});

test("font command sends escaped styled text without the default emoji prefix", () => {
  assert.match(botSource, /const formatted = \/\[А-Яа-яЁё\]\/\.test\(converted\)/);
  assert.match(botSource, /await reply\(formatted, "HTML"\)/);
});

test("audio command converts OGG/Opus voice notes to MP3 for music playback", () => {
  assert.match(botSource, /const \{ convertOpusToMp3 \} = await import\("\.\/audio-convert\.js"\)/);
  assert.match(botSource, /shouldConvertOpus = command === "audio" && isOpusSource/);
  assert.match(botSource, /outputName = outputName\.replace\(\/\\\.\[\^\.\]\+\$\//);
});
