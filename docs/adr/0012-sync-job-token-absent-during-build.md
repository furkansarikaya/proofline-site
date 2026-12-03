# 0012. Run the sync job in three steps so the GITHUB_TOKEN is absent while npm ci and the build run

Status: accepted
Date: 2026-12-03

## Context

ADR 0003 point 8 gives the sync workflow a `GITHUB_TOKEN` with `contents: write`, `pull-requests: write` and `issues: write`, and requires `npm ci` and `npm run build` of the target before the pull request is opened or updated (GH-49 AC-5). `npm ci` runs install scripts of third-party packages, and the build reads upstream content. GH-49 AC-2 and AC-4 require that the branch `sync/proofline` differs from `main` in exactly 2 files and that `sync/proofline` is the only ref written, checked on fixtures. ADR 0003 does not say which part of the job holds the token or how the branch is written.

## Decision

1. The job `sync` has three working steps: `prepare` (`node scripts/sync.mjs pr-prepare "$COMMIT"`: target, open-PR check, lock), `build` (`npm ci && npm run build`, log to `$RUNNER_TEMP`, exit status as a step output; the step does not fail the job) and `publish` (`node scripts/sync.mjs pr-publish "$BUILD_STATUS" <log>`: commit, force-push, pull request). Only `prepare` and `publish` get `GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}` in their step env; `actions/checkout` runs with `persist-credentials: false`.
2. `publish` writes the branch with git: it refuses a working tree that differs from `HEAD` in anything but `sync/pin.json` and `sync/lock.json`, makes one commit with `git commit-tree` on top of `HEAD` (no local ref moves) and runs the only push in the code, `git push --force --no-verify --no-follow-tags origin <sha>:refs/heads/sync/proofline`. The token reaches git only through `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_0`/`GIT_CONFIG_VALUE_0` (`http.https://github.com/.extraheader`) in the child env, never in argv or `.git/config`.
3. `scripts/sync.mjs` and `scripts/lib/*.mjs` keep importing only `node:` modules, so `publish` runs no package code.

## Alternatives considered

- One Node command that runs `npm ci` and `npm run build` as children: the token stays in the parent's environment for the whole build, and a same-user child can read `/proc/<parent pid>/environ` (inferred, Linux). Rejected.
- `actions/checkout` with its persisted credential and a YAML `git push`: the token sits in `.git/config` while `npm ci` runs install scripts, and the branch logic moves out of the tested script. Rejected.
- Writing the branch through the git data REST API (blobs, tree, commit, ref): no git credential at all, but the AC-2 and AC-4 checks could only inspect recorded requests, not a real branch. Rejected.

## Consequences

- The build step runs with no token in its env and no credential on disk. A package that leaves a background process can still read the env of the later `publish` step; this residual exposure is the same as in any workflow that installs packages and then uses a write token, and is accepted.
- `prepare` and `publish` are separate processes: `publish` reads the target from the working tree and the open pull request from the API again, so no state file is passed between steps except the `due` and `status` step outputs.
- A build that leaves a file that is neither ignored nor one of the two sync files makes `publish` fail with nothing pushed (`.gitignore` lists `dist/`, `.astro/`, `.cache/`, `node_modules/`); the real build is observed in TASK-062.
- Tests run both commands as child processes against a local bare `origin` and a fake API on 127.0.0.1 (`PROOFLINE_SYNC_API_URL`), and compare `git for-each-ref` before and after.
- ADR 0003 stays accepted; this ADR refines its point 8.

## Evidence

- verified: `scripts/sync.mjs:8` (only `node:` imports), `scripts/sync.mjs:32` (loopback-only override pattern), `.github/workflows/ci.yml:17` and `:19` (action pins), `.gitignore`.
- verified (GH-49 EVIDENCE E-30, E-36, E-41): git-in-tests pattern; PAT and dispatch rejected; `GITHUB_TOKEN` pushes start no push workflow.
- inferred: same-user read access to a parent's `/proc/<pid>/environ` on the Linux runner.
- unverified: `convertPullRequestToDraft` and pull request creation with `GITHUB_TOKEN` on the real repository (observed in TASK-062).
