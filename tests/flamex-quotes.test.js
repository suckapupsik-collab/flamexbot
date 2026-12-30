import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFlamexQuoteSvg,
  escapeFlamexQuoteXml,
  wrapFlamexQuoteText,
  FLAMEX_QUOTE_PALETTE_COUNT
} from "../supabase/functions/flamexbot-bot/quote-render.js";

test("quote SVG is 512 square and contains the FLAMEX brand", () => {
  const svg = buildFlamexQuoteSvg({ text: "Привет, мир", author: "Racer" });
  assert.match(svg, /width="512" height="512"/);
  assert.match(svg, /FLAMEX QUOTES/);
  assert.match(svg, /Привет, мир/);
});

test("quote content is XML-escaped", () => {
  assert.equal(escapeFlamexQuoteXml("<script>&'"), "&lt;script&gt;&amp;&apos;");
  const svg = buildFlamexQuoteSvg({ text: "<img onerror='x'> & quote" });
  assert.doesNotMatch(svg, /<img onerror/);
  assert.match(svg, /&lt;img/);
});

test("long text wraps without losing words unless the sticker's fixed canvas is exceeded", () => {
  const text = "слово ".repeat(400);
  const lines = wrapFlamexQuoteText(text, 40);
  assert.ok(lines.length > 1);
  assert.equal(lines.join(" ").replace(/\s+/g, " ").trim(), text.trim());
  const svg = buildFlamexQuoteSvg({ text });
  assert.match(svg, /Текст сокращён/);
});

test("media-only quote still has a visible media label", () => {
  const svg = buildFlamexQuoteSvg({ text: "", mediaLabel: "PHOTO" });
  assert.match(svg, /Сообщение с медиа/);
  assert.match(svg, /PHOTO/);
});

test("palette index is bounded", () => {
  assert.equal(FLAMEX_QUOTE_PALETTE_COUNT, 6);
  assert.match(buildFlamexQuoteSvg({ text: "x", paletteIndex: 1000 }), /linearGradient/);
});
