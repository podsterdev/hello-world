// Unit tests for the Hello World Worker. They call the default export's
// fetch() handler directly, so no Wrangler or network access is needed.
// Run with: npm test   (requires Node.js 18+ for node:test and global Request)

import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../site/worker/index.js";

const BASE = "https://example.test";

async function call(path, { method = "GET", headers = {} } = {}) {
  const request = new Request(BASE + path, { method, headers });
  return worker.fetch(request, {}, {});
}

async function pageLang(path, headers) {
  const res = await call(path, { headers });
  const html = await res.text();
  return { res, html, lang: html.match(/<html lang="([^"]+)"/)[1] };
}

// ---- Greetings -------------------------------------------------------------

test("?lang=en renders the English greeting", async () => {
  const { res, html, lang } = await pageLang("/?lang=en");
  assert.equal(res.status, 200);
  assert.equal(lang, "en");
  assert.match(html, /<h1>Hello, World!<\/h1>/);
  assert.match(html, /<title>Hello World<\/title>/);
});

test("?lang=ja renders the Japanese greeting", async () => {
  const { res, html, lang } = await pageLang("/?lang=ja");
  assert.equal(res.status, 200);
  assert.equal(lang, "ja");
  assert.match(html, /<h1>こんにちは、世界！<\/h1>/);
  assert.match(html, /<title>こんにちは世界<\/title>/);
  assert.equal(res.headers.get("Content-Language"), "ja");
});

test("?lang=zh renders the Chinese greeting", async () => {
  const { res, html, lang } = await pageLang("/?lang=zh");
  assert.equal(res.status, 200);
  assert.equal(lang, "zh");
  assert.match(html, /<h1>你好，世界！<\/h1>/);
  assert.match(html, /<title>你好，世界<\/title>/);
  assert.equal(res.headers.get("Content-Language"), "zh");
});

test("response is HTML with UTF-8 charset and Vary/Cache headers", async () => {
  const res = await call("/?lang=ja");
  assert.equal(res.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(res.headers.get("Vary"), "Accept-Language");
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=300");
});

// ---- Query parameter selection and fallback --------------------------------

test("?lang overrides Accept-Language", async () => {
  const { lang } = await pageLang("/?lang=zh", { "Accept-Language": "en-US" });
  assert.equal(lang, "zh");
});

test("unknown ?lang falls back to Accept-Language", async () => {
  const { lang } = await pageLang("/?lang=ko", { "Accept-Language": "ja" });
  assert.equal(lang, "ja");
});

test("unknown ?lang with no Accept-Language falls back to English", async () => {
  const { lang } = await pageLang("/?lang=ko");
  assert.equal(lang, "en");
});

test("prototype property names are not treated as languages", async () => {
  for (const bad of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    const { res, lang } = await pageLang(`/?lang=${bad}`);
    assert.equal(res.status, 200);
    assert.equal(lang, "en", `?lang=${bad} should fall back to en`);
  }
});

test("empty ?lang falls back to default", async () => {
  const { lang } = await pageLang("/?lang=");
  assert.equal(lang, "en");
});

test("language links are present for all seven languages", async () => {
  const { html } = await pageLang("/?lang=en");
  assert.match(html, /href="\/\?lang=en"/);
  assert.match(html, /href="\/\?lang=ja"/);
  assert.match(html, /href="\/\?lang=zh"/);
  assert.match(html, /href="\/\?lang=vi"/);
  assert.match(html, /href="\/\?lang=km"/);
  assert.match(html, /href="\/\?lang=es"/);
  assert.match(html, /href="\/\?lang=fr"/);
  assert.match(html, /href="\/\?lang=de"/);
  assert.match(html, /<a href="\/\?lang=es" hreflang="es">Español<\/a>/);
  assert.match(html, /<a href="\/\?lang=fr" hreflang="fr">Français<\/a>/);
  assert.match(html, /<a href="\/\?lang=en" hreflang="en" aria-current="true">/);
  assert.match(html, /<a href="\/\?lang=vi" hreflang="vi">Tiếng Việt<\/a>/);
  assert.match(html, /<a href="\/\?lang=km" hreflang="km">ភាសាខ្មែរ<\/a>/);
});

test("?lang=km renders the Khmer greeting with lang, Content-Language, and picker state", async () => {
  const { res, html, lang } = await pageLang("/?lang=km");
  assert.equal(res.status, 200);
  assert.equal(lang, "km");
  assert.equal(res.headers.get("Content-Language"), "km");
  assert.match(html, /<h1>សួស្តី ពិភពលោក!<\/h1>/);
  assert.match(html, /<title>សួស្តី ពិភពលោក<\/title>/);
  assert.match(html, /<a href="\/\?lang=km" hreflang="km" aria-current="true">ភាសាខ្មែរ<\/a>/);
  assert.doesNotMatch(html, /<a href="\/\?lang=en" hreflang="en" aria-current/);
});

test("?lang=km overrides Accept-Language preferences", async () => {
  const { res, lang } = await pageLang("/?lang=km", { "Accept-Language": "ja;q=1, en;q=0.9" });
  assert.equal(lang, "km");
  assert.equal(res.headers.get("Content-Language"), "km");
});

test("Accept-Language km-KH selects Khmer", async () => {
  const { res, html, lang } = await pageLang("/", { "Accept-Language": "km-KH" });
  assert.equal(lang, "km");
  assert.equal(res.headers.get("Content-Language"), "km");
  assert.match(html, /<h1>សួស្តី ពិភពលោក!<\/h1>/);
});

test("weighted Accept-Language selects Khmer by q, regardless of header order", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "ja;q=0.2, km;q=0.9" })).lang, "km");
  assert.equal((await pageLang("/", { "Accept-Language": "km;q=0.4, en;q=0.9" })).lang, "en");
});

