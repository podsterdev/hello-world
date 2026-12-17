// Tests for the /demo interactive picker. Calls the default export's fetch()
// directly, like worker.test.js; no browser or Wrangler is needed. The inline
// client script is checked for syntax only; behaviour is covered by the manual
// checklist in docs/demo-manual-checklist.md.
// Run with: npm test

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { resetCatalogCacheForTests } from "../site/worker/index.js";

const BASE = "https://example.test";
const LANGS = ["en", "ja", "zh", "vi", "km", "es", "fr", "de"];

beforeEach(() => resetCatalogCacheForTests(() => 1_000_000));

async function call(path, { method = "GET", headers = {}, env = {} } = {}) {
  return worker.fetch(new Request(BASE + path, { method, headers }), env, {});
}

async function demo(path, headers) {
  const res = await call(path, { headers });
  const html = await res.text();
  return { res, html, lang: html.match(/<html lang="([^"]+)"/)[1] };
}

const selectedOption = (html) => html.match(/<option value="([^"]+)"[^>]* selected>/)?.[1] ?? null;

// ---- Rendering --------------------------------------------------------------

test("GET /demo renders 200 HTML with the default English greeting", async () => {
  const { res, html, lang } = await demo("/demo");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(res.headers.get("Content-Language"), "en");
  assert.equal(res.headers.get("Vary"), "Accept-Language");
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=300");
  assert.equal(lang, "en");
  assert.match(html, /<h1 id="greeting" lang="en">Hello, World!<\/h1>/);
});

test("picker offers Auto plus every supported language with native labels", async () => {
  const { html } = await demo("/demo");
  assert.match(html, /<label for="lang-picker">Language<\/label>/);
  assert.match(html, /<select id="lang-picker" name="lang">/);
  assert.match(html, /<option value="auto" selected>Auto<\/option>/);
  for (const lang of LANGS) {
    assert.match(html, new RegExp(`<option value="${lang}" lang="${lang}"`), lang);
  }
  assert.match(html, /<option value="ja" lang="ja">日本語<\/option>/);
  assert.match(html, /<option value="km" lang="km">ភាសាខ្មែរ<\/option>/);
});

test("?lang=ja renders Japanese, selects it, and sets the share link", async () => {
  const { res, html, lang } = await demo("/demo?lang=ja");
  assert.equal(res.headers.get("Content-Language"), "ja");
  assert.equal(lang, "ja");
  assert.match(html, /<h1 id="greeting" lang="ja">こんにちは、世界！<\/h1>/);
  assert.equal(selectedOption(html), "ja");
  assert.match(html, /<a id="share-link" href="\/demo\?lang=ja">/);
});

test("valid ?lang wins over Accept-Language on /demo", async () => {
  const { lang } = await demo("/demo?lang=km", { "Accept-Language": "ja;q=1, en;q=0.9" });
  assert.equal(lang, "km");
});

test("Accept-Language is negotiated on /demo and shown as Auto", async () => {
  const { res, html, lang } = await demo("/demo", { "Accept-Language": "fr-CA, en;q=0.5" });
  assert.equal(lang, "fr");
  assert.equal(res.headers.get("Content-Language"), "fr");
  assert.equal(selectedOption(html), "auto");
  assert.match(html, /<h1 id="greeting" lang="fr">Bonjour, le monde !<\/h1>/);
});

test("invalid ?lang falls back to Accept-Language and stays on Auto", async () => {
  const { lang, html } = await demo("/demo?lang=ko", { "Accept-Language": "de" });
  assert.equal(lang, "de");
  assert.equal(selectedOption(html), "auto");
});

test("prototype names in ?lang are not treated as languages on /demo", async () => {
  for (const bad of ["constructor", "__proto__", "toString"]) {
    const { lang } = await demo(`/demo?lang=${bad}`);
    assert.equal(lang, "en", bad);
  }
});

test("client script is included, reads the storage key, and parses as JavaScript", async () => {
  const { html } = await demo("/demo?lang=zh");
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.match(script, /hello-world\.demo-lang/);
  assert.match(script, /replaceState/);
  assert.match(script, /location\.replace\("\/demo"\)/);
  // Parsing only (not running): a syntax error here would break the page.
  assert.doesNotThrow(() => new Function(script));
});

test("catalog text is escaped inside the script payload and markup", async () => {
  resetCatalogCacheForTests(() => 1_000_000);
  const env = {
    DB: {
      prepare: () => ({
        all: async () => ({
          results: [{ lang: "en", label: "<b>E</b>", title: "T&amp;", message: "</script><i>x" }],
        }),
      }),
    },
  };
  const res = await call("/demo", { env });
  const html = await res.text();
  assert.doesNotMatch(html, /<\/script><i>/);
  assert.doesNotMatch(html, /<b>E<\/b>/);
  assert.match(html, /&lt;b&gt;E&lt;\/b&gt;/);
});

// ---- Routes and HTTP semantics ---------------------------------------------

test("HEAD /demo has equivalent headers and no body", async () => {
  const get = await call("/demo?lang=ja");
  const head = await call("/demo?lang=ja", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(await head.text(), "");
  for (const h of ["Content-Type", "Content-Language", "Vary", "Cache-Control"]) {
    assert.equal(head.headers.get(h), get.headers.get(h), h);
  }
});

test("POST /demo returns 405 with Allow", async () => {
  const res = await call("/demo", { method: "POST" });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("Allow"), "GET, HEAD");
});

test("/demo with a trailing slash or extra segments is 404", async () => {
  assert.equal((await call("/demo/")).status, 404);
  assert.equal((await call("/demo/extra")).status, 404);
});

test("cold D1 failure on /demo serves English with no-store", async () => {
  const env = {
    DB: { prepare: () => ({ all: () => Promise.reject(new Error("down")) }) },
  };
  const res = await call("/demo?lang=ja", { env });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Language"), "en");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
});

// ---- Existing endpoints stay as they were ----------------------------------

test("existing endpoints are unchanged by /demo", async () => {
  const root = await call("/");
  assert.equal(root.status, 200);
  assert.match(await root.text(), /<h1>Hello, World!<\/h1>/);
  const health = await call("/health");
  assert.equal(await health.text(), "ok");
  assert.equal((await call("/missing")).status, 404);
  assert.equal((await call("/", { method: "POST" })).status, 405);
  const headRoot = await call("/", { method: "HEAD" });
  assert.equal(headRoot.body, null);
});
