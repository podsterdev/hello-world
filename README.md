# hello-world

A Hello World web app deployable to Cloudflare Workers. It supports English, Japanese, Chinese, Vietnamese, Khmer, Spanish, French, and German.

## Languages

- `/?lang=en` — English: "Hello, World!"
- `/?lang=ja` — 日本語: "こんにちは、世界！"
- `/?lang=zh` — 中文: "你好，世界！"
- `/?lang=vi` — Tiếng Việt: "Xin chào, thế giới!"
- `/?lang=km` — ភាសាខ្មែរ: "សួស្តី ពិភពលោក!" (proposed copy, pending review by Patrick)
- `/?lang=es` — Español: "¡Hola, mundo!"
- `/?lang=fr` — Français: "Bonjour, le monde !"
- `/?lang=de` — Deutsch: "Hallo, Welt!"

The language picker on the page links to these URLs. An explicit `lang` parameter always wins over the browser's `Accept-Language` header, so `/?lang=vi` renders Vietnamese even for a browser that prefers Japanese, and `/?lang=km` renders Khmer the same way. Responses for every language set `<html lang>` and the `Content-Language` header to the chosen code.

If no valid `lang` parameter is given, the language is chosen from the `Accept-Language` header. Header entries are ranked by their `q` weight (highest first, ties in header order), `q=0` entries are never chosen, and only the primary subtag is matched (`ja-JP` → Japanese, `zh-Hant` → Chinese, `vi-VN` → Vietnamese, `km-KH` → Khmer, `es-MX` → Spanish, `fr-CA` → French, `de-DE` → German). For example, `ja;q=0.2, vi;q=0.9` returns Vietnamese.

### Manually checking Spanish and the English fallback