test("km;q=0 excludes Khmer and falls back to English", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "km;q=0" })).lang, "en");
  assert.equal((await pageLang("/", { "Accept-Language": "km-KH;q=0, zh;q=0.5" })).lang, "zh");
});

test("HEAD /?lang=km returns Khmer headers with no body", async () => {
  const res = await call("/?lang=km", { method: "HEAD" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Language"), "km");
  assert.equal(res.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(res.body, null);
});

test("wildcard selects Khmer once every other supported language is listed", async () => {
  const { lang } = await pageLang("/", {
    "Accept-Language": "en;q=0, ja;q=0, zh;q=0, vi;q=0, *;q=0.9",
  });
  assert.equal(lang, "km");
});

test("aria-current moves to the selected non-English language link", async () => {
  const { html } = await pageLang("/?lang=zh");
  assert.match(html, /<a href="\/\?lang=zh" hreflang="zh" aria-current="true">/);
  assert.doesNotMatch(html, /<a href="\/\?lang=en" hreflang="en" aria-current/);
  assert.doesNotMatch(html, /<a href="\/\?lang=ja" hreflang="ja" aria-current/);
  assert.doesNotMatch(html, /<a href="\/\?lang=vi" hreflang="vi" aria-current/);
});

test("?lang=es renders the Spanish greeting", async () => {
  const { res, html, lang } = await pageLang("/?lang=es");
  assert.equal(res.status, 200);
  assert.equal(lang, "es");
  assert.equal(res.headers.get("Content-Language"), "es");
  assert.match(html, /<h1>¡Hola, mundo!<\/h1>/);
  assert.match(html, /<title>Hola, mundo<\/title>/);
  assert.match(html, /<a href="\/\?lang=es" hreflang="es" aria-current="true">Español<\/a>/);
  assert.doesNotMatch(html, /<a href="\/\?lang=en" hreflang="en" aria-current/);
});

test("?lang=es overrides Accept-Language preferences", async () => {
  const { res, lang } = await pageLang("/?lang=es", { "Accept-Language": "ja;q=1, en;q=0.9" });
  assert.equal(lang, "es");
  assert.equal(res.headers.get("Content-Language"), "es");
});

test("Accept-Language es and es-MX select Spanish", async () => {
  const { res, html, lang } = await pageLang("/", { "Accept-Language": "es" });
  assert.equal(lang, "es");
  assert.equal(res.headers.get("Content-Language"), "es");
  assert.match(html, /<h1>¡Hola, mundo!<\/h1>/);
  assert.equal((await pageLang("/", { "Accept-Language": "es-MX" })).lang, "es");
  assert.equal((await pageLang("/", { "Accept-Language": "ES-mx" })).lang, "es");
});

test("weighted Accept-Language selects Spanish by q, regardless of header order", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "ja;q=0.2, es-MX;q=0.9" })).lang, "es");
  assert.equal((await pageLang("/", { "Accept-Language": "en;q=0.3, es;q=0.8, zh;q=0.5" })).lang, "es");
  assert.equal((await pageLang("/", { "Accept-Language": "es;q=0.4, en;q=0.9" })).lang, "en");
});

