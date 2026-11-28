# Task: TASK-054 - Docs home, skill catalogue and skill page

---
origin: prd:site
type: feature
size: L
depends_on:
  - TASK-052
  - TASK-053
prd: site
---

## Goal

A reader finds every documentation page from "/docs/" (English) or "/tr/docs/" (Turkish) without a script, scans the skills in a catalogue of one row per skill, and reads one skill on a page that opens with its description, its one rule, its role and its version.

## Context

Source: the product owner's split of the PRD `site` (2026-11-20). PRD ids: FR-9 (page-source map and the query-to-page map), FR-10 (one page per skill, one per concept), FR-17 (English-only pages seen from Turkish), AC-11 (docs part), US-5.

- Size L: two index pages, a catalogue page, a skill page head and a folded block, a metadata extractor over 28 sources, and the registration of the docs pair, about 16 paths.
- Design: "/docs/design/DESIGN-docs.md" sections "Layout rules" (bullets "Skill page" and "Catalogue"), "Typography use" (rows "Skill description", "Skill names"), "Provenance (every page)", "Copy" (rows "Shared rules", "Role, Version"), "States" (rows "Page without script", "English-only page seen from Turkish") and "Gaps" (the docs home is not drawn: its rules are written there). Approved samples: "/docs/design/references/docs-surface/en-skills.html" (catalogue), "/docs/design/references/docs-surface/en-skill-tdd-proof.html" (skill page with the folded "Shared rules") and "/docs/design/references/docs-surface/tr-guide-gunluk-kullanim.html" (Turkish tree with `EN` tags); "/docs/design/DESIGN.md" section "Typography". A look reference, not code to copy one to one; where a sample and the design document differ, the design document wins.
- ADRs: "/docs/adr/0002-addresses-languages-hreflang-and-titles.md" (address table; points 5 and 8: titles of site-written pages, the docs index lists every page grouped and works without script, the Turkish index lists the two Turkish guides and then a labelled list of English pages, each link text saying the page is in English), "/docs/adr/0003-document-sync-pin-lock-and-sync-workflow.md" (counts come from the lock; "/llms.txt"), "/docs/adr/0006-privacy-headers-csp-and-referrer.md" (no inline script, no inline style), "/docs/adr/0011-translation-index-pairs-are-index-entries.md" (point 1: the docs index is a site-written pair, an entry of `PAIRS` in `src/lib/translations.ts`, and every page task appends its own entry).
- Today: TASK-052 builds the skill pages, the concept pages, the guides, proof and limits as routes and holds the skills index data (`{name, description, address}` sorted by name); TASK-053 gives them the docs layout (tree, outline, provenance row, page foot), the content components and `docs.js`. This task builds the two index pages, the catalogue page and the skill page head and folded block on top of them. `src/lib/translations.ts` holds no docs pair yet, so the header menu, the home page links, the not-found page links and the `hreflang` set of the docs index are all absent today.
- Skill source facts at the pin (`b6d7f0ff`, v0.0.173; `sync/lock.json` lists 28 `skills/*/SKILL.md` entries, 13 `docs/concepts/*.md` and 7 `docs/guides/` files of which 2 are Turkish): each `skills/*/SKILL.md` has front matter `description` and `metadata.version`; the body starts with a heading, then usually a paragraph `One rule: **...**` (`skills/test-trust/SKILL.md` has none), usually a line `Role: ...` (for example `Role: Implementer. Output: ...`), and ends with the section `## Shared rules (proofline)`.
- Assumption: "the first sentence" of a description is the text up to and including its first full stop followed by a space or the end.
- Assumption: "the first words of the `Role:` line" are the text after `Role:` up to the first full stop, opening bracket, comma or semicolon, trimmed (`Implementer`, `Data Architect`, `Security Reviewer`).
- Assumption: the "Shared rules" block is the section from the heading `## Shared rules (proofline)` to the end of the document or the next heading of level 2.
- Assumption: the one sentence of the docs home that says what the documents are is written by the plan in both languages from the README sentence "A deterministic engineering team for coding agents" and the page types (guides, concepts, proof, limits, skills); the design gives no wording, and the sentence states no install time (the install-time guard of `npm run build` reads the docs indexes as site-written pages, `scripts/lib/guards.mjs`).
- Assumption: a skill whose `description` is missing fails the build naming the skill (the design lists a description in every row; ADR 0003 fails the build on missing source data).
- Assumption: the docs pair is appended to `PAIRS` in `src/lib/translations.ts` by this task, because the docs index is the page that exists at both addresses (ADR 0011 point 1); the earlier drafts of this work did not say so.
- Assumption: the new library module is TypeScript under `src/lib/` as the existing ones (ADR 0001), where the earlier drafts wrote `.mjs`.
- Expected scope (about 16 paths): `src/pages/docs/index.astro`, `src/pages/tr/docs/index.astro`, `src/pages/docs/skills/index.astro`, `src/pages/docs/skills/` (the skill page route of TASK-052, edited), `src/components/docs/SkillCatalogue.astro`, `src/components/docs/SkillHead.astro`, `src/components/docs/SharedRules.astro`, `src/lib/skill-meta.ts` (description sentence, rule line, role words, version), `src/lib/translations.ts` (the docs pair), `src/styles/docs.css`, `tests/skill-meta.test.mjs`, `tests/docs-pages.test.mjs`, `tests/browser/docs-pages.mjs`, `tests/fixtures/docs/`, and the sibling tests below.

