// D1-backed catalog tests. The Worker's D1 binding is faked with an adapter
// over node:sqlite that applies the real migrations, so SQL and constraints are
// exercised for real. This is SQLite, not workerd/D1: see the README notes.
// Run with: npm test

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import worker, { resetCatalogCacheForTests } from "../site/worker/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, "..", "migrations");
const MIG_1 = readFileSync(join(migrationsDir, "0001_create_translations.sql"), "utf8");
const MIG_2 = readFileSync(join(migrationsDir, "0002_seed_translations.sql"), "utf8");

const sqlite = await import("node:sqlite").catch(() => null);
const DatabaseSync = sqlite?.DatabaseSync;
const SKIP = DatabaseSync ? false : "node:sqlite not available (needs Node 22.13+)";

const BASE = "https://example.test";
const CATALOG_SQL =
  "SELECT lang, label, title, message FROM translations WHERE status = 'approved' ORDER BY position";

// Adapter with the same shape as a D1 binding: prepare(sql).all() -> { results }.
function sqliteD1(db) {
  return {
    prepare(sql) {
      return { all: async () => ({ results: db.prepare(sql).all().map((r) => ({ ...r })) }) };
    },
  };
}

function newDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(MIG_1);
  db.exec(MIG_2);
  return db;
}

// Fake binding that counts reads and can be told to fail, return empty, or hang.
function fakeD1(rows) {
  const d1 = {
    reads: 0,
    mode: "ok", // "ok" | "throw" | "empty" | "hang" | "bad"
    rows,
    prepare(sql) {
      assert.equal(sql, CATALOG_SQL, "the Worker must issue only the approved-catalog read");
      return {
        all: () => {
          d1.reads += 1;
          if (d1.mode === "throw") return Promise.reject(new Error("D1 unavailable"));
          if (d1.mode === "hang") return new Promise(() => {});
          if (d1.mode === "empty") return Promise.resolve({ results: [] });
          if (d1.mode === "bad") {
            return Promise.resolve({ results: [{ lang: "EN", label: "x", title: "x", message: "x" }] });
          }
          return Promise.resolve({ results: d1.rows });
        },
      };
    },
  };
  return d1;
}

const ROWS = [
  { lang: "en", label: "English", title: "Hello World", message: "Hello, World!" },
  { lang: "ja", label: "日本語", title: "こんにちは世界", message: "こんにちは、世界！" },
  { lang: "pt", label: "Português", title: "Olá", message: "Olá, mundo!" },
];

let now = 1_000_000;
beforeEach(() => {
  now = 1_000_000;
  resetCatalogCacheForTests(() => now);
});

async function get(path, env, headers = {}) {
  const res = await worker.fetch(new Request(BASE + path, { headers }), env, {});
  return { res, html: await res.text() };
}
const langOf = (html) => html.match(/<html lang="([^"]+)"/)[1];

// ---- Schema, seed, and English invariants (local SQLite with real migrations)

test("migrations seed eight approved rows in the existing order", { skip: SKIP }, () => {
  const db = newDb();
  const rows = db.prepare(CATALOG_SQL).all();
  assert.deepEqual(
    rows.map((r) => r.lang),
    ["en", "ja", "zh", "vi", "km", "es", "fr", "de"],
  );
  assert.equal(db.prepare("SELECT count(*) n FROM translations WHERE status='approved'").get().n, 8);
});

test("seed matches the bundled catalog: identical pages for every language", { skip: SKIP }, async () => {
  const db = newDb();
  const d1Env = { DB: sqliteD1(db) };
  for (const lang of ["en", "ja", "zh", "vi", "km", "es", "fr", "de"]) {
    resetCatalogCacheForTests(() => now);
    const fromD1 = await get(`/?lang=${lang}`, d1Env);
    const bundled = await get(`/?lang=${lang}`, {});
    assert.equal(fromD1.html, bundled.html, `page for ${lang} differs from bundled`);
    assert.equal(fromD1.res.headers.get("Content-Language"), lang);
  }
});

