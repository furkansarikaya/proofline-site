# Task: TASK-055 - Trust page in English and Turkish

---
origin: prd:site
type: feature
size: M
depends_on:
  - TASK-052
prd: site

---

## Goal

A team lead who wonders "why can I trust it" opens `/trust/` or `/tr/guven/`, one click from the home page, sees a case of a script blocking a claim with no proof taken from the proof page before the word "evidence" is used, reads the pinned version and the date of the figures generated from that page, and finds the limits stated in one sentence with the links to the proof and limits pages.

## Context

Source: the product owner's split of the PRD `site` (2026-11-20), regrouped as TASK-055. PRD ids: FR-7, US-3 (AC-6, AC-7, AC-8), AC-12 (trust page), N-1 and N-2 (notes of the promotional design step).

- Design: `/docs/design/DESIGN-marketing.md` sections "Visitor mode" (the trust page is persuade, kept calm, no showpiece), "Limits and trust statement (R-6)", "Real output as the visual material" (rule R-5: quoted English text carries `lang="en"`), "Copy rules" and "Gaps" (the trust page is not drawn there: it follows these rules and is specified by its task); `/docs/design/DESIGN.md` sections "Typography" and "Spacing". Approved sample: `/docs/design/references/direction-c/` with `c-quiet-instrument-v2-en.html` and `c-quiet-instrument-v2-tr.html` (the limits paragraph and the quoted-text treatment); the menu words "Trust" and "Güven" are in it. A look reference, not code to copy one to one; where the sample and the design document differ, the design document wins.
- ADRs: `/docs/adr/0002-addresses-languages-hreflang-and-titles.md` (addresses `/trust/` and `/tr/guven/`; `/docs/proof/` and `/docs/limits/` are English-only pages; titles), `/docs/adr/0003-document-sync-pin-lock-and-sync-workflow.md` (pin facts; a missing sentence, figure or heading fails the build naming page and pattern), `/docs/adr/0006-privacy-headers-csp-and-referrer.md`, `/docs/adr/0011-translation-index-pairs-are-index-entries.md` (a pair is registered only when both pages are built).
- Today: TASK-052 publishes `docs/proof.md` at `/docs/proof/` and `docs/limits.md` at `/docs/limits/`. The pin facts come from `scripts/lib/pin-facts.mjs` (`readPinFacts`: `version`, `figures_date`, `does_not_prove_id`, `not_proven_sentence`; the id is that of the "does not prove" heading, "What this does not prove" at the candidate pin). The limits component `src/components/marketing/Limits.astro` exists (TASK-019) and is reused here. `src/lib/nav.ts` already holds the `MENU` entry `/trust/` and `/tr/guven/` with the labels "Trust" and "Güven"; `menu()` lists an entry only when its pair is registered in `src/lib/translations.ts`.
- Proof page at the pin (the cached archive of `sync/pin.json`, `docs/proof.md`): it holds records of hooks and scripts that block a change, for example the record of A293 ("review and security roles never push", a tripwire in the runtime hook and the pre-push hook) and the pull request row of #302 (a deny is blocked with or without `.agents/config.yaml`). The case to quote is chosen by the plan from the proof page at the real pin (v0.0.173), where the text may differ.
- Assumption: the case is a sentence quoted unedited from the synced proof page with a link to that page, read by a pattern at build time; the build fails naming `/trust/` and the pattern when the sentence is not found. The case itself contains no "evidence"; the word, if used, comes after the case.
- Assumption: the R-6 sentence replaces the stand-alone README sentence "not yet proven on real projects" on the page (PRD note N-1 forbids showing that sentence alone); the build still reads the README sentence from the pin facts and fails when it is missing, so the limit stays tied to the pin.
- Assumption: this task registers the pair `{ en: '/trust/', tr: '/tr/guven/' }` in the translation index, which makes the "Trust" ("Güven") entry appear in the header menu of every page, adds both addresses to the sitemap and makes the existing tests listed under Sibling tests change.
- Assumption: the version and date are shown in one sentence whose wording the plan chooses (for example "Figures from proofline 0.0.173, taken on 2026-11-19", the values of the candidate pin); only the values are fixed.
- Expected scope (about 16 paths): `src/content/pages/en/trust.md` and `src/content/pages/tr/guven.md`, `src/pages/trust/index.astro`, `src/pages/tr/guven/index.astro`, `src/components/marketing/EnforcedCase.astro`, `src/components/marketing/Limits.astro` (reuse; change only if the page needs another prop), `src/lib/trust.ts` (reads the case and the facts), `src/lib/translations.ts` (the pair), `src/styles/trust.css`, `tests/trust.test.mjs`, `tests/fixtures/trust/`, and the three sibling test files below.

## Acceptance criteria

- AC-1: `/trust/` and `/tr/guven/` are built -> the html element carries `lang="en"` and `lang="tr"`, each has one H1 ("Trust", "Güven"), the title is the page title plus the suffix of ADR 0002 point 5, the title, `og:title` and every heading hold neither "evidence" nor "kanıt" (case-insensitive, also as part of a word), and `/tr/guven/` shows Turkish prose with `lang="en"` only on the quoted case, product names and links to English-only pages.
  Satisfies: AC-10, AC-12, AC-13.
  Covers: FR-16, FR-17
