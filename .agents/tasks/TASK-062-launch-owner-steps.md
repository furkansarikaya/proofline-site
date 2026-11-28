# Task: TASK-062 - Launch: owner steps

---
origin: prd:site
type: chore
size: L
depends_on:
  - TASK-055
  - TASK-056
  - TASK-057
  - TASK-058
  - TASK-059
  - TASK-060
  - TASK-061
prd: site

---

## Goal

The product owner has set the `main` ruleset, verified the domain in both consoles, read the Turkish pages, connected the Vercel project so that the first production deployment replaces the old site, rehearsed the way back, and submitted the sitemap and the skills catalogue, and has recorded each step with its date in `ops/SETTINGS.md` and `ops/LAUNCH.md`.

## Context

Source: the product owner's split of the PRD `site` (2026-11-20) and the product owner's restructuring of the open tasks into twelve (this task is the last of them). It merges the owner steps of the old TASK-034 (ruleset), TASK-036 (real sync pull request), TASK-046 (DNS and consoles), TASK-047 (Vercel cutover), TASK-048 (way back) and TASK-049 (launch-day steps), and the keyboard pass of the old TASK-031. PRD ids: FR-11, FR-13, FR-19, FR-20, FR-21, FR-23, FR-24, FR-32, NFR-2, NFR-3, NFR-6 and the criteria AC-16, AC-27, AC-28, AC-29, AC-30, AC-31, AC-32.

- ADRs: `/docs/adr/0003-document-sync-pin-lock-and-sync-workflow.md` point 8 (the approval-required run of a `GITHUB_TOKEN` pull request, to be seen once on a real sync pull request), `/docs/adr/0005-hosting-cutover-way-back-and-closed-previews.md` (points 1 to 7: hosting, rollback target, retention of at least 7 days, the switch as the first production deployment of `main`, closed previews, www redirect and plan, the Domain property verified by a DNS TXT record before the switch), `/docs/adr/0008-ci-checks-budgets-and-workflow-permissions.md` Consequences (the ruleset: required check `ci / verify`, a pull request required, 0 required approvals, force pushes blocked), `/docs/adr/0006-privacy-headers-csp-and-referrer.md` (the header set).
- Today: `ops/LAUNCH.md` holds steps 1 to 12 and the sections "Rehearsal record" and "Launch record"; `ops/SETTINGS.md` holds the table of recorded settings (all empty) and a section "Keyboard pass"; `ops/old-sitemap.txt` holds the 94 old addresses. The repository `furkansarikaya/proofline-site` is public (owner statement, ADR 0007 Evidence). The meta-tag fallback for verification exists in the build (TASK-006, `GOOGLE_SITE_VERIFICATION` and `BING_SITE_VERIFICATION`).
- The code of the site is merged before this task starts: headers and CSP (TASK-056), search (TASK-057), the sync workflow (TASK-058), the CI setup step (TASK-059), the accessibility gate and the new pages (TASK-060) and the changes to the existing pages (TASK-061). Trust page (TASK-055) is the last page the Turkish reading covers.
- There is no way back to the old site (owner decision): a problem found after the first production deployment is repaired by a new deployment; the one-step return is to the previous production deployment of the new site (AC-5).
- No script checks the launch. The checks of the cutover are requests the owner makes by hand; the steps of `ops/LAUNCH.md` that named a script, a probe, the first-screen check or an evaluation are rewritten to name this task and the by-hand checks, and the rows of `ops/SETTINGS.md` that name the old task numbers are renamed to this one (Assumption: this follows from the removal of those steps and from merging the owner steps into this task; no row is added except the section named in AC-1).
- Expected scope: `ops/SETTINGS.md`, `ops/LAUNCH.md` (2 paths). The settings are made on GitHub, in two consoles, at the DNS provider and in the Vercel dashboard, outside the code.

## Acceptance criteria

- AC-1: User step: the owner creates a repository ruleset on the branch `main` (Settings > Rules > Rulesets) with "Require a pull request before merging" (0 required approvals), "Require status checks to pass" with the check GitHub lists for `ci / verify` (picked after a first green run), and "Block force pushes"; turns on "Allow GitHub Actions to create and approve pull requests"; opens a throwaway pull request that makes `ci / verify` fail and one that makes it pass; then starts the workflow `sync` by hand with a commit id of the proofline repository that differs from the pin -> `gh api repos/furkansarikaya/proofline-site/rulesets/{id}` shows a rule of type `pull_request` with `required_approving_review_count` 0, a rule `required_status_checks` whose context equals the string GitHub shows, a rule `non_fast_forward` and `enforcement` `active`; the red pull request shows the merge blocked, the green one shows it allowed without approval, and the sync run opens a pull request from `sync/proofline` whose `ci / verify` run waits for "Approve workflows to run" and keeps the merge blocked until it passes; `ops/SETTINGS.md` records, each with its date (UTC), the check string, the four `gh api` values, the two throwaway pull request numbers with the text GitHub shows, the two settings (the Actions setting and "Repository public"), and in a section "Sync pull request observation" the run address, the pull request number, the three states with times and one line "matches ADR 0003" or the difference.
  PRD ids: AC-16.
  Covers: FR-11, FR-13