## Acceptance criteria

- AC-1: "/docs/" is built -> its title is "Documentation | proofline: a deterministic engineering team for Claude Code and Codex" (the page title is 13 characters), its text column holds one sentence about what the documents are, a link to "/llms.txt", and then four groups with the ids `guides`, `concepts`, `reference` (proof and limits) and `skills`, each a plain list of links; and
  - built from a fixture lock with 2 guides, 3 concepts and 4 skills, the lists hold 2, 3 and 4 links plus the proof and limits links, every link leads to a built page, and the same build from the real fixture archive holds the counts of that archive (the numbers are typed nowhere in the source);
  - opened with scripts disabled, every list is visible, every link works and no search button is shown;
  - the pages "/docs/guides/daily-use/", "/docs/concepts/workflow/", "/docs/concepts/roles/", "/docs/concepts/gates/", "/docs/concepts/evidence/", "/docs/concepts/testing/", "/docs/skills/" and "/tr/docs/guides/gunluk-kullanim/" each exist in the build output, and "/docs/" shows a link to each of them ("/tr/docs/" shows the link to the Turkish guide).
  Feasibility: `sync/lock.json` lists `files[]` with `path` and `role`, which gives 28 skills, 13 concepts and 7 guide files (2 of them Turkish) at the pin, so every count on the page is derivable from the committed lock.
  PRD ids: AC-10, AC-41, AC-11, US-5
  Covers: FR-9, FR-10
- AC-2: "/tr/docs/" is built -> its title is "Belgeler | proofline: Claude Code ve Codex için deterministik bir mühendislik ekibi", it lists first the two Turkish guides with links to "/tr/docs/guides/gunluk-kullanim/" and "/tr/docs/guides/prompt-katalogu/", and then a list under a heading that contains the word "İngilizce", holding every English-only page as a link to its English page followed by the tag `EN` (`lang="en"`) and an item text that contains "İngilizce"; the text column holds 0 links to a "/tr/" address other than "/tr/", "/tr/docs/" and the two Turkish guides, the page carries `lang="tr"`, and each English link text sits in an element with `lang="en"`.
  PRD ids: AC-13, AC-12
  Covers: FR-17
- AC-3: The pair `{ en: '/docs/', tr: '/tr/docs/' }` is appended to `PAIRS` -> the built site shows it where the registered pairs decide: the header menu of the built pages lists "Docs" ("Belgeler") with "/docs/" ("/tr/docs/") after "Get started" and before every later entry; the two built home pages hold the links "/docs/#concepts" and "/docs/skills/" and both targets exist in the build (the `concepts` group id of AC-1 and the catalogue of AC-4); the not-found page links the docs index in both languages after its home link; and "/docs/" and "/tr/docs/" list each other as `hreflang` alternates `en`, `tr` and `x-default` (to "/docs/").
  Feasibility: ADR 0011 point 1 and `src/lib/translations.ts` (`PAIRS`, `createIndex`) make the registration one entry; `src/lib/nav.ts` `menu()` lists an entry exactly when its pair is registered, so the menu and the other links follow without further code.
- AC-4: "/docs/skills/" is built -> its title is "Skill catalogue | proofline: a deterministic engineering team for Claude Code and Codex", the page holds one definition list with one row per skill of the lock (28 at the pin), each row has the skill name in the monospace face as a link to its page and the first sentence of its description, and the page has no group headings, no card and no icon; measured at 1440 px the name column is between 150 and 200 px wide with a hairline between rows, and at 390 px each row is one column (name over sentence).
  Feasibility: playwright 1.65.1 (package.json) measures the column widths in Chromium.
  Covers: FR-10