test("es;q=0 excludes Spanish and falls back to English", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "es;q=0" })).lang, "en");
  assert.equal((await pageLang("/", { "Accept-Language": "es-MX;q=0, ja;q=0.5" })).lang, "ja");
});

test("wildcard can select Spanish once every other supported language is listed", async () => {
  const { lang } = await pageLang("/", {
    "Accept-Language": "en;q=0, ja;q=0, zh;q=0, vi;q=0, km;q=0, *;q=0.9",
  });
  assert.equal(lang, "es");
});

test("wildcard does not re-admit an explicitly excluded Spanish", async () => {
  const { lang } = await pageLang("/", { "Accept-Language": "en;q=0, ja;q=0, zh;q=0, vi;q=0, es;q=0, *" });
  assert.equal(lang, "km");
});

test("?lang=vi renders the Vietnamese greeting", async () => {
  const { res, html, lang } = await pageLang("/?lang=vi");
  assert.equal(res.status, 200);
  assert.equal(lang, "vi");
  assert.equal(res.headers.get("Content-Language"), "vi");
  assert.match(html, /<h1>Xin chào, thế giới!<\/h1>/);
  assert.match(html, /<title>Xin chào, thế giới<\/title>/);
  assert.match(html, /<a href="\/\?lang=vi" hreflang="vi" aria-current="true">Tiếng Việt<\/a>/);
  assert.doesNotMatch(html, /<a href="\/\?lang=en" hreflang="en" aria-current/);
});

test("?lang=vi overrides Accept-Language preferences", async () => {
  const { res, lang } = await pageLang("/?lang=vi", { "Accept-Language": "ja;q=1, en;q=0.9" });
  assert.equal(res.headers.get("Content-Language"), "vi");
  assert.equal(lang, "vi");
});

test("Accept-Language vi-VN selects Vietnamese", async () => {
  const { res, html, lang } = await pageLang("/", { "Accept-Language": "vi-VN" });
  assert.equal(lang, "vi");
  assert.equal(res.headers.get("Content-Language"), "vi");
  assert.match(html, /<h1>Xin chào, thế giới!<\/h1>/);
});

test("weighted Accept-Language selects Vietnamese by q, regardless of header order", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "ja;q=0.2, vi;q=0.9" })).lang, "vi");
  assert.equal((await pageLang("/", { "Accept-Language": "en;q=0.3, vi;q=0.8, zh;q=0.5" })).lang, "vi");
  assert.equal((await pageLang("/", { "Accept-Language": "vi;q=0.4, en;q=0.9" })).lang, "en");
});

test("vi;q=0 excludes Vietnamese and falls back to English", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "vi;q=0" })).lang, "en");
  assert.equal((await pageLang("/", { "Accept-Language": "vi-VN;q=0, ja;q=0.5" })).lang, "ja");
});

test("wildcard can select Vietnamese once every other supported language is listed", async () => {
  const { lang } = await pageLang("/", {
    "Accept-Language": "en;q=0, ja;q=0, zh;q=0, *;q=0.9",
  });
  assert.equal(lang, "vi");
});

test("wildcard does not re-admit an explicitly excluded Vietnamese", async () => {
  // Khmer is the only unlisted supported language left, so * selects it, not vi.
  const { lang } = await pageLang("/", { "Accept-Language": "en;q=0, ja;q=0, zh;q=0, vi;q=0, *" });
  assert.equal(lang, "km");
});

test("wildcard does not re-admit an explicitly excluded Khmer", async () => {
  const { lang } = await pageLang("/", { "Accept-Language": "en;q=0, ja;q=0, zh;q=0, km;q=0, *" });
  assert.equal(lang, "vi");
});

// ---- Accept-Language negotiation -------------------------------------------

test("Accept-Language selects a supported language", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "ja" })).lang, "ja");
  assert.equal((await pageLang("/", { "Accept-Language": "zh-CN" })).lang, "zh");
  assert.equal((await pageLang("/", { "Accept-Language": "en-US" })).lang, "en");
});