test("seeding is repeatable and does not overwrite edits", { skip: SKIP }, () => {
  const db = newDb();
  db.prepare("UPDATE translations SET label = 'Nihongo' WHERE lang = 'ja'").run();
  db.exec(MIG_2); // re-run the seed
  assert.equal(db.prepare("SELECT count(*) n FROM translations").get().n, 8);
  assert.equal(db.prepare("SELECT label FROM translations WHERE lang='ja'").get().label, "Nihongo");
});

test("new rows default to proposed and are not served", { skip: SKIP }, async () => {
  const db = newDb();
  db.prepare(
    "INSERT INTO translations (lang, label, title, message, position) VALUES ('pt','Português','Olá','Olá, mundo!',8)",
  ).run();
  assert.equal(db.prepare("SELECT status FROM translations WHERE lang='pt'").get().status, "proposed");
  const { html } = await get("/?lang=pt", { DB: sqliteD1(db) });
  assert.equal(langOf(html), "en");
  assert.doesNotMatch(html, /hreflang="pt"/);
});

test("English invariants: cannot delete, demote, unapprove, or move English", { skip: SKIP }, () => {
  const db = newDb();
  assert.throws(() => db.exec("DELETE FROM translations WHERE lang='en'"), /cannot be deleted/);
  assert.throws(() => db.exec("UPDATE translations SET status='proposed' WHERE lang='en'"), /CHECK/);
  assert.throws(() => db.exec("UPDATE translations SET position=9 WHERE lang='en'"), /CHECK/);
});

test("locale keys must be lowercase hyphenated; positions unique and non-negative", { skip: SKIP }, () => {
  const db = newDb();
  const bad = [
    "INSERT INTO translations (lang,label,title,message,position) VALUES ('PT','a','b','c',20)",
    "INSERT INTO translations (lang,label,title,message,position) VALUES ('-pt','a','b','c',21)",
    "INSERT INTO translations (lang,label,title,message,position) VALUES ('pt-','a','b','c',22)",
    "INSERT INTO translations (lang,label,title,message,position) VALUES ('p--t','a','b','c',23)",
    "INSERT INTO translations (lang,label,title,message,position) VALUES ('p_t','a','b','c',24)",
    "INSERT INTO translations (lang,label,title,message,position) VALUES ('pt','  ','b','c',25)",
    "INSERT INTO translations (lang,label,title,message,position) VALUES ('pt','a','b','c',1)",
    "INSERT INTO translations (lang,label,title,message,position) VALUES ('pt','a','b','c',-1)",
  ];
  for (const sql of bad) assert.throws(() => db.exec(sql), undefined, sql);
});

test("STRICT rejects wrong column types", { skip: SKIP }, () => {
  const db = newDb();
  assert.throws(
    () =>
      db.exec(
        "INSERT INTO translations (lang,label,title,message,position) VALUES ('pt','a','b','c','not-a-number')",
      ),
    /datatype mismatch|STRICT|cannot store/i,
  );
});

