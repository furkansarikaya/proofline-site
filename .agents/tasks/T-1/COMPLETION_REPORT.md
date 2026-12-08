# Completion Report: T-1

<!-- proofline:summary:begin -->
Changed: every page now ships a generated 1200x630 share image (dark site style, section and title) and the full og, twitter, canonical and hreflang head; the blank placeholder is gone.
Verify: `npm run build && ls dist/og/docs/ && grep -o 'og:image" content="[^"]*' dist/index.html`
<!-- proofline:summary:end -->

## Implementation Summary

- Delivery: nothing is committed; commit and push each need the user's explicit approval (`commit`, `push`)
- Task: T-1 — Share previews: generated OG images and complete social meta tags; class COMPLEX; tier full; branch `proofline/T-1-share-previews-generated-og-images-and-complete`
- Changed: src/lib/og-image.ts, src/lib/og-card.ts, src/lib/pipeline-geometry.ts, src/routes/og-image.ts, src/pages/og-default.png.ts, astro.config.mjs, package.json, package-lock.json (AC-2, AC-3); src/lib/meta.ts, src/layouts/Base.astro, src/layouts/docs/DocsLayout.astro (AC-1, AC-4, AC-5); scripts/lib/social.mjs, scripts/check-dist.mjs (AC-6); src/lib/synced.ts, src/lib/docs-nav.ts, src/lib/docs-home.ts, src/lib/not-found.ts, src/lib/home.ts, src/lib/get-started.ts, src/lib/trust.ts, src/lib/contact.ts, src/lib/agents.ts, src/lib/nav.ts, src/components/marketing/Header.astro, src/components/marketing/PipelineDiagram.astro, the page files under src/pages/ and the ten content files under src/content/pages/ (AC-3, AC-4); public/og-default.png removed (AC-2); docs/adr/0014-generated-preview-images-and-the-full-social-head.md, docs/adr/0002-addresses-languages-hreflang-and-titles.md, docs/design/IMAGES.md, docs/design/ARCHITECTURE.md (AC-6); new and updated tests under tests/
- Diff against the base: 74 tracked files changed (1680 insertions, 354 deletions) plus 10 new files

## Root cause

`src/lib/meta.ts:OG_IMAGE` pointed every page's `og:image` at `public/og-default.png`, a committed two-colour placeholder with no drawn content, so every share preview showed a blank grey card; the regression tests stay in TDD Evidence.

## TDD Evidence

| path | RED | GREEN/FIX | owner |
|---|---|---|---|
| src/lib/meta.ts | `node --test tests/meta.test.mjs ...` fails: buildHead returns no twitter or og:url values and checkDescription returns nothing | `npm test` passes | implementer |
| src/layouts/Base.astro, src/routes/og-image.ts, src/pages/og-default.png.ts, astro.config.mjs, src/lib/synced.ts, src/layouts/docs/DocsLayout.astro, src/lib/docs-home.ts, src/lib/not-found.ts, page files | `node --test tests/site.test.mjs ...` fails: the built head has no og:image:width or twitter:card tag | `npm test` passes | implementer |
| src/lib/og-card.ts | `node --test tests/og-card.test.mjs ...` fails: pageCard returns empty values | `npm test` passes | implementer |
| src/lib/og-image.ts, package.json, package-lock.json | `node --test tests/og-image.test.mjs ...` fails: shared geometry absent, satori and resvg not pinned; later rounds: cache and line-limit mutants | `npm test` passes | implementer |
| scripts/lib/social.mjs, scripts/check-dist.mjs | `node --test tests/social.test.mjs ...` fails: checkSocial reports no failure; later rounds: pngSize and checkSocial mutants | `npm test` passes | implementer |
| src/lib/pipeline-geometry.ts, src/components/marketing/PipelineDiagram.astro | `node --test tests/pipeline.test.mjs ...` fails: the shared geometry is absent | `npm test` passes | implementer |
| src/lib/nav.ts, src/components/marketing/Header.astro | `node --test tests/header-footer.test.mjs ...` fails: BRAND_MARK is absent | `npm test` passes | implementer |
| src/lib/docs-nav.ts, src/lib/home.ts, src/lib/get-started.ts, src/lib/trust.ts, src/lib/contact.ts, src/lib/agents.ts | the matching page test fails: no description field or section name | `npm test` passes | implementer |

## Verification

