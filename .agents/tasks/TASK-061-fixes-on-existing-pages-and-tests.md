# Task: TASK-061 - Fixes on existing pages and tests

---
origin: prd:site
type: chore
size: M
prd: site

---

## Goal

Five small defects and gaps that Proofline's report #338 found in this site are closed: the command blocks of the home page and the header menu fit between 821 and 1100 px, the get-started text column is set in em, the contact and get-started tests share one helper file, and the design image ledger exists.

## Context

Source: items of the product owner's list from Proofline's report #338 about proofline-site, in the owner's words:

> ana sayfadaki .home-call taşması (821-1100 px) ve menü etiketi ("Claude Code and Codex"); sadece metin olan sayfalar için görüntü defteri kuralı (IMAGES.md ya da metin sayfası profili); iletişim sayfası testlerinin paylaşılan bir yardımcıya taşınması; get-started.css'teki 75ch'nin em cinsinden düzeltilmesi

Type `chore` (housekeeping of existing pages and tests, no new feature). A `bug` type would require a debug-proof result and the sections for reproduction steps for three items that are not defects; the reproduction of the two layout defects is recorded below as facts.

- **Item 1, `.home-call`.** `src/components/marketing/Steps.astro:44` and `:48` render two `pre.home-call` blocks; `src/styles/home.css:136` sets `overflow-x: auto` and no wrapping, and the wrapping rule (`white-space: pre-wrap; overflow-wrap: anywhere`, `home.css:222`) holds only at 720 px and below. Read from the built `dist/` in Chromium on 2026-11-29 (`scrollWidth` / `clientWidth` in px, the same on `/` and `/tr/`): first block 429/389 at 821 px, 429/428 at 900 px, 478/478 at 1000 px, 528/528 at 1100 px; second block 550/389, 550/428, 569/478, 569/528. The page itself does not scroll sideways (`document.documentElement.scrollWidth` equals the window width at all four widths). `src/styles/get-started.css` already wraps its blocks (`pre.gs-call`) at every width, and `tests/get-started.test.mjs` pins that.
- **Item 2, header menu.** `src/lib/nav.ts:24` holds the entry for the Claude Code and Codex page with the labels `Claude Code + Codex` and `Claude Code ve Codex`; `MENU` has six entries and the built `dist/` registers four of them today (Home, Get started, Claude Code + Codex, Contact), because the Docs and Trust pairs arrive with later tasks. At 821 px the four links end at 581 px; the label box is 160 px wide in English and 169 px in Turkish. `.bar` is one row from 821 px (`src/styles/components.css` header comment) and stacks at 820 px and below (`DESIGN.md`, breakpoints); `--nav-gap` is 26 px, 18 px at 1000 px and below (`src/styles/base.css:102`). Precedent: `tests/contact.test.mjs` renders a page from a fixture index that registers every pair (`everything`, near line 1801) and measures it in Chromium.
- Assumption: the "menu label" of the list is the entry that reads `Claude Code + Codex` in the repository (the page title reads "Claude Code and Codex"); the task keeps every label as written, because the tests below pin the wording, and a shorter or renamed label is the product owner's decision and is not part of this task. The fix is layout.
- **Item 3, image ledger.** `docs/design/IMAGES.md` does not exist; `docs/design/DESIGN.md` line 120 records that the design check row `design_image_ledger` fails on every page for that reason (waived, pre-existing). The ledger format of the visual-proof skill is two Markdown tables: `## Images` with `| file | source_url | license | credit | used_in |` and `## Fonts` with `| file | family | license | source | used_in |`, one row for each file, valid only with a non-empty file, licence and credit or source. Rows belong to files, not to pages, so a page with no raster image needs no row. `public/fonts/` holds 10 `.woff2` files (3 families: Stack Sans Headline, Stack Sans Text, JetBrains Mono, licence texts `OFL-*.txt` in the same folder whose first line names the project address) and `public/og-default.png` (the text-free preview image of ADR 0002 point 7, used only in `og:image`, never rendered on a page). The text-only page profile (`page_kinds` with `text_only` in a run's `visual.json`) is written by the lead per run and is not a file of this repository.
- **Item 4, shared test helper.** `tests/contact.test.mjs` (2670 lines) and `tests/get-started.test.mjs` (1118 lines) define the same nine helpers with identical text: `splitTop`, `statementsOf`, `styleRules`, `sizeAt`, `sizeCanExceed`, `reaches`, `propsOf`, `leaves` and `frontmatterOf`. The only shared test file today is `tests/temp-dirs.mjs`. On 2026-11-29 `node --test tests/contact.test.mjs tests/get-started.test.mjs` reports 37 tests, 37 pass, 0 fail.
- **Item 5, `75ch`.** `src/styles/get-started.css:38` (`.gs-p`) and `:68` (`.gs-measured`) set `max-width: 75ch`. `docs/design/DESIGN.md` (type table, row step-body) says never `75ch`: `ch` is the width of a zero and `75ch` gave lines of about 94 characters; the marketing surface allows at most 75 characters a line and the contact page already sets `33em` for the same paragraph (`src/styles/contact.css:6`, `.gs-p.ct-p`).
- Expected scope: `src/styles/home.css`, `src/styles/components.css`, `src/styles/base.css`, `src/styles/get-started.css`, `docs/design/IMAGES.md` (new), `tests/browser/home.mjs`, `tests/page-helpers.mjs` (new), `tests/contact.test.mjs`, `tests/get-started.test.mjs`, `tests/images-ledger.test.mjs` (new). 10 paths.

## Acceptance criteria

- AC-1: The built pages `/` and `/tr/` are opened at 821, 900, 1000 and 1100 px wide -> at each width both `pre.home-call` blocks have `scrollWidth` at most `clientWidth`, the page's `document.documentElement.scrollWidth` is at most the window width, and the text of each block is unchanged (`/plugin marketplace add furkansarikaya/proofline` and `/plugin install proofline@proofline` in the first, the task lines in the second).
  Feasibility: the widths and sizes in the Context were read from the built site at these four widths; the first block needs at most 429 px and the second 569 px of line width at the current font, so a wrapping rule that holds at every width removes the sideways scroll.
- AC-2: A page rendered with all six menu entries registered is opened in English and in Turkish at 821, 900, 1000 and 1100 px wide -> `document.documentElement.scrollWidth` is at most the window width, no two boxes among the brand, the six menu links and the three header controls overlap, every menu link box is at least 44 px wide and 44 px high, and the labels read exactly as in `src/lib/nav.ts` (`Claude Code + Codex`, `Claude Code ve Codex`).
- AC-3: `src/styles/get-started.css` is read and `/get-started/` and `/tr/baslarken/` are opened at 1440 px wide -> the file holds no `75ch`, the rules of `.gs-p` and `.gs-measured` set `max-width: 33em`, and the computed `max-width` of each `.gs-p` and `.gs-measured` element equals 33 times its computed font size (1 px tolerance).
  Feasibility: `docs/design/DESIGN.md` (step-body row) and `src/styles/contact.css:6` name `33em` for the marketing paragraph; the longest line at that width on the get-started copy is not yet measured, the check of this criterion is the computed width.
- AC-4: `tests/page-helpers.mjs` exists -> it defines `splitTop`, `statementsOf`, `styleRules`, `sizeAt`, `sizeCanExceed`, `reaches`, `propsOf`, `leaves` and `frontmatterOf` once, neither `tests/contact.test.mjs` nor `tests/get-started.test.mjs` defines them any more, `node --test tests/contact.test.mjs tests/get-started.test.mjs` reports 37 tests, 37 pass and 0 fail with the test names unchanged, and `node --test` with no arguments does not run `tests/page-helpers.mjs` as a test file.
  Feasibility: the Node 24 test runner (`.node-version` 24.14.1) discovers `*.test.mjs`, `*-test.mjs`, `*_test.mjs`, `test-*.mjs`, `test.mjs` and files under a folder named `test`; the name `page-helpers.mjs` matches none of them, as `tests/temp-dirs.mjs` and `tests/axe.mjs` do not.
- AC-5: `docs/design/IMAGES.md` exists -> it holds a `## Fonts` table with one row for each of the 10 `.woff2` files in `public/fonts/` (file, family, licence `OFL-1.1`, the source address from the first line of the family's licence text, used_in) and a `## Images` table that has no row and a line saying that no raster image is rendered on a page and `public/og-default.png` is used only in `og:image`; a test fails when a `.woff2` file under `public/fonts/` has no row or a row has an empty file, licence or source.

## Sibling tests

- `tests/contact.test.mjs`: defines the nine helpers of AC-4 itself, and holds mutation fixtures with `75ch` for the contact paragraph (lines 2278 to 2287) that stay as they are: they test the contact stylesheet checker, not `get-started.css`.
- `tests/get-started.test.mjs`: defines the same nine helpers itself and pins that `pre.gs-call` wraps at every width (around lines 817 to 1008); the pin stays.
- `tests/header-footer.test.mjs` (lines 32 and 127), `tests/not-found.test.mjs` (line 50), `tests/agents-page.test.mjs` (line 853) and `tests/contact.test.mjs` (lines 62 and 1801): pin the menu label wording `Claude Code + Codex` and `Claude Code ve Codex`; they stay true.
- `tests/home.test.mjs` (lines 628 and 629) and `tests/header-footer.test.mjs` (line 492): pin the `pre.home-call` blocks (language islands, no `id`); they stay true.

## Out of scope

- A new or shorter wording of any menu label, and the pages Docs and Trust themselves (later tasks of the plan).
- The `75ch` of `src/styles/home.css:129` (`.home-o`) and the `60ch` of `src/styles/get-started.css:22` (`.gs-lead`).
- Declaring the `text_only` page kind in a run's `visual.json`, and editing the decision line of `docs/design/DESIGN.md` that records the waived ledger row (the knowledge step of the run records the change).
- Moving other helpers (`fixtureRoot`, `read`, `squash`, `page`) that the page tests share only in part.
- Any new check script and any change to `.github/workflows/ci.yml`.

## Constraints

- The labels stay as `src/lib/nav.ts` writes them (the sibling tests above pin them).
- `docs/design/DESIGN.md`: `ch` is not used for a text measure; the header is one row from 821 px unless it cannot fit, and then stacks as it does at 820 px and below (the existing mobile wrap).
- ADR 0009: browser checks use the Playwright library under `node --test` or `npm run test:browser`; no `@playwright/test`.

## Risks

- The six menu entries probably do not fit on one row at 821 px next to the brand and the three controls (the four entries of today already end at 581 px); AC-2 allows the existing wrapped layout of 820 px and below to apply further up, which changes the look of the header between 821 px and that width.
- Wrapping the `.home-call` blocks changes how a long command looks but not what is copied: the first row of the home page holds the one copyable block, these two are plain.
- A test that reads two stylesheets of two pages shares helpers that parse CSS by hand; moving them must not change which stylesheets the two files read.

## Pre-existing defects

none

## Suggested class

STANDARD - bounded changes to existing styles, tests and one design document, no new integration, no persistence or security boundary

## Verification commands

- `npm ci`
- `npm test`
- `npm run build`
- `npm run test:browser`
- `npm run test:axe`
