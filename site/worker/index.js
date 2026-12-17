// Hello World web app for Cloudflare Workers.
// Supports English, Japanese, Chinese, Vietnamese, Khmer, Spanish, French, and German.
// Language selection: ?lang=en|ja|zh|vi|km|es|fr|de, else Accept-Language header, else English.

const GREETINGS = {
  en: { lang: "en", label: "English", title: "Hello World", message: "Hello, World!" },
  ja: { lang: "ja", label: "日本語", title: "こんにちは世界", message: "こんにちは、世界！" },
  zh: { lang: "zh", label: "中文", title: "你好，世界", message: "你好，世界！" },
  vi: { lang: "vi", label: "Tiếng Việt", title: "Xin chào, thế giới", message: "Xin chào, thế giới!" },
  // Khmer copy is PROPOSED and pending review by Patrick before release.
  km: { lang: "km", label: "ភាសាខ្មែរ", title: "សួស្តី ពិភពលោក", message: "សួស្តី ពិភពលោក!" },
  es: { lang: "es", label: "Español", title: "Hola, mundo", message: "¡Hola, mundo!" },
  fr: { lang: "fr", label: "Français", title: "Bonjour, le monde", message: "Bonjour, le monde !" },
  de: { lang: "de", label: "Deutsch", title: "Hallo, Welt", message: "Hallo, Welt!" },
};

const DEFAULT_LANG = "en";

// ---- Catalog source (ADR-0002, amended by ADR-0003) -------------------------
// The approved catalog is read from the D1 table `translations`, one query per
// refresh. GREETINGS above is the bundled catalog: it is used when no DB binding
// is configured (code-first rollback path), and its English entry is served when
// D1 fails with no last-known-good catalog. Stored locale keys are lowercase
// hyphenated (enforced by the table CHECK); see migrations/.
const CATALOG_SQL =
  "SELECT lang, label, title, message FROM translations WHERE status = 'approved' ORDER BY position";
const CATALOG_TTL_MS = 60_000; // per-isolate cache lifetime
const QUERY_TIMEOUT_MS = 200;  // short timeout so a slow D1 never stalls a page
const LOCALE_KEY = /^[a-z0-9-]{2,35}$/;
const BUNDLED_CATALOG = Object.values(GREETINGS); // in table order, English first

// Per-isolate state. `lastGood` is the last successfully validated catalog.
// `fetchedAt` records the last attempt (success or failure) so failures are
// retried at most once per TTL rather than on every request.
const catalogState = { lastGood: null, fetchedAt: null, inflight: null };
let clock = () => Date.now();

