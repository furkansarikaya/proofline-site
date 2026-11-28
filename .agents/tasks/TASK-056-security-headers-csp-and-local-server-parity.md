# Task: TASK-056 - Security headers, CSP and local server parity

---
origin: prd:site
type: feature
size: M
depends_on:
  - TASK-052
prd: site

---

## Goal

The hosting configuration (`vercel.json`) carries the build command, the trailing-slash rule, the strict header set of ADR 0006 and the content types of the Markdown copies and `/llms.txt`, and the local server used by the browser checks answers with the same headers and the same routing, so that the Content-Security-Policy a check sees is the one the visitor gets.

## Context

Source: the product owner's split of the PRD `site` (2026-11-20), regrouped as TASK-056. PRD ids: FR-20 (the config part only: the cutover itself is the owner's step in the launch task), NFR-1, AC-42.

- ADRs: `/docs/adr/0005-hosting-cutover-way-back-and-closed-previews.md` point 1 (`vercel.json` content), `/docs/adr/0006-privacy-headers-csp-and-referrer.md` points 2, 3 and 5 and its amendment of 2026-11-20 (the controls script needs no CSP change), `/docs/adr/0001-astro-static-site-and-toolchain.md` (exact versions, Node 24.x).
- Today: there is no `vercel.json`. `scripts/serve-dist.mjs` serves `dist/` with 308 for a directory without slash and a 404 response with the body of `404.html`; its header comment says "Vercel header rules are out of scope", so no response carries a header other than `Content-Type` and `Content-Length`, and `.md` files get no entry in `TYPES`. `package.json` has `engines.node` `24.x`. The Markdown copies and `/llms.txt` are made by TASK-052, which is why this task depends on it.
- The `'wasm-unsafe-eval'` source in `script-src` is taken from ADR 0006 as written; TASK-057 proves whether Pagefind needs it and removes it if not.
- Expected scope (4 paths): `vercel.json`, `scripts/serve-dist.mjs`, `tests/vercel.test.mjs` (new), `tests/fixtures/vercel/` (new, fixture configs).

## Acceptance criteria

- AC-1: `vercel.json` is parsed -> it is valid JSON holding `buildCommand` `npm run build`, `outputDirectory` `dist` and `trailingSlash` `true`, and its top-level keys are exactly `buildCommand`, `outputDirectory`, `trailingSlash` and `headers` (no `git`, `redirects` or `rewrites` key, so no old address is redirected).
  Covers: FR-20
- AC-2: `vercel.json` is parsed -> its header rule for source `/(.*)` holds the four headers `Content-Security-Policy` with the exact value `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Content-Type-Options` `nosniff`, `Referrer-Policy` `strict-origin-when-cross-origin` and `Permissions-Policy` `camera=(), microphone=(), geolocation=()`, and the file holds 0 header named `Set-Cookie` (case-insensitive) and no `Referrer-Policy` value `no-referrer`.
  Feasibility: the `headers` array with `source` patterns is the format ADR 0005 point 1 and ADR 0006 point 2 give; ADR 0006 Evidence marks the live match of the patterns as unverified, so only the file and the local server are tested here.
  Satisfies: AC-42.
  Covers: NFR-1
- AC-3: `vercel.json` is parsed -> a header rule for source `/(.*)\.md` sets `Content-Type` to `text/markdown; charset=utf-8` and a header rule for source `/llms.txt` sets `Content-Type` to `text/plain; charset=utf-8`, with one rule per source.
  Feasibility: the `source` patterns are those of ADR 0006; their match on Vercel is unverified (ADR 0006 Evidence), the local server follows the file.
  Covers: FR-20
- AC-4: The local server starts on a built tree and a fixture `vercel.json` whose `X-Test-Header` value is changed between two runs -> the response header value changes with the file and no header value is found in `scripts/serve-dist.mjs` itself; a request for an existing page, an existing `.md` file, `/llms.txt`, a directory path without the trailing slash (308) and an unknown path (404) each returns the four headers of AC-2 with the values read from the real `vercel.json`.
  Satisfies: AC-42.
  Covers: NFR-1
- AC-5: The local server receives a request for a file ending in `.md` and for `/llms.txt` -> it returns `Content-Type` `text/markdown; charset=utf-8` and `text/plain; charset=utf-8`, the values of the two rules of AC-3 read from `vercel.json`.
  Covers: FR-20
- AC-6: The local server answers `/docs` for a built `docs/` directory -> status 308 with `Location: /docs/`, and an unknown path -> status 404 with the body of `404.html`; a request list that holds a page, an asset, a `.md` file, a 308, a 404 and a method other than GET or HEAD (405) returns 0 responses with a `Set-Cookie` header.
  Satisfies: AC-42.
  Covers: NFR-1

## Out of scope

- Proving Pagefind under the CSP, and removing `'wasm-unsafe-eval'` or relaxing `style-src` for `/docs/*` (TASK-057).
- A script that scans the whole `dist/` for scripts, hosts, cookies or CSP violations; the violation listener of the search check belongs to TASK-057.
- Branch-specific deployment settings and redirects of old addresses (FR-19: none).
- HSTS (ADR 0006: added only if the live check after the switch shows Vercel does not send it), the www redirect, Deployment Protection and retention: the owner's steps of the launch task.
- Any change to `.github/workflows/ci.yml`.

## Constraints

- Expected test exception: Vercel's own handling (the `Content-Type` override for `.md`, the 404 status of `404.html`, HSTS) cannot be run locally. Tested instead: the content of `vercel.json` and the local server's behaviour (ADR 0005 and ADR 0006 mark the live behaviour as unverified).
- The header values are those of ADR 0006 point 2 (accepted ADR).
- ADR 0001: plain `.mjs`, `node --test`, no new dependency.

## Risks

- A strict `style-src 'self'` and `script-src 'self'` can stop a page that has an inline style or script from rendering; no listener for violations exists until TASK-057, so `npm run test:axe` served with the headers is the check meanwhile and must stay green.
- The match of the `source` patterns `/(.*)\.md` and `/llms.txt` on Vercel is unverified (ADR 0006 Evidence); the local server follows the file, so a mismatch shows only live.
- A header rule listed twice for the same path is merged by Vercel in a way not read in this session; the file keeps one rule per source.

## Pre-existing defects

none

## Suggested class

COMPLEX - security boundary headers (CSP) and hosting configuration plus a server change, tests in 2 modules (CRITICAL considered: it sets the CSP, but no secret is stored and nothing is destructive)

## Verification commands

- `npm ci`
- `npm test`
- `npm run build`
- `npm run check:determinism`
- `npm run check:links`
- `npm run test:axe`
