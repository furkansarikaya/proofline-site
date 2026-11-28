# Task: TASK-059 - CI setup step: cache and bounded retry

---
origin: prd:site
type: chore
size: S
prd: site

---

## Goal

The required check `ci / verify` restores the npm download cache and the Playwright browsers on a repeat run and retries its install step a bounded number of times, so a flaky download no longer turns the check red while a real install failure still does.

## Context

Source: an item of the product owner's list from Proofline's report #338 about proofline-site, in the owner's words:

> CI kurulum adımına önbellek ve sınırlı yeniden deneme

- Today: `.github/workflows/ci.yml` has the job `verify` (`timeout-minutes: 5`) with nine steps in this order: `checkout`, `setup node`, `install`, `node --test`, `build`, `determinism compare`, `link check`, `axe`, `performance slot`. The step `setup node` is `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1` (v7.1.0) with `node-version-file: .node-version`; the step `install` runs `npm ci && npx playwright install --with-deps chromium`. `package-lock.json` exists and `package.json` has no `packageManager` field. `package.json` pins `playwright` to the exact version `1.65.1` (no range prefix).
- Decisions of the product owner (answers to the draft of this task):
  - the Playwright browser cache is included, through GitHub's cache action pinned to a commit SHA as the rule of TASK-002 (done) requires, with a key that depends on the Playwright version;
  - 3 attempts in total with a pause of 10 seconds between two attempts.
- Facts read for this task: the latest release of `actions/cache` is v6.1.0, whose tag points to the commit `55cc8345863c7cc4c66a329aec7e433d2d1c52a9`; its `action.yml` declares the inputs `path` and `key` and runs on `node24`.
- `tests/site.test.mjs` pins the workflow: the nine step names in order, `install` holds `npm ci` and `npx playwright install --with-deps chromium`, no step has `continue-on-error` or `if`, `timeout-minutes` is 5, and exactly two `uses:` lines exist, each a 40-character SHA followed by `# v7.x.y`. `scripts/check-workflows.mjs` requires each `uses:` to be a 40-character SHA with a `# vX.Y.Z` comment and has no list of allowed actions.
- Expected scope: `.github/workflows/ci.yml`, `tests/site.test.mjs`. 2 paths.
- Assumption: one install attempt is the step's two commands, `npm ci` and the Playwright browser install, run together; a retry starts both again.
- Assumption: the new steps are placed between `setup node` and `install`, named `playwright version` and `playwright cache`, and the version is read from `package.json` (exact pin), because the key must be known before `npm ci` has put `node_modules` in place.
- Assumption: the cache path is the Playwright default browser folder `~/.cache/ms-playwright` of a Linux runner.

## Sibling tests

- `tests/site.test.mjs`: the test "ci.yml pins both actions to a commit SHA with a version comment" asserts exactly 2 `uses:` lines of `checkout` or `setup-node` with a `# v7.x.y` comment.
- `tests/site.test.mjs`: the test that asserts the nine step names in order, which gain two names.

## Acceptance criteria

- AC-1: `ci.yml` is parsed -> the step `setup node` has `cache: npm` next to `node-version-file: .node-version`, and the log of a second run of the workflow on an unchanged `package-lock.json` (a re-run of the delivery pull request) shows a restored cache key in that step.
  Feasibility: `actions/setup-node` at the pinned SHA declares the inputs `cache` (value `npm` supported) and `cache-dependency-path` in its `action.yml`, and its post step saves the cache; the default automatic caching reads the `packageManager` field, which `package.json` lacks, so `cache: npm` is written explicitly.
- AC-2: `ci.yml` is parsed -> between `setup node` and `install` it has the step `playwright version`, whose script writes `version=` followed by the value of `playwright` in the `devDependencies` of `package.json` to the step's output (`1.65.1` today), and the step `playwright cache`, which uses `actions/cache` pinned to the 40-character SHA `55cc8345863c7cc4c66a329aec7e433d2d1c52a9` with the comment `# v6.1.0`, with `path` `~/.cache/ms-playwright` and `key` `playwright-${{ runner.os }}-` followed by that output; running the script of `playwright version` on a copy of `package.json` that names `1.66.0` prints `version=1.66.0`, and the log of a second run shows "Cache restored from key: playwright-Linux-1.65.1".
  Feasibility: `actions/cache` at that SHA declares the inputs `path` and `key` in its `action.yml` (read from the v6.1.0 tag); `package.json` line 34 pins `"playwright": "1.65.1"` without a range, so the value is an exact version; `~/.cache/ms-playwright` is Playwright's default browser folder on Linux, and the install log of the first run names the folder it writes to.
- AC-3: The script of the step `install` is run with stub `npm`, `npx` and `sleep` commands on the path -> when the first two attempts fail and the third succeeds it exits 0 after exactly 3 attempts and 2 pauses of 10 seconds; when all 3 attempts fail it exits non-zero after exactly 3 attempts and 2 pauses (no pause after the last attempt); when the first attempt succeeds it exits 0 with 1 attempt and 0 pauses.
- AC-4: `ci.yml` is parsed after the change -> it still has the name `ci`, the single job `verify`, the step names `checkout`, `setup node`, `playwright version`, `playwright cache`, `install`, `node --test`, `build`, `determinism compare`, `link check`, `axe`, `performance slot` in this order, the top-level `permissions: contents: read`, the triggers `pull_request` and `push` to `main`, `timeout-minutes: 5`, no `continue-on-error` or `if` on any step, and exactly three `uses:` entries (`actions/checkout`, `actions/setup-node`, `actions/cache`), each a 40-character SHA with a version comment; `npm test` and `npm run check:workflows` exit 0.
  Feasibility: these are the facts `tests/site.test.mjs` and `scripts/check-workflows.mjs` already assert for the current file, read on 2026-11-29; the two tests named under `## Sibling tests` change in this task to the list and the `uses:` pattern above.

## Out of scope

- Any action other than the three named in AC-4, and any other cache.
- Changing `timeout-minutes`, the order of the existing step names or any step other than the ones named in AC-1 to AC-4.
- New check scripts for the workflow; `scripts/check-workflows.mjs` is not changed.
- The `performance slot` step.

## Constraints

- The `install` command words, the absence of `continue-on-error` and `if`, `timeout-minutes: 5`, the read-only permissions and the SHA pins with a version comment stay as `tests/site.test.mjs` asserts them (TASK-002, done).
- The workflow has no secret.
- Pause and attempt numbers come from the product owner: 3 attempts, 10 seconds.

## Risks

- A retry hides a flaky download but also delays a real failure: with 3 attempts and 2 pauses of 10 seconds a persistent failure costs 20 seconds of pauses plus 3 install runs inside the 5 minute job timeout.
- A cache hit saves the browser download only: `--with-deps` still installs the system packages on every run.
- The first run on a branch has no cache to restore; AC-1 and AC-2 therefore read the second run.
- `ci / verify` is the one required check of the repository; a mistake in this file blocks every pull request.

## Pre-existing defects

none

## Suggested class

COMPLEX - change to the required-check workflow `ci.yml` (read-only permissions, no secret, no deploy; CRITICAL considered)

## Verification commands

- `npm ci`
- `npm test`
- `npm run check:workflows`
