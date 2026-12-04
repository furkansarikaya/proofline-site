---
title: ci-time-budgets
status: current
source: docs/adr/0008-ci-checks-budgets-and-workflow-permissions.md
---

# CI and test time budgets

The limits that bound the `ci / verify` job and the test files, and the rule for changing them. The decision record is ADR 0008 and its amendments.

- **Job limit.** `.github/workflows/ci.yml` job `verify` has `timeout-minutes: 8` since GH-53 (it was 5). The raise is for the apt download of Playwright's system packages (`--with-deps`), which the `playwright cache` step does not cover: two attempts were cancelled at 5 minutes after `install` took 2 min 44 s and 4 min 19 s. The line comment names those runs and `tests/site.test.mjs` pins the value and the run ids.
- **When the limit may rise.** Only for a proven download slowness shown by step times (ADR 0008 amendment GH-60). A slow or stalled test is fixed in the test, never by a higher limit.
- **Per-file test budget.** At most 60 s per test file on the CI runner, no exception. `npm test` prints one `file time: <path> <ms> ms` line per file (`tests/file-times.mjs`); nothing enforces the number, the reviewer and the verifier read it.
- **Child processes in tests.** `spawnSync` blocks the event loop, so a `node:test` hook or suite timeout cannot stop it. Every child process call carries its own `timeout` option, and the calls of one hook add up to at most that hook's timeout (for example 60000 + 60000 in the `before` hook of `tests/header-footer.test.mjs`, whose timeout is 120000). A test in `tests/site.test.mjs` checks the two files `tests/header-footer.test.mjs` and `tests/home.test.mjs`.
- **Action pins.** `npm run check:workflows` (`scripts/check-workflows.mjs`) requires every `uses:` to be pinned to a full 40-character commit SHA with a version comment, and since GH-53 refuses the all-zero SHA, which has the form of a pin but names no commit. It checks the form only; it does not look the commit up.

Related: [lesson observations](../lessons/observations.md), [shortcut debt](shortcut-debt.md).