With `npm run dev` running (http://localhost:8787), these commands check the Spanish greeting and the English fallback. Each prints the greeting in the page's `<h1>`, or the `Content-Language` header.

Spanish, chosen with `lang`:

```sh
curl -s "http://localhost:8787/?lang=es" | grep -o '<h1>[^<]*</h1>'
# <h1>¡Hola, mundo!</h1>
curl -sI "http://localhost:8787/?lang=es" | grep -i '^content-language'
# content-language: es
```

Spanish, chosen from `Accept-Language` (`es-MX` matches on the primary subtag `es`):

```sh
curl -s -H "Accept-Language: es-MX" "http://localhost:8787/" | grep -o '<h1>[^<]*</h1>'
# <h1>¡Hola, mundo!</h1>
```

English fallback, when no supported language is acceptable. Here `ko-KR` and `ar` are unsupported:

```sh
curl -s -H "Accept-Language: ko-KR, ar;q=0.8" "http://localhost:8787/" | grep -o '<h1>[^<]*</h1>'
# <h1>Hello, World!</h1>
curl -sI "http://localhost:8787/?lang=ko" | grep -i '^content-language'
# content-language: en
```

French, chosen with `lang` or from a regional browser preference such as `fr-CA`:

```sh
curl -s "http://localhost:8787/?lang=fr" | grep -o '<h1>[^<]*</h1>'
# <h1>Bonjour, le monde !</h1>
curl -s -H "Accept-Language: fr-CA" "http://localhost:8787/" | grep -o '<h1>[^<]*</h1>'
# <h1>Bonjour, le monde !</h1>
```

An unknown `lang` value is ignored, so the fallback applies. With no `lang` and no `Accept-Language` header, the page is English as well:

```sh
curl -s "http://localhost:8787/" | grep -o '<h1>[^<]*</h1>'
# <h1>Hello, World!</h1>
```

The expected results come from the Worker's `fetch()` handler, run directly in Node.js 22.23.5. The same cases are covered by `npm test`.

German, chosen with `lang` or from a regional browser preference such as `de-DE`:

```sh
curl -s "http://localhost:8787/?lang=de" | grep -o '<h1>[^<]*</h1>'
# <h1>Hallo, Welt!</h1>
curl -s -H "Accept-Language: de-DE" "http://localhost:8787/" | grep -o '<h1>[^<]*</h1>'
# <h1>Hallo, Welt!</h1>
```

### Choosing Khmer

- Link or type `/?lang=km` to force Khmer for a page, whatever the browser prefers.
- Or set the browser language to Khmer (`km` or `km-KH`) and visit `/` with no `lang` parameter.
- Khmer is also picked from a weighted header such as `km;q=0.9, en;q=0.5`. Exclude it with `km;q=0`.

Wildcard (`*`) matches only languages the header does not list at all, with English preferred, then Japanese, Chinese, Vietnamese, Khmer, Spanish, French, and German. A language listed with `q=0` is excluded from the wildcard too, so `en;q=0, *;q=0.9, ja;q=0.5` returns Chinese. `*;q=0` selects nothing.

Fallback: if no supported language is acceptable (the header is missing, lists only unsupported languages, excludes every supported language, or the wildcard has no unlisted language left), the response is English.

Other routes: `/health` returns `ok`; `/demo` is the interactive picker (see below); any other path returns 404; methods other than GET and HEAD return 405. HEAD responses carry the same headers as GET but no body.

## Development

The project is ES modules (`"type": "module"` in `package.json`), so it loads without relying on Node's module auto-detection.

Development requires Node.js 22.12.0 or later (declared in `engines`, and the minimum for the pinned Wrangler 4.166.0). Verified with `wrangler dev` on Node.js 22.23.5.

The unit tests have a lower minimum: they run on Node.js 18 (verified on 18.20.8 with `node --test`), but Wrangler itself does not.

```sh
npm install
npm run dev     # wrangler dev, local at http://localhost:8787 (Node.js 22.12.0+)
npm test        # unit tests (Node.js 18+)
```

## Translations catalog (D1)

ADR-0002 (amended by ADR-0003) moves the catalog into a D1 table, `translations`, defined by `migrations/0001_create_translations.sql` and seeded by `migrations/0002_seed_translations.sql`.

- Eight rows, all `approved`, in the existing order: en (position 0), ja, zh, vi, km, es, fr, de. Khmer is approved under ADR-0003.
- New rows default to `proposed` and are never served. Only `status = 'approved'` rows are read, ordered by `position`.
- English is the fallback (PDR-0001): en must be approved at position 0, and the `translations_keep_en` trigger blocks deleting it.
- `translations_touch_updated_at` refreshes `updated_at` on edits. Seeding uses `ON CONFLICT DO NOTHING`, so re-running it does not overwrite edits.
- Stored keys are lowercase, hyphenated, 2 to 35 characters (table CHECK).

### Runtime behavior

- One catalog read per refresh, not per route or request. Concurrent requests share one in-flight read.
- The catalog is cached per isolate for 60 seconds. The read has a 200 ms timeout.
- A failed or empty read, or a row that fails validation, keeps the last-known-good catalog. The next attempt happens after the 60-second TTL.
- With no last-known-good catalog (a cold failure), the page is the bundled English greeting with `Cache-Control: no-store`. It is a 200, never a 5xx.
- With no `DB` binding at all, the Worker serves the full bundled catalog. That is the code-first rollback path.
- Explicit `?lang`, `Accept-Language` matching (exact and primary subtag), `q` ranking, the wildcard, the English fallback, GET/HEAD, and the response headers are unchanged. The page's text is HTML-escaped on output; the bundled strings are unaffected.
- Caching: normal responses keep `Cache-Control: public, max-age=300`. A catalog edit can therefore take up to 60 seconds to reach the isolate and up to 300 more seconds to reach shared caches.

### Verifying locally

```sh
npm ci
WRANGLER_SEND_METRICS=false npx wrangler d1 migrations apply DB --local
npm test   # worker, catalog (SQLite-backed fake D1), and schema tests
```

`npm test` runs `test/catalog.test.js`, which applies the real migrations through `node:sqlite` (needs Node 22.13+; skipped otherwise). It checks eight approved rows and their order, seed parity against the bundled pages, repeatable seeding, English invariants, locale-key and position CHECKs, STRICT typing, the update trigger, and the cache, timeout, failure, and cold-start behavior.

### Not verified here

- `wrangler d1 migrations apply --local` could not run in the build container: workerd needs system CA certificates at a standard path, and the container has none. The migrations were applied with SQLite 3.54 instead, which accepts `STRICT` and both triggers. Re-run the wrangler command on a machine with CA certificates before merging.
- Workers runtime behavior (D1 binding, the 200 ms timeout under workerd) is unverified. The unit tests use a fake binding.
- Cece verified SQLite, not D1. The SQL is unchanged from the reviewed version.

### Rollout

1. Merge and deploy code only, with the bundled catalog as the reviewed fallback. Before deploy, an operator must provision the remote D1 database and set its `database_id` in `wrangler.toml` (the committed value is a placeholder). This PR does not provision or deploy anything.
2. Apply migrations to the remote database as a separate operator step, then confirm eight approved rows.
3. Watch `/?lang=ja` and `/health` after deploy. A cold D1 failure shows English with no-store, which is the expected degraded mode.

### Rollback

- Code-first: deploy the previous Worker, or remove the `[[d1_databases]]` binding. Without a `DB` binding the Worker serves the bundled catalog.
- Schema rollback (drop `translations`) is a separate operator action, only needed if required, and only after the Worker no longer reads D1.

## Deploy to Cloudflare

```sh
npx wrangler login
npm run deploy
```

## Interactive demo (`/demo`)

`/demo` is a browser page with a keyboard-usable language picker (native `<select>`) and an Auto option. It uses the same catalog and negotiation as `/`. Precedence: a valid `?lang` in the URL, then the manual choice saved in browser storage (`localStorage`, key `hello-world.demo-lang`), then Accept-Language. Choosing a language saves it and writes `?lang=` to the URL, which is the shareable link. Auto clears the saved choice, removes `lang` from the URL, and reloads so the server negotiates. If storage is unavailable, the picker still works through the URL.

Run it locally with `npm run dev` and open http://localhost:8787/demo. Tests: `npm test` (includes `test/demo.test.js`). Manual keyboard and persistence steps: `docs/demo-manual-checklist.md`.
