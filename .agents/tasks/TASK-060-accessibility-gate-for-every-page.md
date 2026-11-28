# Task: TASK-060 - Accessibility gate for every page

---
origin: prd:site
type: feature
size: M
depends_on:
  - TASK-054
  - TASK-055
prd: site

---

## Goal

The axe run gates every page written for the site, in both languages, against WCAG 2.2 level AA, and reports without failing on the docs pages whose content the site does not control, so a page added to the site cannot reach `main` without being scanned.

## Context

Source: the product owner's split of the PRD `site` (2026-11-20), carried over from the earlier task TASK-031, plus an item of the owner's list from Proofline's report #338: new pages are added to `tests/axe.mjs`. PRD id: NFR-6.

- ADRs: `/docs/adr/0008-ci-checks-budgets-and-workflow-permissions.md` point 5 (tags, gate pages, report-only pages), `/docs/adr/0009-browser-checks-with-the-playwright-library-under-node-test.md`, `/docs/adr/0004-static-search-with-pagefind.md` (the search widget is covered by the report-only run on `/docs/`).
- Design: `/docs/design/DESIGN.md` ("Header controls (rules)": 44 by 44 targets, focus ring) is the standard the pages are built to; no new UI is built in this task.
- Today: `tests/axe.mjs` runs `@axe-core/playwright` 4.14.0 (axe-core 4.14.1, which holds the rule `target-size` with the tag `wcag22aa`) through `scripts/serve-dist.mjs` with one test, 'axe finds 0 violations on / and /tr/ and fails on a page with a known violation'; the tag list `TAGS` already has `wcag22aa`; the command is `npm run test:axe` (`node --test tests/axe.mjs`) and the CI step `axe` runs it. `src/pages/` holds today `/`, `/tr/`, `/get-started/`, `/tr/baslarken/`, `/claude-code-and-codex/`, `/tr/claude-code-ve-codex/`, `/contact/`, `/tr/iletisim/` and the 404 page; TASK-054 adds `/docs/`, `/tr/docs/` and the skill catalogue, TASK-055 adds `/trust/` and `/tr/guven/`, and the synced guide pages come from earlier tasks of the plan.
- Gate pages (10): `/`, `/tr/`, `/get-started/`, `/tr/baslarken/`, `/claude-code-and-codex/`, `/tr/claude-code-ve-codex/`, `/contact/`, `/tr/iletisim/`, `/trust/`, `/tr/guven/`. Report-only pages (6): `/docs/guides/daily-use/`, `/tr/docs/guides/gunluk-kullanim/`, `/docs/`, `/tr/docs/`, `/docs/skills/`, `/docs/skills/tdd-proof/`.
- Expected scope: `tests/axe.mjs`, `tests/fixtures/axe/` (new, fixture pages). 2 paths.
- Assumption: the contact pages join the gate: they are pages written for the site and are not scanned today.
- Assumption: the 404 page is not scanned (it answers status 404 at an unknown address, and a gate page must answer 200).
- Assumption: a violation that the first run finds on a page that was never scanned is fixed in that page's own files within this task, because a red gate cannot be merged.

## Acceptance criteria

- AC-1: `npm run test:axe` scans each of the 10 gate pages with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa` -> it fails when any page has a violation and prints the page address, the rule id, the impact and the element targets of each violation; it fails naming the address when a gate page answers a status other than 200, and it fails when fewer than 10 gate pages were scanned.
  Covers: NFR-6
- AC-2: A fixture page whose only fault is a button of 10 by 10 pixels (rule `target-size`, tag `wcag22aa`) is scanned -> the run reports that violation, which proves the `wcag22aa` tag is in force; the fixture page with a missing image alternative still reports `image-alt`.
  Covers: NFR-6
- AC-3: `npm run test:axe` scans the 6 report-only pages with the same tags -> each page prints one line `report-only {address}: N violations` followed by one line per violation (rule id, impact, targets) and the test passes even when N is greater than 0; it fails naming the address when a report-only page answers a status other than 200, and when fewer than 6 report-only pages were scanned.
  Covers: NFR-6
- AC-4: The run ends -> it prints a summary with the number of gate pages scanned (10), the number of gate violations, the number of report-only pages scanned (6) and the number of report-only violations.
  Covers: NFR-6

## Sibling tests

- `tests/axe.mjs`: its one test scans only `/` and `/tr/`; the page list and the test name change.
- `tests/site.test.mjs`: pins that `tests/axe.mjs` uses `makeTempDir('proofline-axe-')` (line 634), the sweep of its temporary directories (lines 683 to 694), the CI step `axe` running `npm run test:axe` (line 781) and the script body `node --test tests/axe.mjs` (line 801); these stay true.

## Out of scope

- Fixing violations found on the report-only pages (the owner files them in the proofline repository by hand, NFR-6) and on pages that a later task builds.
- The owner's manual keyboard pass over the gate pages (the release task TASK-062).
- The search widget's own keyboard pass; `/docs/` stays report-only (ADR 0004).
- Any change to `.github/workflows/ci.yml` (the step `axe` already runs `npm run test:axe`) and any new check script.

## Constraints

- ADR 0008 point 5: the tag list and the split between gate and report-only pages are fixed; `@axe-core/playwright` stays at 4.14.0 and `playwright` at 1.65.1 (exact versions, ADR 0001).
- ADR 0009: no `@playwright/test`; the file stays `tests/axe.mjs` and the command `npm run test:axe`.
- The PRD wording is kept: an automated checker finds part of the issues (ADR 0008 point 5).

## Risks

- axe finds only part of the WCAG issues (ADR 0008: about 57%), so a green run is not proof of conformance.
- The contact, get-started and Claude Code and Codex pages were never scanned; a violation on one of them turns the gate red at the first run (see the third assumption).
- Report-only findings can pile up unseen; the summary line of AC-4 keeps the count visible in the CI log.

## Pre-existing defects

none

## Suggested class

STANDARD - bounded change to one browser test file plus fixture pages, no new integration

## Verification commands

- `npm ci`
- `npm test`
- `npm run build`
- `npm run test:axe`