- AC-2: User step: the owner adds the property "proofline.technology" of type Domain in Google Search Console and the DNS TXT record the console shows at the DNS provider of the zone, and verifies the domain in Bing Webmaster Tools by the DNS record or by importing it from Search Console, before the Vercel project is connected -> both consoles show the property as verified and the rows "DNS provider and TXT record", "Search Console Domain property status" and "Bing Webmaster Tools method and status" of `ops/SETTINGS.md` hold the provider name, the record type `TXT`, the method, the status `verified` and a date (UTC) earlier than the date of the row "Vercel project connected with production branch `main`"; no file of the repository and no build log line holds the TXT value or a verification tag content. When DNS is not possible, the rows record "DNS not possible", the row "Verification variables set in the Vercel project when DNS is not possible, names only" records that `GOOGLE_SITE_VERIFICATION` and `BING_SITE_VERIFICATION` are set for production (names only), and the two status rows say `pending: checked right after the switch` and are filled with `verified` or `not verified` and the date right after AC-4.
  PRD ids: AC-27.
  Covers: FR-23, FR-24, NFR-3
- AC-3: User step: before the switch the owner reads every page of the built site whose address starts with `/tr/` (and the Turkish block of the not-found page) as written Turkish, and walks the 8 gate pages (`/`, `/tr/`, `/get-started/`, `/tr/baslarken/`, `/trust/`, `/tr/guven/`, `/claude-code-and-codex/`, `/tr/claude-code-ve-codex/`) with the keyboard only (Tab, Shift+Tab, Enter, Space, Escape) -> the row "Keyboard pass on the four site pages in both languages" of `ops/SETTINGS.md` holds one line with the date (UTC), the browser and its version, and `pass` or the page and the control that could not be reached or operated and the Turkish text that was corrected; a problem is filed as a follow-up task by the owner and a Turkish text correction is made by a pull request of its own.
  Feasibility: no tool is involved; the 8 pages and the keys are those of the old accessibility step (ADR 0008 point 5), and the pages exist after TASK-055 and TASK-060
  Covers: NFR-6