// Test hooks: reset per-isolate state and inject a clock.
export function resetCatalogCacheForTests(now) {
  catalogState.lastGood = null;
  catalogState.fetchedAt = null;
  catalogState.inflight = null;
  clock = now ?? (() => Date.now());
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("catalog query timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Validate rows from D1. Throws on anything unexpected, so a bad read never
// replaces a good catalog.
function normalizeCatalog(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("catalog read returned no approved rows");
  }
  const seen = new Set();
  const entries = rows.map((row) => {
    const { lang, label, title, message } = row ?? {};
    if (typeof lang !== "string" || !LOCALE_KEY.test(lang) || seen.has(lang)) {
      throw new Error("invalid or duplicate locale key");
    }
    seen.add(lang);
    for (const v of [label, title, message]) {
      if (typeof v !== "string" || v.trim() === "") throw new Error("blank catalog text");
    }
    return Object.freeze({ lang, label, title, message });
  });
  if (entries[0].lang !== DEFAULT_LANG || !seen.has(DEFAULT_LANG)) {
    throw new Error("catalog must start with English");
  }
  return Object.freeze(entries);
}

async function refreshCatalog(db) {
  try {
    const result = await withTimeout(db.prepare(CATALOG_SQL).all(), QUERY_TIMEOUT_MS);
    catalogState.lastGood = normalizeCatalog(result?.results);
  } catch {
    // Keep the last-known-good catalog, if any. Nothing is logged with row data.
  } finally {
    catalogState.fetchedAt = clock();
  }
}

// Returns { entries, cacheable }.
//   entries:   the catalog to render from (never null).
//   cacheable: false only when D1 failed and there is no last-known-good copy,
//              in which case the bundled English page is served with no-store.
async function loadCatalog(env) {
  if (!env || !env.DB) return { entries: BUNDLED_CATALOG, cacheable: true };

  const fresh =
    catalogState.fetchedAt !== null && clock() - catalogState.fetchedAt < CATALOG_TTL_MS;
  if (!fresh && !catalogState.inflight) {
    catalogState.inflight = refreshCatalog(env.DB).finally(() => {
      catalogState.inflight = null;
    });
  }
  if (catalogState.inflight) await catalogState.inflight;

  if (catalogState.lastGood) return { entries: catalogState.lastGood, cacheable: true };
  return { entries: [BUNDLED_CATALOG[0]], cacheable: false };
}

const isSupported = (entries, code) => entries.some((e) => e.lang === code);

// RFC 7231 / 9110 qvalue: 0 to 1 with at most three decimals.
const QVALUE = /^(0(\.\d{0,3})?|1(\.0{0,3})?)$/;

// Parse an Accept-Language header. Returns:
//   ranked:    tags with q > 0, sorted by descending q (ties keep header order).
//   mentioned: primary subtags of every well-formed entry, including q=0 ones.
//              "*" uses this so it never re-admits a language the client listed
//              (either accepted or excluded) explicitly.
// Entries with a malformed q are skipped entirely.
function parseAcceptLanguage(header) {
  const entries = [];
  const mentioned = new Set();
  for (const part of header.split(",")) {
    const [rawTag, ...params] = part.split(";");
    const tag = rawTag.trim().toLowerCase();
    if (!tag) continue;

    let q = 1;
    let valid = true;
    for (const param of params) {
      const eq = param.indexOf("=");
      if (eq === -1) continue;
      const name = param.slice(0, eq).trim().toLowerCase();
      const value = param.slice(eq + 1).trim();
      if (name === "q") {
        if (QVALUE.test(value)) {
          q = parseFloat(value);
        } else {
          valid = false;
        }
      }
    }
    if (!valid) continue;
    mentioned.add(tag.split("-")[0]);
    if (q === 0) continue;
    entries.push({ tag, q, index: entries.length });
  }
  const ranked = entries
    .sort((a, b) => b.q - a.q || a.index - b.index)
    .map(({ tag }) => tag);
  return { ranked, mentioned };
}

// Languages a wildcard ("*") may select: supported languages the client did not
// list at all, in catalog order (position: English first, then ja, zh, vi, km,
// es, fr, de). Returns null when every supported language was listed.
function wildcardLanguage(entries, mentioned) {
  return entries.map((e) => e.lang).find((code) => !mentioned.has(code)) ?? null;
}

function pickLanguage(request, entries) {
  const url = new URL(request.url);
  const requested = url.searchParams.get("lang");
  if (requested && isSupported(entries, requested)) {
    return requested;
  }

  const accept = request.headers.get("Accept-Language") || "";
  const { ranked, mentioned } = parseAcceptLanguage(accept);
  for (const tag of ranked) {
    if (tag === "*") {
      const fallback = wildcardLanguage(entries, mentioned);
      if (fallback) return fallback;
      continue;
    }
    // Match on the primary subtag, so "ja-JP" -> ja and "zh-Hant" -> zh.
    const primary = tag.split("-")[0];
    if (isSupported(entries, primary)) return primary;
  }
  // No supported language is acceptable: fall back to English.
  return DEFAULT_LANG;
}

// Catalog text comes from D1, so escape it before it goes into HTML. The bundled
// strings contain no HTML-special characters, so their output is unchanged.
const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function renderPage(lang, entries) {
  const t = entries.find((e) => e.lang === lang);
  const links = entries
    .map((g) => {
      const current = g.lang === lang ? ' aria-current="true"' : "";
      return `<a href="/?lang=${g.lang}" hreflang="${g.lang}"${current}>${escapeHtml(g.label)}</a>`;
    })
    .join(" | ");

  return `<!DOCTYPE html>
<html lang="${t.lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(t.title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", "Noto Sans SC", "Noto Sans Khmer", "Khmer OS", sans-serif;
           margin: 0; min-height: 100vh; display: flex; flex-direction: column;
           align-items: center; justify-content: center; background: #f5f7fa; color: #1a1a1a; }
    h1 { font-size: 3rem; margin: 0 0 1rem; }
    nav a { margin: 0 0.5rem; color: #0b57d0; }
    nav a[aria-current="true"] { font-weight: bold; text-decoration: none; color: #1a1a1a; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(t.message)}</h1>
    <nav>${links}</nav>
  </main>
</body>
</html>`;
}

// ---- /demo: interactive, shareable picker ---------------------------------
// Same catalog and negotiation as "/". Client script precedence: valid URL lang,
// then saved manual choice (localStorage), then the server's Accept-Language pick.
const DEMO_STORAGE_KEY = "hello-world.demo-lang";

// Serialise catalog data for an inline <script>, escaping characters that could
// end the script element or be misread as markup.
const jsonForScript = (value) =>
  JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

function renderDemo(lang, entries, explicit) {
  const t = entries.find((e) => e.lang === lang);
  const options = [
    `<option value="auto"${explicit ? "" : " selected"}>Auto</option>`,
    ...entries.map(
      (g) =>
        `<option value="${g.lang}" lang="${g.lang}"${explicit && g.lang === lang ? " selected" : ""}>${escapeHtml(g.label)}</option>`,
    ),
  ].join("");
  const script = `
(function () {
  var data = ${jsonForScript({ entries })};
  var KEY = ${jsonForScript(DEMO_STORAGE_KEY)};
  var byLang = Object.create(null);
  data.entries.forEach(function (e) { byLang[e.lang] = e; });
  var has = function (code) { return Object.prototype.hasOwnProperty.call(byLang, code); };
  var picker = document.getElementById("lang-picker");
  var greeting = document.getElementById("greeting");
  var share = document.getElementById("share-link");
  var status = document.getElementById("status");

  // Storage can be missing, disabled, or full; every use is guarded.
  var store = null;
  try {
    store = window.localStorage;
    store.setItem("__probe__", "1");
    store.removeItem("__probe__");
  } catch (err) { store = null; }
  var loadSaved = function () {
    try { var v = store && store.getItem(KEY); return v && has(v) ? v : null; } catch (err) { return null; }
  };
  var saveChoice = function (code) { try { if (store) store.setItem(KEY, code); } catch (err) {} };
  var clearChoice = function () { try { if (store) store.removeItem(KEY); } catch (err) {} };

  var show = function (code) {
    var e = byLang[code];
    greeting.textContent = e.message;
    greeting.lang = e.lang;
    document.title = e.title;
    document.documentElement.lang = e.lang;
    share.href = "/demo?lang=" + encodeURIComponent(code);
    share.textContent = new URL(share.getAttribute("href"), location.href).href;
  };

  // Initial state: a valid URL lang wins, then the saved choice, then the server pick.
  var urlParam = new URLSearchParams(location.search).get("lang");
  var urlLang = urlParam && has(urlParam) ? urlParam : null;
  var saved = loadSaved();
  var current = urlLang || saved || document.documentElement.lang;
  if (!has(current)) current = document.documentElement.lang;
  show(current);
  picker.value = urlLang || saved ? current : "auto";

  picker.addEventListener("change", function () {
    var code = picker.value;
    if (code === "auto") {
      // Clear the manual choice and drop lang from the URL; reloading lets the
      // server negotiate from Accept-Language.
      clearChoice();
      location.replace("/demo");
      return;
    }
    saveChoice(code);
    history.replaceState(null, "", "/demo?lang=" + encodeURIComponent(code));
    show(code);
    status.textContent = byLang[code].label;
  });
})();`;
  return `<!DOCTYPE html>
<html lang="${t.lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(t.title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", "Noto Sans SC", "Noto Sans Khmer", "Khmer OS", sans-serif;
           margin: 0; min-height: 100vh; display: flex; flex-direction: column;
           align-items: center; justify-content: center; background: #f5f7fa; color: #1a1a1a; }
    h1 { font-size: 3rem; margin: 0 0 1rem; }
    select, a:focus-visible { outline: 3px solid #0b57d0; outline-offset: 2px; }
    select { font-size: 1rem; padding: 0.4rem; }
    a { color: #0b57d0; word-break: break-all; }
  </style>
</head>
<body>
  <main>
    <h1 id="greeting" lang="${t.lang}">${escapeHtml(t.message)}</h1>
    <p><label for="lang-picker">Language</label>
      <select id="lang-picker" name="lang">${options}</select></p>
    <p>Share this language: <a id="share-link" href="/demo?lang=${escapeHtml(lang)}">/demo?lang=${escapeHtml(lang)}</a></p>
    <p id="status" role="status" aria-live="polite"></p>
  </main>
  <script>${script}</script>
</body>
</html>`;
}

// Build a response. For HEAD requests the headers are kept but the body is
// dropped, as HTTP requires.
function respond(request, body, init) {
  return new Response(request.method === "HEAD" ? null : body, init);
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return respond(request, "Method Not Allowed", {
        status: 405,
        headers: { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return respond(request, "ok", {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    if (url.pathname === "/demo") {
      const { entries, cacheable } = await loadCatalog(env);
      const lang = pickLanguage(request, entries);
      const explicit = url.searchParams.get("lang") === lang;
      return respond(request, renderDemo(lang, entries, explicit), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Language": lang,
          Vary: "Accept-Language",
          "Cache-Control": cacheable ? "public, max-age=300" : "no-store",
        },
      });
    }
    if (url.pathname !== "/") {
      return respond(request, "Not Found", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    // One catalog read per refresh (60 s per isolate), not per request.
    const { entries, cacheable } = await loadCatalog(env);
    const lang = pickLanguage(request, entries);
    return respond(request, renderPage(lang, entries), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Language": lang,
        Vary: "Accept-Language",
        // Up to 300 s at shared caches, on top of the isolate's 60 s catalog cache.
        // Cold D1 failure is not cacheable: no-store, so the fallback is not kept.
        "Cache-Control": cacheable ? "public, max-age=300" : "no-store",
      },
    });
  },
};