test("primary subtag matching handles regional and script variants", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "ja-JP" })).lang, "ja");
  assert.equal((await pageLang("/", { "Accept-Language": "zh-Hant-TW" })).lang, "zh");
  assert.equal((await pageLang("/", { "Accept-Language": "EN-gb" })).lang, "en");
});

test("higher q wins regardless of header order", async () => {
  const { lang } = await pageLang("/", { "Accept-Language": "ja;q=0.2,en;q=0.9" });
  assert.equal(lang, "en");
});

test("equal q keeps header order", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "zh,ja" })).lang, "zh");
  assert.equal((await pageLang("/", { "Accept-Language": "ja;q=0.5,zh;q=0.5" })).lang, "ja");
});

test("q=0 is rejected", async () => {
  const { lang } = await pageLang("/", { "Accept-Language": "ja;q=0, en;q=0.1" });
  assert.equal(lang, "en");
});

test("all q=0 falls back to English", async () => {
  const { lang } = await pageLang("/", { "Accept-Language": "ja;q=0, zh;q=0.0" });
  assert.equal(lang, "en");
});

test("q=0 with a supported language still falls back to English, not that language", async () => {
  const { lang } = await pageLang("/", { "Accept-Language": "zh;q=0" });
  assert.equal(lang, "en");
});

test("malformed q is ignored and the entry is skipped", async () => {
  const { lang } = await pageLang("/", { "Accept-Language": "ja;q=abc, zh;q=0.5" });
  assert.equal(lang, "zh");
  const { lang: lang2 } = await pageLang("/", { "Accept-Language": "ja;q=2" });
  assert.equal(lang2, "en");
});

test("wildcard maps to English default", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "*" })).lang, "en");
});

test("wildcard does not re-admit an explicitly excluded language (regression)", async () => {
  // en is excluded with q=0, so * must not select English. ja is listed at 0.5,
  // so * cannot select it either; zh is the only unlisted supported language.
  const { lang } = await pageLang("/", { "Accept-Language": "en;q=0, *;q=0.9, ja;q=0.5" });
  assert.equal(lang, "zh");
});

test("wildcard picks the first unlisted supported language when English is excluded", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "en;q=0, *" })).lang, "ja");
});

test("wildcard honors primary-subtag exclusion (en-GB;q=0 excludes en)", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "en-GB;q=0, *;q=0.5" })).lang, "ja");
});

test("wildcard with q=0 selects nothing and falls back to English", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "*;q=0" })).lang, "en");
});

test("wildcard ranked below a listed supported language does not override it", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "*;q=0.2, zh;q=0.5" })).lang, "zh");
});

test("wildcard still picks an unlisted language above a lower-ranked listed one", async () => {
  // en is listed at 0.3, so * (0.9) selects the next unlisted language, ja.
  assert.equal((await pageLang("/", { "Accept-Language": "en;q=0.3, *;q=0.9" })).lang, "ja");
});

test("no supported language acceptable falls back to English (all listed, all excluded)", async () => {
  const { lang } = await pageLang("/", {
    "Accept-Language": "en;q=0, ja;q=0, zh;q=0, vi;q=0, km;q=0, es;q=0, fr;q=0, de;q=0, *;q=0.9",
  });
  assert.equal(lang, "en");
});

test("unsupported languages fall back to English", async () => {
  const { lang } = await pageLang("/", { "Accept-Language": "ko-KR, ar;q=0.8" });
  assert.equal(lang, "en");
});

// ---- German ----------------------------------------------------------------

test("?lang=de renders the German greeting", async () => {
  const { res, html, lang } = await pageLang("/?lang=de");
  assert.equal(res.status, 200);
  assert.equal(lang, "de");
  assert.equal(res.headers.get("Content-Language"), "de");
  assert.match(html, /<h1>Hallo, Welt!<\/h1>/);
  assert.match(html, /<title>Hallo, Welt<\/title>/);
  assert.match(html, /<a href="\/\?lang=de" hreflang="de" aria-current="true">Deutsch<\/a>/);
  assert.doesNotMatch(html, /<a href="\/\?lang=en" hreflang="en" aria-current/);
});

test("German picker link is present on every page", async () => {
  const { html } = await pageLang("/?lang=en");
  assert.match(html, /<a href="\/\?lang=de" hreflang="de">Deutsch<\/a>/);
});

test("?lang=de overrides Accept-Language preferences", async () => {
  const { res, lang } = await pageLang("/?lang=de", { "Accept-Language": "ja;q=1, en;q=0.9" });
  assert.equal(lang, "de");
  assert.equal(res.headers.get("Content-Language"), "de");
});

