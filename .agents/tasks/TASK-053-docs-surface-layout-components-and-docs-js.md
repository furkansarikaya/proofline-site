# Task: TASK-053 - Docs surface: layout, content components and docs.js

---
origin: prd:site
type: feature
size: L
depends_on:
  - TASK-052
prd: site
---

## Goal

Every synced documentation page is shown in the docs surface of the approved design, in English and in Turkish, from a phone to a wide desktop: a header with a place for search, a sticky documentation tree, a text column of `33em`, a page outline, a provenance row and a page foot; code blocks with a copy button, tables in a box that scrolls sideways, a link to each heading and a ground behind inline code; and one small script, `public/assets/docs.js`, that remembers the theme, runs the copy buttons, opens the menu panels and marks the current heading, while the page reads fully without it.

## Context

Source: the product owner's split of the PRD `site` (2026-11-20), merged into one task because the layout, the content components and the script share one set of hooks (ids, data attributes, class names). PRD ids: NFR-6 (accessibility of the layout and the components), FR-17 (the Turkish tree marks English-only pages), FR-12 (the provenance row), NFR-5 (script budget), NFR-1 (no cookie, no counting script).

- Size L: three modules that must agree on their hooks (layout and navigation data, the HTML enhancement of the transform output, the script), about 22 paths.
- Design: "/docs/design/DESIGN-docs.md" sections "Page structure", "Layout rules" (bullets "Code block", "Table", "Heading anchors"), "Typography use", "Provenance (every page)", "Responsive", "States", "Accessibility", "Copy", "Scripts (CI, ADR 0008)", "Search (ADR 0004)" and "New items (for the knowledge step)"; "/docs/design/DESIGN.md" sections "Header controls (rules)" (rules 2, 5, 6, 8 and 9: theme behaviour, tab order, search button place, one script, scripts on docs pages), "Tokens" and "Spacing". Approved sample: "/docs/design/references/docs-surface/" with `en-concept-workflow.html`, `en-skills.html`, `tr-guide-gunluk-kullanim.html`, `docs.css` and `docs.js` (2806 bytes), and "/docs/design/references/direction-c/controls.js" (1462 bytes) as the theme behaviour reference. A look and behaviour reference, not code to copy one to one; where a sample and the design document differ, the design document wins.
- ADRs: "/docs/adr/0002-addresses-languages-hreflang-and-titles.md" (address table; point 8: "/docs/#guides" and "/docs/#concepts" are the breadcrumb targets), "/docs/adr/0003-document-sync-pin-lock-and-sync-workflow.md" (no syntax highlighting in version 1; point 6: the Markdown address of a page), "/docs/adr/0004-static-search-with-pagefind.md" (the search script is TASK-057; this task only leaves the place and answers the shortcut), "/docs/adr/0006-privacy-headers-csp-and-referrer.md" (point 2 and the amendment of 2026-11-20: `style-src 'self'`, no inline style, a same-origin script synchronous in the head with no inline body, reading no cookie and making no request), "/docs/adr/0008-ci-checks-budgets-and-workflow-permissions.md" (point 4), "/docs/adr/0009-browser-checks-with-the-playwright-library-under-node-test.md".
- Today: TASK-052 builds the synced pages as routes with the shared Base layout (`src/layouts/Base.astro`) and keeps the place above the H1 for the stale notice of the Turkish guides; the header and `public/assets/controls.js` come from TASK-005 (done); the transform emits plain `pre`, `code`, GFM tables and headings with ids (TASK-008, done). `package.json` already holds `test:browser` (`node --test tests/browser/*.mjs`) and `playwright` 1.65.1, so no `package.json` change is needed.
- Tokens added here to `src/styles/tokens.css`: `--install-bg` (`#e8e5df` light, `#121618` dark), `--code-bg` (`rgba(10,10,10,.07)` light, `rgba(232,228,220,.09)` dark) and `--measure` (`33em`).
- Assumption: the three navigation regions (site menu, documentation tree, "On this page") each get an accessible name; the design text says "two named `nav` regions" and lists three, so all three are named.
- Assumption: "previous" and "next" follow the order of the tree, top to bottom, across groups (the design does not say).
- Assumption: the Markdown address of a page is its address without the trailing slash plus `.md` (the design's example "/docs/guides/daily-use.md").
- Assumption: "below 720px they may wrap only where the source is a command" (design text) is read as: a fenced block whose language word is `sh`, `bash`, `shell` or `console` wraps below 720 px, every other block scrolls sideways.
- Assumption: the Turkish accessible name of the heading anchor is "Bu bölüme bağlantı" (the design gives only the English name "Link to this section"); this task adds the row to the Copy table of `DESIGN-docs.md`.
- Assumption: heading ids already exist in the transform output (the page manifest holds `headings[]`); the anchor reuses them.
- Assumption: the new library modules are TypeScript under `src/lib/` as the existing ones (`src/lib/nav.ts`, `src/lib/meta.ts`; ADR 0001), where the earlier drafts of this work wrote `.mjs`.
- Browser checks follow ADR 0009: `node:test` files that drive Chromium through the `playwright` library against the built fixture site served by `scripts/serve-dist.mjs`, kept under `tests/browser/`. Waits are events of the page (`waitForFunction`) and Playwright's fake clock for the 1.8 second return of the copy button; no real sleep is foreseen.
- Expected scope (about 22 paths): `src/layouts/docs/DocsLayout.astro`, `src/components/docs/DocsTree.astro`, `src/components/docs/DocsOutline.astro`, `src/components/docs/DocsProvenance.astro`, `src/components/docs/DocsPageFoot.astro`, `src/lib/docs-nav.ts`, `src/lib/docs-enhance.ts` (wraps blocks and tables and adds anchors in the transform's HTML), `src/styles/docs.css`, `src/styles/tokens.css`, `src/components/marketing/Header.astro` (the empty search place), the synced page routes of TASK-052 under `src/pages/docs/` and `src/pages/tr/docs/`, `public/assets/docs.js`, `tests/docs-nav.test.mjs`, `tests/docs-enhance.test.mjs`, `tests/docs-js.test.mjs`, `tests/browser/docs-layout.mjs`, `tests/browser/docs-components.mjs`, `tests/browser/docs-js.mjs`, `tests/fixtures/docs/` (a page with a long table, code in two languages and a duplicated heading), `docs/design/DESIGN-docs.md` (the Turkish anchor name), and the two sibling tests below.

## Acceptance criteria

- AC-1: The fixture page "/docs/concepts/workflow/" is opened in a 1440 px wide window -> the header sits above three columns in this order from the left: the tree (256 px wide), the text column, the outline (216 px wide); the page is at most 1400 px wide and the column gap is 48 px; the text column is `33em` wide (561 px at its 17 px font size, 1 px tolerance) and its CSS reads `var(--measure)`, with no `75ch` and no `33em` literal in the docs CSS; the tree and the outline compute `position: sticky`, `top: 0` and their own vertical scroll; above 819 px a 1 px line in the `--rule` colour closes the tree on the right.
  Feasibility: playwright 1.65.1 (package.json) measures computed styles and boxes in Chromium.
- AC-2: The same page is opened in a 1000 px and then in a 390 px wide window -> at 1000 px two columns show (tree 240 px, text), the column gap is 36 px, the outline is a closed panel opened by the "On this page" button row above the text and the "Docs" button is not shown (the tree is open); at 390 px one column shows, `document.documentElement.scrollWidth` is at most 390, the button row for "Docs" and "On this page" exists with `aria-expanded="false"` on both buttons, and at 819 px and below the tree has no 1 px right line.
  Covers: NFR-6
- AC-3: A docs page is built in English and in Turkish -> the navigation and the page furniture follow the design:
  - the tree is titled "Documentation" ("Belgeler") with the groups "Docs home", "Skill catalogue", "Guides", "Concepts", "Skills (28)", "Reference" ("Belgeler ana sayfası", "Skill kataloğu", "Kılavuzlar", "Kavramlar", "Skill'ler (28)", "Başvuru"); the number in "Skills (28)" is the count of `skills/*/SKILL.md` entries of the lock (a fixture lock with 3 skills shows "Skills (3)"); the order of the pages is guides, concepts, skills;
  - the current page's link shows `aria-current="page"`, a 2 px `--accent` bar on its left edge, font weight 500 and the `--surface` ground;
  - the Turkish tree links the two Turkish guides to their "/tr/docs/guides/" addresses and shows every page that has no Turkish version as a link to the English page followed by the small tag `EN` (`lang="en"`), with 0 "/tr/" addresses for those pages;
  - under the H1 the provenance row reads "Taken from proofline v0.0.173" ("proofline v0.0.173 sürümünden alındı") from the tag of `sync/pin.json`, and with a fixture pin whose tag is null it reads the 7-character short commit instead; the page holds 0 strings of 40 hexadecimal characters and 0 blob ids in its visible text;
  - the page foot holds two text links, "Edit source" ("Kaynakta düzenle") to `https://github.com/furkansarikaya/proofline/edit/main/` plus the repository path of the file and "Markdown version" ("Markdown sürümü") to the page address with `.md` (the Turkish guide "/tr/docs/guides/gunluk-kullanim.md");
  - below the foot row two bordered links show the previous and the next page, each with the small label "Previous" ("Önceki") or "Next" ("Sonraki") over the page title and no arrow; the first page has no "Previous" link and the last page has no "Next" link;
  - the header holds an empty element with the attribute `data-search-slot` after the menu links and before the GitHub link, no search button is rendered, and the focus order of the header is brand, menu links, search place, GitHub, language, theme.
  Feasibility: `sync/pin.json` holds `commit` and `tag` (`v0.0.173` at the pin) and `sync/lock.json` lists `files[]` with `path` and `role`, so the tag, the short commit and the counts are read from the committed files, never typed.
  PRD ids: AC-13, AC-17
  Covers: FR-12, FR-17, NFR-6
- AC-4: A synced page of the fixture is built -> its content components follow the design:
  - a fenced code block sits in a box with the `--install-bg` ground and a 1 px `--rule` border, its `pre` has `tabindex="0"` and scrolls sideways, and a button named "Copy this code" ("Bu kodu kopyala") with the visible text "Copy" ("Kopyala") sits at its top right corner, 44 by 44 px with a `--rule` border on its left and bottom edges, while the block's computed right padding is at least 44 px; the text of the `code` element equals the fixture's source code text and does not include the button text; at 390 px a block with the language word `bash` wraps its lines and a block with the language word `json` scrolls sideways, at 1440 px neither wraps;
  - a GFM table of the fixture (more than 6 columns and 57 rows) sits inside a `div` with `role="region"`, `tabindex="0"` and the accessible name "Table, scrolls sideways" ("Tablo, yana kaydırılır"), the box has a 1 px border, the header row has the `--surface` ground and weight 500, each cell is at least 9ch and at most 14ch wide, and at 390 px the box scrolls sideways while the page does not (`scrollWidth` at most 390);
  - a heading of level 2, 3 or 4 is followed by a link `#` named "Link to this section" ("Bu bölüme bağlantı") whose `href` is the heading's id, visible on hover and on keyboard focus, and the heading text without the link equals the source heading text unedited; two headings with the same text get two different ids and both targets exist;
  - inline code has the `--code-bg` ground over `--bg`, the JetBrains Mono face at 0.88em and the `--ink` text colour, and the code inside a block does not get that ground;
  - `src/styles/tokens.css` holds `--install-bg`, `--code-bg` and `--measure` with the values of the Context in the light and the dark theme, and the contrast of `--ink` and of `--muted` on `--install-bg`, computed from the token values by the WCAG formula, is 15.75 and 14.36 for ink (light, dark) and 5.62 and 6.56 for muted (light, dark) at two decimals, all at least 4.5.
  Covers: NFR-6
- AC-5: A docs page is opened at 390 px and at 1440 px, once with scripts disabled and once with `docs.js` running -> it reads and works by keyboard:
  - with scripts disabled the tree, the outline and the text are all visible in the document order skip link, header, tree, outline, text; the menu buttons, the copy buttons, the search place and the theme button are not visible; the system colour theme applies by CSS; the code stays selectable, the code block and table boxes stay keyboard focusable and scroll, and the heading anchors work;
  - the first focusable element is the skip link "Skip to the text" ("Metne geç") that leads to the `main` element; the page has one `header`, one `main`, three `nav` elements each with an accessible name (site menu, "Documentation", "On this page"), exactly one H1, and `lang` of the page is `en` or `tr` by its address;
  - the skip link, a tree link, an outline link, the "Docs" button, a page-foot link, a code block, the table box and a heading anchor, focused with the keyboard, each show a 2 px `--accent` focus ring with a 3 px offset; the "Docs" and "On this page" buttons and both page-foot links are at least 44 px high, and tree and outline rows are at least 32 px high;
  - the docs CSS holds 0 `transition` and 0 `animation` properties, and `scroll-behavior` computes to `auto` with reduced motion asked.
  Covers: NFR-6
- AC-6: `public/assets/docs.js` is loaded by a built docs page (the English workflow page and the Turkish guide) -> the file is at most 4096 bytes uncompressed and the page's head holds exactly one `script` element with `src="/assets/docs.js"`, no `async`, no `defer` and no inline body, while the body holds no script element and the page holds no `controls.js` reference; the script text holds 0 uses of `document.cookie`, `fetch`, `XMLHttpRequest`, `sendBeacon` and `eval` and calls `localStorage` only with the key `theme`; and it does what the design says:
  - theme: with `localStorage.theme` set to `dark` while the system asks for light the root element carries `data-theme="dark"` when `DOMContentLoaded` fires, and with nothing saved it carries no `data-theme`; pressing the theme button on a light page sets `data-theme="dark"` and `localStorage.theme` to `dark` and makes the button's accessible name "Theme: dark. Switch to light" ("Tema: koyu. Açık temaya geç"); with nothing saved and the system setting changed, the name follows the new setting;
  - copy: with the clipboard permission granted a copy button puts the text of its block's `code` element on the clipboard, a polite live region (`role="status"`) says "Copied" ("Kopyalandı"), the button shows a check mark, and after 1.8 seconds of the fake clock the check mark and the message are gone; with the clipboard refused the text of the block is selected and the live region says "Could not copy; the code is selected, copy it by hand" ("Kopyalanamadı; kod seçildi, elle kopyala");
  - menus: at 390 px the "Docs" and "On this page" buttons each toggle `aria-expanded` between `false` and `true` and open or close their panel (the tree at most 70vh and scrolling; the outline), and the panel stays in the focus order;
  - outline: when a different heading of the fixture reaches the top quarter of the window at 1440 px, its outline link carries `aria-current="true"` and no other link does, and a third-level heading marks its own link;
  - shortcuts: on a page whose header holds a search button the keys "/" (outside a field), Control+K and Meta+K press it each time and "/" typed in an input or textarea does nothing; on a page with no search button the keys do nothing and the browser default is not prevented;
  - the script throws no error on a page that has no outline, no copy button or no search button.
  Feasibility: playwright 1.65.1 (package.json) offers the fake clock (`page.clock`) and `context.grantPermissions` in Chromium; only Chromium is tested.
  PRD ids: AC-17
  Covers: NFR-1, NFR-5, NFR-6

## Out of scope

- The stale notice of the Turkish guides, the routes, titles and Markdown copies of the synced pages (TASK-052); this layout only keeps the place above the H1 for the notice.
- The docs home, the skill catalogue and the skill page (TASK-054).
- The search button, the Pagefind panel, `Esc` inside it and the search script (TASK-057); this task leaves the empty place and answers the shortcut by pressing the button when there is one.
- The copy button of the install command on the four site pages and `controls.js` (TASK-005, done).
- Syntax highlighting (ADR 0003: not in version 1), transform rules, sanitising and the link map.
- A CI gate that counts the scripts of every built page or the bytes of `docs.js`; this task tests its own pages and file.
- Breadcrumbs beyond the provenance row, and any analytics, counting or storage other than the theme key.
- Marketing pages and their layout; any change to the header controls of TASK-005 besides the empty search place.

## Constraints

- "/docs/design/DESIGN-docs.md" is the contract: the text column is `33em`, never `75ch`; hairlines separate sections and rows, square corners, no shadow, no gradient, no cards ("Layout rules", "Page structure").
- ADR 0006: no inline style, no inline script body and no `style=` attribute in pages; a docs page carries `docs.js` and the search script only ("/docs/design/DESIGN.md", header rule 9), so `controls.js` is not loaded there; `docs.js` is same-origin, synchronous in the head, reads no cookie and makes no request.
- Size limit 4096 bytes for `docs.js` ("/docs/design/DESIGN-docs.md", "Scripts (CI, ADR 0008)"); it does for the theme what `controls.js` does, so the theme behaviour of "/docs/design/DESIGN.md" rule 2 is the contract (a saved choice wins; with none the page follows the system, also when it changes). Plain browser JavaScript, no dependency, no build step for the file.
- Colours come from the tokens (`--bg`, `--surface`, `--rule`, `--accent`, `--ink`, `--muted`, and the three added here); no colour literal in the docs CSS outside `var(--token)`; the three new tokens are the only additions to `tokens.css`.
- No new dependency in `package.json`.
- The surface has no motion, so no reduced-motion work is needed beyond AC-5 ("/docs/design/DESIGN-docs.md", "States").
- Turkish text follows "/docs/design/DESIGN-docs.md" section "Copy": technical terms and proofline's own names stay English.
- Browser tests need Chromium and are not part of `npm test` (ADR 0009).

## Risks

- The tree lists about 50 pages; a slow sticky tree on a phone is not measured here (the phone tree is a menu panel of at most 70vh).
- TASK-052 is the sibling that owns the stale notice; if it ships the note inside the Base layout, moving the pages to this layout can drop the note, and the place above the H1 is the agreed contact point.
- The header component is shared with every page; adding the empty search place must leave the header of the four site pages visually unchanged, and the header test of TASK-005 must still pass.
- The "Skills (28)" count is read from the lock; only the fixture lock with 3 skills proves the count is not typed.
- The hooks of the layout, the components and the script are read by name across these three parts; a renamed id silently turns a button into a dead button, so the browser test presses the real buttons of the built fixture page.
- 4096 bytes leave about 1290 bytes over the sample's 2806; the search wiring of TASK-057 must fit in what remains or use its own script.
- A synced document may hold a table wider than the box can show and a fence with no language word (a command block with none scrolls instead of wrapping); `IntersectionObserver` may leave the previous outline link marked for very short sections near the page end; a clipboard permission prompt differs between browsers, only Chromium is tested.
- The inline code ground contrast is not measured by the design ("/docs/design/DESIGN-docs.md", "Gaps"); the text colour stays `--ink`.

## Sibling tests

- `tests/design.test.mjs`: "tokens.css holds the 10 DESIGN.md tokens with equal light and dark colours" and "tokens.css switches light and dark by data-theme and by system setting" assert that every token rule holds exactly the 10 DESIGN.md tokens (`deepEqual` with `TOKENS`); the three added tokens break both, so the expected key set is extended.
- `tests/agents-page.test.mjs`: "agents page: the command blocks and the limit use the existing classes and the page links no stylesheet of its own" asserts that `src/styles` holds exactly the seven known sheets (`KNOWN_SHEETS`); `docs.css` is an eighth.
- `tests/header-footer.test.mjs`: "header order on English and Turkish pages" pins the header's controls in order (`header a[href], header button`: brand, menu, GitHub, language, theme); the empty search place is neither a link nor a button, so it should pass unchanged and is listed because `Header.astro` changes.

## Pre-existing defects

none

## Suggested class

STANDARD - confined to the docs surface: one layout, three small components and one script on the existing marketing layout, no new integration, no persistence beyond the theme key, no security boundary changed (COMPLEX considered: several modules, but no new public contract)

## Verification commands

- `npm ci`
- `npm test`
- `npm run build`
- `npm run check:determinism`
- `npm run check:links`
- `npm run test:axe`
- `npm run test:browser`
