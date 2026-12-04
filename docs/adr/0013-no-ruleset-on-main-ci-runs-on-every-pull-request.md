# 0013. Keep main without a ruleset or a merge-blocking check, and run CI on every pull request

Status: accepted
Date: 2026-12-04

## Context

ADR 0008 Decision 1 names the job `verify` (shown as `ci / verify`) "the only required check of the `main` ruleset", and its consequences have the CI task set that ruleset (required status check, required pull request, blocked force pushes). ADR 0003 Decision 8 ends with "The branch ruleset requires the check of ADR 0008." On 2026-12-04 the owner decided to keep `main` without a ruleset and without a required status check. The product requirements record the decision as L-5 in `docs/product/site/PRD.md`, which removes the ruleset and its throwaway pull requests from the tasks, and keep FR-13 and AC-16: the check still runs on every pull request. `ops/SETTINGS.md` records the setting. The design documents still described the ruleset, so they contradicted the decision.

## Decision

1. `main` has no ruleset and no required status check (owner decision 2026-12-04, PRD L-5). The owner keeps this setting by hand; no workflow or script sets or tests it.
2. `.github/workflows/ci.yml`, job `verify` (shown as `ci / verify`), still runs on every pull request and on every push to `main`. Its steps, budgets and permissions stay as ADR 0008 states them. The sync pull request on the branch sync/proofline therefore still gets the check; the maintainer reads its result before merging, but GitHub does not block the merge.
3. The parts below are superseded by this ADR; each is marked in place and its text is kept:
   - ADR 0008 Decision 1, the clause "the only required check of the `main` ruleset";
   - ADR 0008 alternative "Separate required checks per concern" (its ruleset reasoning);
   - ADR 0008 consequence "The CI task sets the `main` ruleset (owner decision) ...";
   - ADR 0003 Decision 8, the last sentence "The branch ruleset requires the check of ADR 0008."

## Alternatives considered

- Keep the ruleset with `ci / verify` as a required status check (ADR 0008 as written): a red sync pull request could not be merged by mistake, but the owner chose not to carry the ruleset and the throwaway pull requests that set and test it (PRD L-5). Rejected by the owner.
- Remove the CI run from pull requests as well: nothing would show a red sync pull request or a CSP regression before the merge (FR-13, AC-16). Rejected.
- Rewrite ADR 0008 and ADR 0003 in place: an ADR is not silently overwritten, and their other decisions stay in force. Rejected; the superseded parts are marked and kept readable.

## Consequences

- ADR 0008 and ADR 0003 stay accepted for every other part. Only the four parts named in Decision 3 are superseded; their `Status:` lines do not change.
- Nothing in GitHub stops a merge while `ci / verify` is red or still running. The check is advice the maintainer follows: the approval click on the sync pull request stays the review point (ADR 0003 Decision 8).
- No code or workflow changes: `ci.yml` and `sync.yml` run as before.
- `docs/design/ARCHITECTURE.md` no longer describes a required check or a ruleset except by naming this ADR.

## Evidence

- verified: `.github/workflows/ci.yml` triggers on `pull_request` and on `push` to `main`, one job `verify`.
- verified: `docs/product/site/PRD.md` L-5 (ruleset removed from the tasks), AC-16 and FR-13 (the check still runs on every pull request).
- verified: `ops/SETTINGS.md` records "No ruleset on `main` and no required status check (owner decision, 2026-12-04)."
- verified: the superseded text, in `docs/adr/0008-ci-checks-budgets-and-workflow-permissions.md` and `docs/adr/0003-document-sync-pin-lock-and-sync-workflow.md`.