- VERIFY: PASS (high); commands: `npm test`, `npm run build`, `npm run check:determinism`

## Assumptions

- AS-1 (medium): Satori reads TTF, OTF or WOFF fonts but not WOFF2 — unverified
- AS-2 (high): Satori plus resvg produce the same PNG bytes on two builds of the same input — accepted-by-user, answer `questions/002.answer.md`
- AS-3 (medium): @resvg/resvg-js installs its prebuilt native binary on the Vercel build image and on ubuntu-24.04 CI — unverified
- AS-4 (medium): Vercel serves dist/og/*.png with HTTP 200, content-type image/png and no trailing-slash redirect — unverified
- AS-5 (medium): building about 64 images keeps tests/site.test.mjs and tests/indexing.test.mjs within 60 s per file — unverified

## Review Result

| gate | status | confidence | fix round | findings |
|---|---|---|---|---|
| SECRETS | pass | high | 3 | none |
| REVIEW_PLAN | pass | high | 0 | REVIEW_PLAN-1 to REVIEW_PLAN-25 (info) |
| REVIEW_RULES | pass (performance unsupported) | high | 3 | REVIEW_RULES-8, REVIEW_RULES-9, REVIEW_RULES-10 (info) |
| REVIEW_TESTS | waived | medium | 3 | REVIEW_TESTS-1 |
| SECURITY | pass | high | 3 | none |
| QA | pass | high | 3 | QA-6 (info) |
| VERIFY | pass | high | 3 | none |

Fix rounds used: 6 of 3 (three before the reopen, three after it).

- REVIEW_PLAN: REVIEW_PLAN-1 REVIEW_PLAN-2 REVIEW_PLAN-3 REVIEW_PLAN-4 REVIEW_PLAN-5 REVIEW_PLAN-6 REVIEW_PLAN-7 REVIEW_PLAN-8 REVIEW_PLAN-9 REVIEW_PLAN-10 REVIEW_PLAN-11 REVIEW_PLAN-12 REVIEW_PLAN-13 REVIEW_PLAN-14 REVIEW_PLAN-15 REVIEW_PLAN-16 REVIEW_PLAN-17 REVIEW_PLAN-18 REVIEW_PLAN-19 REVIEW_PLAN-20 REVIEW_PLAN-21 REVIEW_PLAN-22 REVIEW_PLAN-23 REVIEW_PLAN-24 REVIEW_PLAN-25 info: each names a sibling test listed under PLAN Sibling tests that sits outside the scope paths
- REVIEW_RULES: REVIEW_RULES-8 info: unproven race on the temporary cache file name between two worker threads of one process
- REVIEW_RULES: REVIEW_RULES-9 info: unproven lifecycle issue, scripts/check-dist.mjs removes node_modules/.astro while a build may use the cache
- REVIEW_RULES: REVIEW_RULES-10 info: unproven race in the cache test, which writes its own cache file directly
- REVIEW_TESTS: REVIEW_TESTS-1 blocking, waived: the Turkish guide test takes about 7.6 s against the 2 s unit budget
- QA: QA-6 info: the section label cap height is about 7 px at 400 px wide; the planned 8 px is met by font size 26/3 = 8.7 px

- REVIEW_PLAN:plan: not reproduced (NOT_RERUN)
- REVIEW_RULES:rules: not reproduced (NOT_RERUN)
- REVIEW_RULES:concurrency: not reproduced (NOT_RERUN)
- SECURITY:-: not reproduced (NOT_RERUN)
- SECURITY:dependencies: not reproduced (NOT_RERUN)
- SECURITY:logging: not reproduced (NOT_RERUN)
- QA:-: not reproduced (NOT_RERUN)
- QA:visual: not reproduced (NOT_RERUN)

## QA Result

QA: PASS (high); every frozen non-interface scenario passed on the last round; the 64 PNG hashes equal those of the earlier rounds.

## Unsupported Checks

- REVIEW_RULES:performance: no project benchmark command measures cold and warm full-build cost for the current tree, and the earlier samples carry a stale fingerprint; not proven: the build-time cost of generating the 64 images on the final tree (the first round measured about +1.9 s cold and +0.5 s warm)

## Waivers

| finding | gate | reason (the user's) | approval |
|---|---|---|---|
| REVIEW_PLAN-1 | REVIEW_PLAN | the first paragraph of a Turkish guide is the translation notice, skipping it is intended | 008-waive-REVIEW_PLAN-1.yaml, answered_by: user |
| REVIEW_TESTS-1 | REVIEW_TESTS | the test builds the site, it is an integration test, not a unit test | 010-waive-REVIEW_TESTS-1.yaml, answered_by: user |
| REVIEW_RULES-3 | REVIEW_RULES | producing 64 preview images costs about 2 s of build time, accepted | 009-waive-REVIEW_RULES-3.yaml, answered_by: user |

## Execution

Generated from the decision records by `agent.sh report-execution T-1` when the report is published; never edited by hand.

| role | focus | runtime | model | effort | signals | note |
|---|---|---|---|---|---|---|
| explorer | - | claude | sonnet | medium | none | agent path |
| explorer | - | claude | sonnet | medium | none | agent path |
| architect | - | claude | opus | high | none | agent path |
| designer | - | claude | sonnet | medium | none | agent path |
| qa | - | claude | sonnet | medium | none | agent path |
| qa | - | claude | sonnet | medium | none | agent path |
| implementer | - | claude | sonnet | high | none | agent path |
| implementer | - | claude | sonnet | high | large_diff | agent path |
| qa | - | claude | sonnet | medium | large_diff | agent path |
| reviewer | plan | codex | gpt-6-astra | high | large_diff | escalated (ESCALATED_MODEL) |
| reviewer | rules | codex | gpt-6-astra | high | large_diff | escalated (ESCALATED_MODEL) |
| security_reviewer | - | codex | gpt-6-astra | high | large_diff | - |
| reviewer | rules | codex | gpt-6-sol | high | large_diff | - |
| reviewer | plan | codex | gpt-6-sol | high | large_diff | - |
| reviewer | plan | claude | sonnet | high | large_diff | failover (automatic) to claude |
| reviewer | rules | claude | sonnet | high | large_diff | failover (automatic) to claude |
| security_reviewer | dependencies | claude | opus | high | large_diff | failover (automatic) to claude |
| reviewer | performance | claude | sonnet | high | large_diff | failover (automatic) to claude |
| reviewer | concurrency | claude | sonnet | high | large_diff | failover (automatic) to claude |
| security_reviewer | logging | claude | opus | high | large_diff | failover (automatic) to claude |
| reviewer | tests | claude | sonnet | high | large_diff | failover (automatic) to claude |
| qa | visual | claude | sonnet | medium | large_diff | agent path |
| implementer | - | claude | sonnet | high | large_diff | agent path |
| reviewer | rules | codex | gpt-6-sol | high | large_diff,recent_fail_same_focus | - |
| reviewer | tests | codex | gpt-6-sol | high | large_diff,recent_fail_same_focus | - |
| reviewer | plan | codex | gpt-6-sol | high | large_diff,recent_fail_same_focus | - |
| security_reviewer | - | codex | gpt-6-astra | high | large_diff | - |
| reviewer | concurrency | codex | gpt-6-sol | high | large_diff | - |
| reviewer | performance | codex | gpt-6-sol | high | large_diff,fix_round_2,recent_fail_same_focus | - |
| security_reviewer | logging | codex | gpt-6-astra | high | large_diff,fix_round_2 | - |
| implementer | - | claude | sonnet | high | large_diff,fix_round_2 | agent path |
| reviewer | tests | codex | gpt-6-sol | high | large_diff,fix_round_2,recent_fail_same_focus | - |
| security_reviewer | - | codex | gpt-6-astra | high | large_diff,fix_round_2 | - |
| security_reviewer | - | claude | opus | high | large_diff,fix_round_2 | failover (automatic) to claude |
| reviewer | tests | claude | sonnet | high | large_diff,fix_round_2,recent_fail_same_focus | failover (automatic) to claude |
| reviewer | concurrency | claude | sonnet | high | large_diff,fix_round_2 | failover (automatic) to claude |
| security_reviewer | logging | claude | opus | high | large_diff,fix_round_2 | failover (automatic) to claude |
| qa | - | claude | sonnet | medium | large_diff,fix_round_2,recent_fail_same_focus | agent path |
| reviewer | tests | claude | sonnet | high | large_diff,fix_round_2,recent_fail_same_focus | failover (automatic) to claude |
| verifier | - | claude | sonnet | medium | large_diff,fix_round_2 | - |
| implementer | - | claude | sonnet | high | large_diff,fix_round_2 | agent path |
| reviewer | tests | claude | sonnet | high | large_diff,fix_round_2,recent_fail_same_focus | failover (automatic) to claude |
| security_reviewer | - | claude | opus | high | large_diff,fix_round_2 | failover (automatic) to claude |
| reviewer | concurrency | claude | sonnet | high | large_diff,fix_round_2 | failover (automatic) to claude |
| security_reviewer | logging | claude | opus | high | large_diff,fix_round_2 | failover (automatic) to claude |
| qa | - | claude | sonnet | medium | large_diff,fix_round_2 | agent path |
| verifier | - | claude | sonnet | medium | large_diff,fix_round_2 | - |
| reviewer | tests | claude | sonnet | high | large_diff,recent_fail_same_focus | failover (automatic) to claude |
| implementer | - | claude | sonnet | high | large_diff | agent path |
| reviewer | tests | claude | sonnet | high | large_diff,recent_fail_same_focus | failover (automatic) to claude |
| reviewer | concurrency | claude | sonnet | high | large_diff | failover (automatic) to claude |
| security_reviewer | logging | claude | opus | high | large_diff | failover (automatic) to claude |
| qa | - | claude | sonnet | medium | large_diff | agent path |
| implementer | - | claude | sonnet | high | large_diff,fix_round_2 | agent path |
| reviewer | tests | claude | sonnet | high | large_diff,fix_round_2,recent_fail_same_focus | failover (automatic) to claude |
| reviewer | concurrency | claude | sonnet | high | large_diff,fix_round_2 | failover (automatic) to claude |
| security_reviewer | logging | claude | opus | high | large_diff,fix_round_2 | failover (automatic) to claude |
| qa | - | claude | sonnet | medium | large_diff,fix_round_2 | agent path |
| implementer | - | claude | sonnet | high | large_diff,fix_round_2 | agent path |
| reviewer | tests | claude | sonnet | high | large_diff,fix_round_2,recent_fail_same_focus | failover (automatic) to claude |
| security_reviewer | - | claude | opus | high | large_diff,fix_round_2 | failover (automatic) to claude |
| reviewer | concurrency | claude | sonnet | high | large_diff,fix_round_2 | failover (automatic) to claude |
| security_reviewer | logging | claude | opus | high | large_diff,fix_round_2 | failover (automatic) to claude |
| qa | - | claude | sonnet | medium | large_diff,fix_round_2 | agent path |
| verifier | - | claude | sonnet | medium | large_diff,fix_round_2 | - |

## Reopen History

2026-12-08T17:15:12Z, the run ended FAILED after three fix rounds with one hollow-test finding left on the line limits of the card layout; reopened to add that test, authorized_by: user (approve reopen).

## Known Limitations / Follow-up

- AS-3 and AS-4 need the preview deployment: check the build log for the resvg binary and `curl -I` an image address for 200 image/png with no redirect.
- The Turkish home og:title is 72 characters; the 70-character limit applies to site pages and AC-5 fixes the home form.
- Observation (implementer): docs/adr/README.md has no row for ADR 0014.
- Observation (implementer): the font loader and the cache folder read `process.cwd()`, so a test that builds a temp project must copy `public/` and link `node_modules`.
- Observation (implementer): the `bytes.length < 33` guard in scripts/lib/social.mjs is redundant with the later chunk checks.

<!-- proofline:claims:begin -->
## Verification claims

Generated from the gate records by the publish step and checked again by verify-completion-report; never edited by hand. A gate or check is "ran on the final tree" only when its record carries the fingerprint of the tree being published. No sentence outside this block may claim a visual, browser, screenshot or UI check.

- Gate SECRETS: ran on the final tree: pass (gate SECRETS, record 46)
- Gate REVIEW_PLAN: ran on an EARLIER tree (gate REVIEW_PLAN, record 13; fix rounds used in the run: 3, as in the Facts block); it is not a check of the final tree
- Gate REVIEW_RULES: ran on an EARLIER tree (gate REVIEW_RULES, record 14; fix rounds used in the run: 3, as in the Facts block); it is not a check of the final tree
- Check REVIEW_RULES:concurrency: ran on the final tree: pass (focus REVIEW_RULES:concurrency, record 48)
- Check REVIEW_RULES:performance: ran on an EARLIER tree (focus REVIEW_RULES:performance, record 17; fix rounds used in the run: 3, as in the Facts block); it is not a check of the final tree
- Gate REVIEW_TESTS: failed on the final tree and was waived by the user (gate REVIEW_TESTS, record 51)
- Gate SECURITY: ran on the final tree: pass (gate SECURITY, record 49)
- Check SECURITY:dependencies: ran on an EARLIER tree (focus SECURITY:dependencies, record 6; fix rounds used in the run: 3, as in the Facts block); it is not a check of the final tree
- Check SECURITY:logging: ran on the final tree: pass (focus SECURITY:logging, record 50)
- Gate QA: ran on the final tree: pass (gate QA, record 52)
- Visual/browser check: ran on an EARLIER tree (visual/browser check, gate QA:visual, record 9; fix rounds used in the run: 3, as in the Facts block); it is not a check of the final tree
- Gate VERIFY: ran on the final tree: pass (gate VERIFY, record 53)

Final message line (paste it unchanged): Verification claims (from the ledger): 5 of 7 gates hold a record for the final tree; not on the final tree: REVIEW_PLAN (earlier tree), REVIEW_RULES (earlier tree), REVIEW_RULES:performance (earlier tree), SECURITY:dependencies (earlier tree), QA:visual (earlier tree); visual/browser check: ran on an EARLIER tree (gate QA:visual, record 9; fix rounds used in the run: 3, as in the Facts block); it is not a check of the final tree.
Claims-hash: 2b80ce2ac6f698605d0279467a48e2f841fea5bd6d9e706718f56169c50972bc
<!-- proofline:claims:end -->

<!-- proofline:facts:begin -->
## Facts

Generated from the run records by `agent.sh report-facts T-1` when the report is published; never edited by hand. Numbers in the text above must match it.

- Class: COMPLEX
- Required gates: 7
- Gate SECRETS: pass; findings: none
- Gate REVIEW_PLAN: pass; findings: REVIEW_PLAN-1 REVIEW_PLAN-10 REVIEW_PLAN-11 REVIEW_PLAN-12 REVIEW_PLAN-13 REVIEW_PLAN-14 REVIEW_PLAN-15 REVIEW_PLAN-16 REVIEW_PLAN-17 REVIEW_PLAN-18 REVIEW_PLAN-19 REVIEW_PLAN-2 REVIEW_PLAN-20 REVIEW_PLAN-21 REVIEW_PLAN-22 REVIEW_PLAN-23 REVIEW_PLAN-24 REVIEW_PLAN-25 REVIEW_PLAN-3 REVIEW_PLAN-4 REVIEW_PLAN-5 REVIEW_PLAN-6 REVIEW_PLAN-7 REVIEW_PLAN-8 REVIEW_PLAN-9
- Gate REVIEW_RULES: pass (unsupported: performance); findings: none
  - Focus REVIEW_RULES:concurrency: pass; findings: REVIEW_RULES-10 REVIEW_RULES-8 REVIEW_RULES-9
  - Focus REVIEW_RULES:performance: unsupported; findings: none
- Gate REVIEW_TESTS: waived; findings: REVIEW_TESTS-1
- Gate SECURITY: pass; findings: none
  - Focus SECURITY:dependencies: pass; findings: none
  - Focus SECURITY:logging: pass; findings: none
- Gate QA: pass; findings: none
  - Focus QA:visual: pass; findings: QA-6
- Gate VERIFY: pass; findings: none
- Human checks (not evaluated by QA): 0
- Friction notes recorded (A200): proofline_bug 4, user-command 0, user-shell 0
- Lead context (informational, from the session log): 229 turns, mean 255501 tokens, p90 339561, cache re-read 58174579 tokens
- Knowledge step: KNOWLEDGE_DONE
- Fix rounds: 6 of 3
- Narrower edge cases on tests/og-image.test.mjs: REVIEW_TESTS-2 (gates/035) -> REVIEW_TESTS-2 (gates/038)
- Runtime failover (automatic, no question): reviewer from codex to claude, reason limit
- Runtime failover (automatic, no question): reviewer from codex to claude, reason limit
- Runtime failover (automatic, no question): security_reviewer from codex to claude, reason limit
- Runtime failover (automatic, no question): reviewer from codex to claude, reason limit
- Refreezes: 0
- Files changed (task-owned paths): 82
- Worker-evidence run records: total 34, ended pass 17, ended fail 17 (a RED record ends fail on purpose; this is not a count of failing tests)
- Test cases: no record carries the number of individual tests, so no such number is stated here.
<!-- proofline:facts:end -->