test("updated_at trigger refreshes the timestamp on an update", { skip: SKIP }, () => {
  const db = newDb();
  db.prepare("UPDATE translations SET updated_at='2000-01-01T00:00:00.000Z' WHERE lang='ja'").run();
  db.prepare("UPDATE translations SET label='Nihongo' WHERE lang='ja'").run();
  const ts = db.prepare("SELECT updated_at FROM translations WHERE lang='ja'").get().updated_at;
  assert.notEqual(ts, "2000-01-01T00:00:00.000Z");
  assert.match(ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

// ---- Catalog cache, refresh, timeout, and failure behavior ------------------

test("warm cache: one catalog read across many requests and routes", async () => {
  const d1 = fakeD1(ROWS);
  const env = { DB: d1 };
  for (let i = 0; i < 5; i++) await get("/?lang=ja", env);
  await get("/health", env);
  assert.equal(d1.reads, 1);
});

test("concurrent requests share one in-flight read", async () => {
  const d1 = fakeD1(ROWS);
  await Promise.all(Array.from({ length: 5 }, () => get("/", { DB: d1 })));
  assert.equal(d1.reads, 1);
});

test("catalog refreshes after 60 seconds, not before", async () => {
  const d1 = fakeD1(ROWS);
  const env = { DB: d1 };
  await get("/", env);
  now += 59_000;
  await get("/", env);
  assert.equal(d1.reads, 1);
  now += 1_000;
  await get("/", env);
  assert.equal(d1.reads, 2);
});

test("query timeout (~200 ms) serves English with no-store on cold start", async () => {
  const d1 = fakeD1(ROWS);
  d1.mode = "hang";
  const started = Date.now();
  const { res, html } = await get("/?lang=ja", { DB: d1 });
  const elapsed = Date.now() - started;
  assert.equal(res.status, 200);
  assert.equal(langOf(html), "en");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.ok(elapsed < 2000, `took ${elapsed} ms`);
});

test("failed read with last-known-good keeps serving the good catalog", async () => {
  const d1 = fakeD1(ROWS);
  const env = { DB: d1 };
  await get("/", env);
  now += 61_000;
  d1.mode = "throw";
  const { res, html } = await get("/?lang=ja", env);
  assert.equal(res.status, 200);
  assert.equal(langOf(html), "ja");
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=300");
});

test("empty read is treated as a failure and keeps last-known-good", async () => {
  const d1 = fakeD1(ROWS);
  const env = { DB: d1 };
  await get("/", env);
  now += 61_000;
  d1.mode = "empty";
  const { html } = await get("/?lang=ja", env);
  assert.equal(langOf(html), "ja");
});

test("malformed rows are rejected and last-known-good is kept", async () => {
  const d1 = fakeD1(ROWS);
  const env = { DB: d1 };
  await get("/", env);
  now += 61_000;
  d1.mode = "bad";
  const { html } = await get("/?lang=ja", env);
  assert.equal(langOf(html), "ja");
});

test("cold failure serves bundled English with no-store and no 5xx", async () => {
  const d1 = fakeD1(ROWS);
  d1.mode = "throw";
  const env = { DB: d1 };
  const { res, html } = await get("/?lang=ja", env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Language"), "en");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.match(html, /<h1>Hello, World!<\/h1>/);
  assert.doesNotMatch(html, /hreflang="ja"/);
});

test("cold failure is retried once per TTL and recovers when D1 returns", async () => {
  const d1 = fakeD1(ROWS);
  d1.mode = "throw";
  const env = { DB: d1 };
  await get("/", env);
  await get("/", env);
  assert.equal(d1.reads, 1);
  now += 60_000;
  d1.mode = "ok";
  const { res, html } = await get("/?lang=ja", env);
  assert.equal(d1.reads, 2);
  assert.equal(langOf(html), "ja");
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=300");
});

test("HEAD on the D1-backed page has headers and no body", async () => {
  const d1 = fakeD1(ROWS);
  const res = await worker.fetch(new Request(BASE + "/?lang=ja", { method: "HEAD" }), { DB: d1 }, {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Language"), "ja");
  assert.equal(res.body, null);
});

test("Accept-Language regional matching still uses the D1 catalog", async () => {
  const d1 = fakeD1(ROWS);
  const { html } = await get("/", { DB: d1 }, { "Accept-Language": "ja-JP" });
  assert.equal(langOf(html), "ja");
  const { html: html2 } = await get("/", { DB: d1 }, { "Accept-Language": "km-KH" });
  assert.equal(langOf(html2), "en", "km is not in this fake catalog, so English applies");
});

test("HTML-special catalog text is escaped", async () => {
  const d1 = fakeD1([{ lang: "en", label: "<b>E</b>", title: "T&amp;", message: 'M"<i>' }]);
  const { html } = await get("/", { DB: d1 });
  assert.match(html, /&lt;b&gt;E&lt;\/b&gt;/);
  assert.match(html, /<title>T&amp;amp;<\/title>/);
  assert.doesNotMatch(html, /<i>/);
});