- AC-2: The header menu of the built home page `/` and of `/tr/` is followed once -> it leads to `/trust/` and `/tr/guven/` in 1 click; the two trust pages list each other as `hreflang` alternates with `x-default` to `/trust/`, the language link of the header leads from one to the other, the Turkish content file records the hash of the English one, and `npm run check:links` reports 0 broken internal links on the trust pages.
  Satisfies: AC-6.
  Covers: FR-7, FR-17
- AC-3: Each trust page is read in document order -> a quoted case from the proof page (an element with `lang="en"`, the sentence unedited, a link to `/docs/proof/`, and on the Turkish page a Turkish line saying it is quoted from the English source) comes before the first match of `/evidence/i` (English) or of `kan[ıi]t` after Turkish lower-casing (Turkish), or the word does not occur at all; with the fixture archive's proof page changed so that the sentence of the case is gone, `npm run build` exits non-zero and the message names `/trust/` and the pattern, and with a changed sentence the page shows the changed text.
  Satisfies: AC-7.
  Covers: FR-7, NFR-4
- AC-4: Each trust page is read -> it shows the pinned `version` and `figures_date` of the pin facts in one sentence (a fixture with another version and date shows the other values), the content files hold neither the version nor the date as text, and it links to `/docs/proof/#` followed by the `does_not_prove_id` of the pin facts, a fragment that exists as an id in the built proof page; with a fixture archive that lacks the `does_not_prove_id`, the version, the figures date or the README not-yet-proven sentence in turn, `npm run build` exits non-zero each time and names the trust page and the missing pattern.
  Feasibility: `readPinFacts` in `scripts/lib/pin-facts.mjs` returns `version`, `figures_date`, `does_not_prove_id` and `not_proven_sentence` (lines 99 and 210 to 213), the pin being `sync/pin.json` (tag `v0.0.173`).
  Satisfies: AC-8.
  Covers: FR-7, NFR-4
- AC-5: The limits statement of each trust page is read -> it is the sentence of rule R-6 in the page's language exactly as written in `/docs/design/DESIGN-marketing.md` ("site repository" linked to `https://github.com/furkansarikaya/proofline-site`, "README, Status" linked to the README at the pinned commit), the phrase "not yet proven on real projects" does not stand alone on the page, each page links to `/docs/proof/` and `/docs/limits/` (the Turkish page with link texts that say the pages are in English) and both targets exist in the build output, and the built pages hold no count of tasks, pull requests or CI runs (no numeral next to the words task, pull request or run in either language).
  Feasibility: the README at the pinned commit is read from the cached archive named by `sync/pin.json` (commit `b6d7f0ffc0e4177bbcbf8b135f1bc607b94823dd`); the R-6 text is in `/docs/design/DESIGN-marketing.md`.
  Satisfies: AC-6, N-1, N-2.
  Covers: FR-7

## Out of scope

- The synced proof and limits pages themselves (TASK-052) and their docs layout (TASK-053).
- The pin facts extraction and its failure messages (`scripts/lib/pin-facts.mjs`, TASK-010, done); this task uses them and adds the case pattern.
- The home page and its limits section (TASK-019, done).
- A check script that reads every page title of the site; the title rule of AC-1 is tested for the two trust pages only.
- A count of tasks, pull requests or CI runs read from the site repository (PRD N-2 allows it only with a read date; the first version states none).
- Any reading of visitor behaviour or traffic, and any judging of whether the page convinces a reader; the plan chooses the case and the reviewer reads it.

## Sibling tests

Existing tests that pin the output this task changes (registering the trust pair adds a fifth menu entry, a header link on every page and two sitemap addresses):

- `tests/contact.test.mjs`: `MENU_HREFS` and `MENU_LABELS` (lines 57 to 64) and the assertions "four entries" and "the real pairs give the four entries" (lines 1777 and 1796) pin a four-entry menu without Trust.
- `tests/header-footer.test.mjs`: the header order and the menu entries of the built pages (lines 206 to 210 and 237) pin four entries without Trust.
- `tests/indexing.test.mjs`: the sitemap assertion at line 465 lists exactly the eight pages of the four pairs, without `/trust/` and `/tr/guven/`.

## Constraints

- All pin-derived text comes from the pin facts or from the synced proof page, never typed (PRD FR-7, NFR-4, N-2).
- The R-6 sentence is used word for word in both languages (`/docs/design/DESIGN-marketing.md`, "Limits and trust statement (R-6)").
- Turkish prose follows "Copy rules"; the quoted case stays English with `lang="en"`.
- No new dependency; no inline style or script (ADR 0006).
- The translation pair is an index entry registered with its two built pages (ADR 0011).

## Risks

- The proof page is rewritten at every upstream version; the pattern of the case can stop matching and keep the build red until the plan's pattern or the quoted case is changed.
- The quoted case is English on a Turkish page (AC-1 exempts quotes from a synced page, so this is allowed), which a Turkish reader may find less convincing.
- A team lead who reads only the first screen of this page sees the case, not the limits; the order (case, figures, limits) follows the PRD.
- Registering the pair changes the header of every built page, so the three sibling tests above fail until they are updated in the same change.

## Pre-existing defects

none

## Suggested class

STANDARD - two content pages on the existing layout that read the pin facts and one existing component, no new integration, persistence or security boundary (COMPLEX considered: two modules, but the pin facts reader and the limits component already exist)

## Verification commands

- `npm ci`
- `npm test`
- `npm run build`
- `npm run check:determinism`
- `npm run check:links`
- `npm run test:axe`