test("Accept-Language de and de-DE select German", async () => {
  const { res, html, lang } = await pageLang("/", { "Accept-Language": "de-DE" });
  assert.equal(lang, "de");
  assert.equal(res.headers.get("Content-Language"), "de");
  assert.match(html, /<h1>Hallo, Welt!<\/h1>/);
  assert.equal((await pageLang("/", { "Accept-Language": "de" })).lang, "de");
  assert.equal((await pageLang("/", { "Accept-Language": "DE-at" })).lang, "de");
});

test("weighted Accept-Language selects German by q, regardless of header order", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "ja;q=0.2, de-DE;q=0.9" })).lang, "de");
  assert.equal((await pageLang("/", { "Accept-Language": "en;q=0.3, de;q=0.8, zh;q=0.5" })).lang, "de");
  assert.equal((await pageLang("/", { "Accept-Language": "de;q=0.4, en;q=0.9" })).lang, "en");
});

test("de;q=0 excludes German and falls back to English", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "de;q=0" })).lang, "en");
  assert.equal((await pageLang("/", { "Accept-Language": "de-DE;q=0, ja;q=0.5" })).lang, "ja");
});

test("wildcard can select German once every other supported language is listed", async () => {
  const { lang } = await pageLang("/", {
    "Accept-Language": "en;q=0, ja;q=0, zh;q=0, vi;q=0, km;q=0, es;q=0, fr;q=0, *;q=0.9",
  });
  assert.equal(lang, "de");
});

test("wildcard does not re-admit an explicitly excluded German", async () => {
  const { lang } = await pageLang("/", {
    "Accept-Language": "en;q=0, ja;q=0, zh;q=0, vi;q=0, km;q=0, es;q=0, fr;q=0, de;q=0, *",
  });
  assert.equal(lang, "en");
});

test("HEAD /?lang=de returns German headers with no body", async () => {
  const res = await call("/?lang=de", { method: "HEAD" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Language"), "de");
  assert.equal(res.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(res.body, null);
});

// ---- French ----------------------------------------------------------------

test("?lang=fr renders the French greeting", async () => {
  const { res, html, lang } = await pageLang("/?lang=fr");
  assert.equal(res.status, 200);
  assert.equal(lang, "fr");
  assert.equal(res.headers.get("Content-Language"), "fr");
  assert.match(html, /<h1>Bonjour, le monde !<\/h1>/);
  assert.match(html, /<title>Bonjour, le monde<\/title>/);
  assert.match(html, /<a href="\/\?lang=fr" hreflang="fr" aria-current="true">Français<\/a>/);
  assert.doesNotMatch(html, /<a href="\/\?lang=en" hreflang="en" aria-current/);
});

test("?lang=fr overrides Accept-Language preferences", async () => {
  const { res, lang } = await pageLang("/?lang=fr", { "Accept-Language": "ja;q=1, en;q=0.9" });
  assert.equal(lang, "fr");
  assert.equal(res.headers.get("Content-Language"), "fr");
});

test("Accept-Language fr and regional fr-CA select French", async () => {
  const { res, html, lang } = await pageLang("/", { "Accept-Language": "fr-CA" });
  assert.equal(lang, "fr");
  assert.equal(res.headers.get("Content-Language"), "fr");
  assert.match(html, /<h1>Bonjour, le monde !<\/h1>/);
  assert.equal((await pageLang("/", { "Accept-Language": "fr" })).lang, "fr");
  assert.equal((await pageLang("/", { "Accept-Language": "FR-ca" })).lang, "fr");
  assert.equal((await pageLang("/", { "Accept-Language": "fr-FR" })).lang, "fr");
});

test("weighted Accept-Language selects French by q, regardless of header order", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "ja;q=0.2, fr-CA;q=0.9" })).lang, "fr");
  assert.equal((await pageLang("/", { "Accept-Language": "en;q=0.3, fr;q=0.8, zh;q=0.5" })).lang, "fr");
  assert.equal((await pageLang("/", { "Accept-Language": "fr;q=0.4, en;q=0.9" })).lang, "en");
});

test("fr;q=0 excludes French and falls back to English", async () => {
  assert.equal((await pageLang("/", { "Accept-Language": "fr;q=0" })).lang, "en");
  assert.equal((await pageLang("/", { "Accept-Language": "fr-CA;q=0, ja;q=0.5" })).lang, "ja");
});