- AC-4: User step: with the newest commit of `main` showing a green `ci / verify` run, `vercel.json` in the repository and `sync/pin.json` holding the tag v0.0.173 (or the tag the owner updated it to, recorded in the row "Launch pin at the switch"), the owner connects the existing Vercel project of proofline.technology to the repository `furkansarikaya/proofline-site` with production branch `main`, sets Deployment Protection to Standard or stronger, sets the retention of production deployments to at least 7 days, sets the redirect of www.proofline.technology to proofline.technology as permanent, and records the plan -> the rows "Vercel project connected with production branch `main`" (project name as the dashboard shows it, branch, date and time of the first production deployment), "Deployment Protection level", "Production deployment retention" (7 or more days), "www to apex redirect" (308 or 301), "Vercel plan" (`Hobby` and the words "personal, non-commercial open source") and "Preview deployment closed to visitors without a login" (a pull request preview URL opened without a login answers 401 or redirects to a login) of `ops/SETTINGS.md` hold the value the dashboard shows and a date, and no paid add-on is enabled. After the first production deployment the owner makes these requests by hand (a shell loop in the owner's own terminal is enough; nothing is added to the repository) and records the result in the section "Launch record" of `ops/LAUNCH.md`: `https://proofline.technology/` and `/tr/` answer 200 with the title of the new home page in English and in Turkish and `sitemap.xml` answers 200 with https addresses only; `robots.txt` answers 200 with a line `Sitemap: https://proofline.technology/sitemap.xml`, no line `Disallow: /`, and the home page carries no `noindex` in a robots meta tag or an `X-Robots-Tag` header; `http://proofline.technology/`, `http://www.proofline.technology/` and `https://www.proofline.technology/` reach `https://proofline.technology/` in at most 2 hops, each hop 301 or 308; the response of `/` holds every header of the rule for source `/(.*)` in `vercel.json` with the same value and no `Set-Cookie`; each of the 94 addresses of `ops/old-sitemap.txt` other than the domain root answers 404 with the bilingual not-found page (an element with `lang="en"`, an element with `lang="tr"`, and links to `/`, `/tr/`, `/docs/` and `/tr/docs/`) and no redirect.
  Feasibility: the Hobby plan, Deployment Protection levels, retention and the www redirect are those recorded in ADR 0005 (points 4 to 6); the owner reads each value in the dashboard
  PRD ids: AC-28, AC-29, AC-31, AC-32.
  Covers: FR-19, FR-20, NFR-2
- AC-5: User step: with two production deployments of the new site in existence (the second made by a redeploy of `main` when nothing changed), the owner rolls back with Instant Rollback to the older one, merges a pull request that changes only `ops/LAUNCH.md`, promotes the newest production deployment, and merges a second pull request that changes only `ops/LAUNCH.md` -> `https://proofline.technology/` answers 200 after the rollback and after the promotion; after the rollback the merged pull request creates a production deployment that is not served; after the promotion the second merge goes live without a further step (or the owner re-enables automatic assignment of production domains and the record says which of the two happened); the section "Rehearsal record" of `ops/LAUNCH.md` holds both deployments (as the dashboard shows them and the commit each was built from), the fields `steps:` (in the order taken, with the promote menu path), `time:` (the duration in seconds of the rollback and of the promotion) and `result:` (`pass`, or `fail` with the failing step), and repeats the retention value of AC-4.
  Feasibility: Vercel Hobby allows a one-step rollback to the immediately previous production deployment only (ADR 0005, verified V1 and V2), and the rehearsal target is the older deployment of the new site, never the old site
  PRD ids: AC-30, AC-31.
  Covers: FR-20
- AC-6: User step: the owner submits `https://proofline.technology/sitemap.xml` in the Search Console Domain property and in Bing Webmaster Tools, and lists the skills catalogue (`https://proofline.technology/docs/skills/`) in a skills directory and submits it to awesome-claude-code -> each console shows the sitemap with the status it gives ("Success" or "Couldn't fetch" with the reason), the section "Launch record" of `ops/LAUNCH.md` records each status as shown with the date (UTC), records for each of the two listings the directory or repository name, the address of the submission (listing page, issue or pull request) and the date (a refused or pending listing is recorded as such), and, once all of the steps above are recorded, holds the date in the field `launch-day steps completed (UTC date):`.
  PRD ids: AC-32.
  Covers: FR-21, FR-32

## Out of scope

- Any measurement, traffic or analytics: no reading of Search Console, GitHub or any other statistics, no baselines or targets, no traffic snapshot, and no evaluation after the launch.
- Any script or check added to the repository: the cutover checks are made by hand (AC-4) and nothing is installed.
- Changing `vercel.json`, the sitemap, `robots.txt`, a page or any code; a problem found here becomes a pull request or a follow-up task of its own.
- A way back to the old site (the owner decided against it), a rollback further than the previous deployment, and rehearsing on a preview deployment or a throwaway project.
- Billing, Pro features, and any DNS change beyond the TXT record of AC-2.
- Persuading the maintainers of a directory: only the submission is required.
- Announcements and any channel other than the sitemap submission and the two listings.

## Constraints

- Expected test exception: owner steps in the GitHub settings, two web consoles, a DNS zone and the Vercel dashboard on the real project; no automated test can set or read them, so a test-first RED does not exist. The evidence is the dated records in `ops/SETTINGS.md` and `ops/LAUNCH.md`, the `gh api` output and the pull request numbers.
- ADR 0005: the first production deployment of `main` is the cutover; Deployment Protection Standard or stronger; retention of production deployments of at least 7 days; the permanent www redirect is set explicitly under Domains; the Domain property (not a URL-prefix property) is verified before the switch.
- ADR 0008 Consequences: 0 required approvals, the check string is the one GitHub shows after the first run.
- Only public information is submitted to the directories: the site address, the sitemap address and the catalogue address.
- No secret, token, TXT value, verification tag content or environment variable value is written to a repository file or a log; the rows hold names, methods, statuses and dates only. A row holds only a value the console or dashboard showed.
- Code tasks never wait on this decision; the code is merged before.
- All text written is English; names, methods and dates are ASCII.

## Risks

- This is the production cutover of the domain: a problem found after the first deployment is repaired forward, and the return to the previous deployment exists only after a second one (AC-5).
- DNS propagation can delay the console check; the row is written only when the console shows `verified`, so the task can stay open for hours. With the meta-tag fallback verification waits until after the switch.
- The Domain property covers http, https and www; removing the TXT record later removes the verification for all three.
- A ruleset with a wrong check string blocks every merge or none; the red and green pull requests test both sides, and the check appears in the ruleset's list only after it has run once.
- If GitHub starts the sync check without an approval click, ADR 0003 point 8 does not hold; the recorded difference becomes a follow-up task and no ADR is edited here.
- During the rehearsal the production domain serves the older deployment for a short time; both are the new site, possibly one commit behind. If the promotion does not restore automatic assignment, later merges do not go live until the owner acts.
- Hosting behaviours marked unverified in ADR 0005 and ADR 0006 (status of the 404 page, HSTS, the `.md` content type) are first seen in AC-4.
- CRITICAL indicator: high-impact deploy of the production domain; the task changes no code, workflow or secret.

## Pre-existing defects

none

## Suggested class

CRITICAL - high-impact infrastructure and deploy: production cutover of the domain, hosting settings and the required check of `main` (no code, workflow or secret changes; the lead classifies)

## Verification commands

- `gh api repos/furkansarikaya/proofline-site/rulesets`
- `grep -n 'result:' ops/LAUNCH.md`
- `grep -n 'launch-day steps completed' ops/LAUNCH.md`
- `grep -c 'Vercel project connected' ops/SETTINGS.md`
- `npm run build`
