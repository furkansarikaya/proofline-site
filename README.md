# proofline-site

This repository is the source of the website [proofline.technology](https://proofline.technology). The site presents and documents [proofline](https://github.com/furkansarikaya/proofline), in English and in Turkish. It is a static [Astro](https://astro.build) site. Its documents come from the proofline repository at a pinned commit.

| Path | Contents |
|---|---|
| [src/](src/) | Astro pages, layouts, components and site-written content |
| [scripts/](scripts/) | Document sync, checks of the built site, local server |
| [tests/](tests/) | `node:test` suites and Playwright browser checks |
| [sync/](sync/) | The proofline pin and the lock of the synced files |
| [docs/](docs/) | Architecture, ADRs, design and product documents |
| [ops/](ops/) | Launch checklist and hosting settings |

## Built with proofline

This repository runs the proofline workflow. [AGENTS.md](AGENTS.md) is the boot protocol, and [.agents/WORKFLOW.md](.agents/WORKFLOW.md) defines the lifecycle of a task. Site code reaches `main` through pull requests from proofline run branches. The key `git.branch_prefix` sets the prefix of their names.

A proofline run takes a task through these steps:

1. The lead classifies the task and writes a plan.
2. The owner approves the plan for COMPLEX and CRITICAL tasks.
3. Claude writes the change, with tests first.
4. Codex reviews the change and its tests. The test review mutates the code to find tests that stay green.
5. A QA role checks the acceptance criteria for STANDARD tasks and up.
6. A verifier checks that the frozen plan is implemented and provable.
7. The owner approves the commit and the push.

[.agents/config.yaml](.agents/config.yaml) assigns the runtimes. `runtime.lead` and `runtime.worker` are `claude`, and `runtime.reviewers` is `codex`. `runtime.roles` sets the implementer, QA and verifier roles to `claude`. [.agents/GATES.md](.agents/GATES.md) lists which gate each class and tier requires.

The decisions behind the site are in [docs/adr](docs/adr/). The product requirements are in [docs/product](docs/product/).

## Run it locally

You need Node 24.x. [.node-version](.node-version) pins the exact version, and `engines.node` in [package.json](package.json) is `24.x`.

```sh
npm ci
npx playwright install chromium
npm run build
npm test
```

- Install the dependencies with `npm ci`.
- Install Playwright's Chromium before you run the tests. Some tests and all browser checks start it. CI uses `npx playwright install --with-deps chromium`.
- Build with `npm run build`. The build needs network access to `codeload.github.com` for the synced documents.
- Serve the built site with `node scripts/serve-dist.mjs`. It serves `dist/` on 127.0.0.1 with the headers of [vercel.json](vercel.json).

| Script | What it does |
|---|---|
| `npm run build` | Fetches the synced documents, builds with Astro into `dist/`, indexes search with Pagefind, runs the install-time and README command guards |
| `npm test` | Runs the `node --test` suites |
| `npm run sync` | Fetches and verifies the documents of the pinned commit into `.cache/sync/` |
| `npm run sync:lock` | Writes [sync/lock.json](sync/lock.json) for the pin, or for a commit you give |
| `npm run check:determinism` | Builds twice from clean and compares the two trees |
| `npm run check:links` | Checks that every internal link of `dist/` resolves |
| `npm run check:guards` | Runs the install-time and README command guards over `dist/` |
| `npm run test:axe` | Runs the axe accessibility checks on the built site |
| `npm run test:search` | Runs the browser checks of the docs search on the built site |
| `npm run test:controls` | Runs the browser checks of the header controls, the theme choice and the copy button |
| `npm run test:browser` | Runs the Playwright browser checks in [tests/browser/](tests/browser/) |
| `npm run check:workflows` | Checks the permissions and action pins of the GitHub workflows |
| `npm run translation:stamp` | Stamps a Turkish page with the hash of its English source |

CI runs on every pull request and every push to `main` ([.github/workflows/ci.yml](.github/workflows/ci.yml)). It runs `npm test`, the build, the determinism compare, the link check and the axe checks.

## How the documents arrive

This repository holds no copy of the documents. [sync/pin.json](sync/pin.json) names a proofline commit and tag, and [sync/lock.json](sync/lock.json) holds the hash of every synced file. `npm run build` downloads that commit's archive, verifies each file against the lock and fails on a difference. The sync workflow [.github/workflows/sync.yml](.github/workflows/sync.yml) runs every Monday and on manual dispatch. It moves the pin on its own sync branch and opens or updates one pull request. It never merges. The design is in [ADR 0003](docs/adr/0003-document-sync-pin-lock-and-sync-workflow.md), and [ADR 0012](docs/adr/0012-sync-job-token-absent-during-build.md) keeps the job's token out of the build step.

## Deploy

The site is hosted on Vercel ([ADR 0005](docs/adr/0005-hosting-cutover-way-back-and-closed-previews.md)). The Vercel project deploys production from the branch `main`, so a merge to `main` goes live. Vercel runs `npm run build` and serves `dist/`, as [vercel.json](vercel.json) sets. Search engines may index only a Vercel production build. Previews and local builds mark every page `noindex`.

The way back is Vercel Instant Rollback to the previous production deployment. After a rollback, nothing new goes live until the owner promotes a deployment. The owner's hosting settings are in [ops/SETTINGS.md](ops/SETTINGS.md).

## License

MIT. See [LICENSE](LICENSE).
