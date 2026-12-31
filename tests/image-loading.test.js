import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const main=await readFile(new URL("../src/main.js",import.meta.url),"utf8");
const css=await readFile(new URL("../src/style.css",import.meta.url),"utf8");

test("feature illustration fallback is only used after a confirmed missing asset",()=>{
  assert.match(main,/data-illustration-name/);
  assert.match(main,/loading="eager"/);
  assert.match(main,/width="128" height="128"/);
  assert.match(main,/data-fallback-src/);
  assert.match(main,/method:'GET',headers:\{Range:'bytes=0-0'\}/);
  assert.match(main,/response\.status===404\|\|response\.status===410/);
  assert.match(main,/asset-load-failed/);
  assert.doesNotMatch(main,/onerror="this\.onerror=null;this\.src/);
});

test("avatar load failures are visible and fall back to initials",()=>{
  assert.match(main,/data-avatar-name/);
  assert.match(main,/avatar-load-failed/);
  assert.match(main,/Аватар не загрузился/);
  assert.match(css,/\.avatar-load-failed/);
});

test("fire artwork in the streak header has an explicit mobile-safe size",()=>{
  assert.match(main,/streak-page-art/);
  assert.match(css,/\.streak-page-art\{[^}]*width:52px/);
  assert.match(css,/\.streak-page-heading\{[^}]*grid-template-columns:58px/);
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
});

test("shared image handler retries transient HTTP image failures once before fallback",()=>{
  assert.match(main,/image\.dataset\.imageRetryAttempted!=='1'/);
  assert.match(main,/new URL\(originalSrc,document\.baseURI\)/);
  assert.match(main,/searchParams\.set\('_fx_retry'/);
  assert.match(main,/after retry/);
  assert.match(main,/method:'GET',headers:\{Range:'bytes=0-0'\}/);
  assert.match(main,/response\.status===404\|\|response\.status===410/);
});

test("avatar image layout keeps source proportions and separates image from text fallback",()=>{
  assert.match(css,/\.avatar\{[^}]*object-fit:cover;object-position:center center/);
  assert.match(css,/\.avatar-fallback\{display:inline-grid;place-items:center/);
});

test("initial top and menu avatars use priority loading before profile refresh",()=>{
  const shell=main.slice(main.indexOf('id="top-avatar"'),main.indexOf("profile-menu-nav"));
  assert.match(shell,/avatar\(profileAvatar,profileDisplayName,'avatar-header'\)/);
  assert.match(shell,/avatar\(profileAvatar,p\.display_name\|\|p\.username,'avatar-lg avatar-header'\)/);
});