test("wildcard can select French once every other supported language is listed", async () => {
  const { lang } = await pageLang("/", {
    "Accept-Language": "en;q=0, ja;q=0, zh;q=0, vi;q=0, km;q=0, es;q=0, *;q=0.9",
  });
  assert.equal(lang, "fr");
});

test("wildcard does not re-admit an explicitly excluded French", async () => {
  const { lang } = await pageLang("/", {
    "Accept-Language": "en;q=0, ja;q=0, zh;q=0, vi;q=0, km;q=0, es;q=0, fr;q=0, de;q=0, *",
  });
  assert.equal(lang, "en");
});

test("HEAD /?lang=fr returns French headers with no body", async () => {
  const res = await call("/?lang=fr", { method: "HEAD" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Language"), "fr");
  assert.equal(res.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(res.body, null);
});

test("no Accept-Language header falls back to English", async () => {
  const { lang } = await pageLang("/");
  assert.equal(lang, "en");
});

test("substring-only matches are not treated as the language", async () => {
  // "japanese" is not a valid tag; primary subtag must match exactly.
  const { lang } = await pageLang("/", { "Accept-Language": "japanese" });
  assert.equal(lang, "en");
});

// ---- Routes ----------------------------------------------------------------

test("GET / returns 200 HTML", async () => {
  const res = await call("/");
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<h1>Hello, World!<\/h1>/);
});

test("GET /health returns 200 ok", async () => {
  const res = await call("/health");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "text/plain; charset=utf-8");
  assert.equal(await res.text(), "ok");
});

test("unknown path returns 404", async () => {
  const res = await call("/nope");
  assert.equal(res.status, 404);
  assert.equal(await res.text(), "Not Found");
});

test("unknown path with trailing segments returns 404", async () => {
  const res = await call("/health/extra");
  assert.equal(res.status, 404);
});

test("POST returns 405 with Allow header", async () => {
  const res = await call("/", { method: "POST" });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("Allow"), "GET, HEAD");
  assert.equal(await res.text(), "Method Not Allowed");
});

test("other write methods return 405", async () => {
  for (const method of ["PUT", "DELETE", "PATCH", "OPTIONS"]) {
    const res = await call("/health", { method });
    assert.equal(res.status, 405, method);
  }
});

// ---- HEAD responses --------------------------------------------------------

test("HEAD / returns 200 with headers and no body", async () => {
  const res = await call("/", { method: "HEAD" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(res.headers.get("Content-Language"), "en");
  assert.equal(await res.text(), "");
});

test("HEAD /health returns 200 with no body", async () => {
  const res = await call("/health", { method: "HEAD" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "text/plain; charset=utf-8");
  assert.equal(res.body, null);
  assert.equal(await res.text(), "");
});

test("HEAD on unknown path returns 404 with no body", async () => {
  const res = await call("/missing", { method: "HEAD" });
  assert.equal(res.status, 404);
  assert.equal(res.body, null);
});

test("HEAD /?lang=vi returns Vietnamese headers with no body", async () => {
  const res = await call("/?lang=vi", { method: "HEAD" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Language"), "vi");
  assert.equal(res.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(res.body, null);
});

test("HEAD / honors Accept-Language negotiation", async () => {
  const res = await call("/", {
    method: "HEAD",
    headers: { "Accept-Language": "ja;q=0.2,zh;q=0.9" },
  });
  assert.equal(res.headers.get("Content-Language"), "zh");
  assert.equal(res.body, null);
});

test("HEAD /?lang=ja ignores Accept-Language: zh and matches GET headers with an empty body", async () => {
  const headers = { "Accept-Language": "zh" };

  const get = await call("/?lang=ja", { headers });
  const getHtml = await get.text();
  assert.equal(get.status, 200);
  assert.match(getHtml, /<h1>こんにちは、世界！<\/h1>/);
  assert.equal(get.headers.get("Content-Language"), "ja");

  const head = await call("/?lang=ja", { method: "HEAD", headers });
  assert.equal(head.status, 200);
  for (const name of ["Content-Type", "Content-Language", "Vary", "Cache-Control"]) {
    assert.equal(head.headers.get(name), get.headers.get(name), `${name} should match GET`);
  }
  assert.equal(await head.text(), "");
});