- AC-5: The skill pages of `tdd-proof`, `test-trust` and a fixture skill with no `Role:` line are built -> the `tdd-proof` page's H1 is `tdd-proof` and the page holds exactly one H1 (the heading at the start of the source is that H1, not a second one), then the first sentence of the description at 19 px, then the line "One rule: a test that never failed for the right reason proves nothing." in `--muted` with the rule itself in weight 500, then a row of two label-over-value pairs "Role" "Implementer" and "Version" "0.0.173", between hairlines; the `test-trust` page shows no rule line; the fixture skill shows the Role and Version row with the Version only; the `Role:` sentence of any skill is not repeated in the body and the body text after it is unchanged; and a fixture skill without `description` makes `npm run build` exit with a non-zero code and a message that names the skill.
  Feasibility: the pinned sources at `.cache/sync/b6d7f0ffc0e4177bbcbf8b135f1bc607b94823dd/skills/` hold front matter `description` and `metadata.version: "0.0.173"` for `tdd-proof`, and `One rule: **...**` and `Role: Implementer. Output: ...` lines; `test-trust` holds no `One rule:` line.
  Covers: FR-10
- AC-6: A skill page is built -> the section from `## Shared rules (proofline)` is a native `details` element closed by default, its summary reads "Shared rules" with the note "The same in every skill", the section keeps its id, and the outline holds a link to that id; opened with the keyboard (Enter on the summary) with scripts disabled, it opens and shows the rules, and the summary shows a 2 px `--accent` focus ring with a 3 px offset.
  Covers: NFR-6

## Out of scope

- The docs layout, tree, outline and page foot, the content components and `docs.js` (TASK-053); the search panel (TASK-057).
- Page routes, titles of synced pages and the sync (TASK-052); the transform and its safety rules (done).
- The pages of the queries "Claude Code and Codex" and "AI code review with evidence" that are site pages (the done Claude Code and Codex page and the trust page, TASK-055).
- Turkish skill pages (none exist: FR-17) and grouping the catalogue by role (the sources' role lines are not uniform).
- "/docs/guides/" and "/docs/concepts/" index pages (ADR 0002: none exist).

## Constraints

- ADR 0002 point 5: titles of site-written pages are the page title (at most 40 characters) plus ` | proofline: ` and the phrase; "Documentation" and "Skill catalogue" contain neither "evidence" nor "kanıt".
- The pages work without a script; no inline script, no inline style (ADR 0006).
- Counts are read from the lock (ADR 0003), never typed.
- The skill page head is built from front matter and the source body; no source text is edited or translated ("/docs/design/DESIGN-docs.md", "Copy").
- Expected test exception: none for markup and text; the measured sizes (19 px, 150 to 200 px name column) are asserted in Chromium under `tests/browser/` (ADR 0009). Visual likeness to the samples is left to review.
- No new dependency.

## Risks

- The sentence and role rules are text heuristics over 28 sources; a skill whose description starts with an abbreviation ends its first sentence early. The test runs over the real 28 skills of the fixture archive and prints each cut sentence so a reviewer can read them.
- The "Shared rules" block is detected by heading text; an upstream rename of the heading puts the block back in the open body and leaves the skill page long but correct.
- TASK-052 already owns the skill routes; editing the route file here can conflict with it if both are open at once (the dependency order prevents it).
- The wording of the docs home sentence is not designed; a reviewer must read it in both languages.
- Registering the docs pair changes the header of every page and the 404 page; the three sibling tests below pin the old output and must be updated in the same change.

## Sibling tests

- `tests/not-found.test.mjs`: the test of the not-found links asserts `notFoundLinks(PAIRS)` and `notFoundLinks()` equal `homeOnly` ("the real pairs hold no docs pair"); with the docs pair registered they return home and docs.
- `tests/contact.test.mjs`: the contact pair test asserts `PAIRS.at(-1)` is the contact pair ("the pair is appended last"); the docs pair is appended after it or the assertion is rewritten to "last of the site pages".
- `tests/header-footer.test.mjs`: `menu('en')` and `menu('tr')` with the real pairs are asserted to give Home, Get started, Claude Code and Codex and Contact (`[MENU_EN[0], MENU_EN[1], MENU_EN[4], MENU_EN[5]]`), and the built-page header test repeats that list; both gain the Docs entry.

## Pre-existing defects

none

## Suggested class

STANDARD - pages on the existing docs layout plus one text-extraction module and one pair entry; no new integration, persistence or security boundary (COMPLEX considered: several modules, but no new public contract beyond the address table of ADR 0002)

## Verification commands

- `npm ci`
- `npm test`
- `npm run build`
- `npm run check:determinism`
- `npm run check:links`
- `npm run test:axe`
- `npm run test:browser`
