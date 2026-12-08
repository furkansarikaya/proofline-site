# 0014. Generate the preview images at build time from one template and print the full social head

Status: accepted
Date: 2026-12-08

## Context

T-1 asks that every public page shows a correct, page-specific preview on LinkedIn, X, Slack, WhatsApp and Discord (TASK.md AC-1 to AC-6). ADR 0002 decided the opposite for three points:

- point 5: `og:title` equals `<title>` (69 to 120 characters on the live site) and the description is the lead cut at a word boundary with "…" plus the brand suffix ` proofline: <phrase>.` (`src/lib/meta.ts:buildDescription`);
- point 6: the evidence-word ban and the name-and-phrase test apply to `<title>` and `og:title`; with a short `og:title` of the form `<page title> · proofline` the name appears without the phrase, so the name test cannot hold for `og:title`;
- point 7: one static, text-free `public/og-default.png` and no image generation; LinkedIn shows it as a blank thumbnail (TASK.md pre-existing defect, decision: fix).

Astro 7.4.13 has no built-in preview image generator. The site fonts exist only as WOFF2 under `public/fonts/` (`docs/design/IMAGES.md`). `npm run check:determinism` hashes every file of `dist/` as bytes (`scripts/check-dist.mjs:hashTree`), so a generated image must be byte-identical across two builds. The test budget is 60 s per test file (ADR 0008).

## Decision

1. Preview images are rendered at build time by one template module, `src/lib/og-image.ts`, with Satori 0.63.2 (layout and text to SVG paths) and `@resvg/resvg-js` 2.6.2 (SVG to PNG). They are served by static endpoints: the injected route `/og/[...path].png` (one image per page: `/og` + page address + `index.png`, so `/` is `/og/index.png` and `/docs/guides/daily-use/` is `/og/docs/guides/daily-use/index.png`) and `src/pages/og-default.png.ts` (`/og-default.png`, the default image, rendered from the English home card). The route list is the site pages plus `syncedSite().entries`, so a new synced page gets its image without a code change. No PNG is committed; `public/og-default.png` is deleted and its address keeps answering with the generated default.
2. The image is 1200x630, under 1 000 000 bytes, on the dark `--frame` ground with the 13 hairlines of the 12-column grid in `--grid`, the wordmark, a small section name above the page title (home: the two-tone headline of the home content), and the gate drawing of `PipelineDiagram.astro` built from the same geometry module with the dark token values of `src/styles/tokens.css` inlined. All text sits inside the centred 1100x530 safe area. No gradient.
3. Satori reads the committed WOFF2 files of `public/fonts/` directly (Stack Sans Headline 400 and JetBrains Mono 500, the latin and latin-ext subset of each, so the Turkish letters are covered). No font copy is added. A glyph that no loaded font holds fails the build.
4. The bytes are deterministic: no system font is loaded by resvg (all text is already paths), the inputs are fixed files of the repository, and the render options are constants. A content-addressed cache under `node_modules/.astro/proofline-og/` (removed by the determinism check's clean step) lets the many builds of the test suite reuse an image whose inputs did not change.
5. `og:title` and `twitter:title` are `<page title> · proofline` (synced pages: the H1); the two home pages use `proofline: <phrase>`. `<title>` is unchanged. For `og:title` the name-and-phrase test of ADR 0002 point 6 does not apply; the evidence-word ban still applies, because `og:title` holds the same page title as `<title>`.
6. Descriptions carry no brand suffix and are 120 to 160 characters, end with `.`, `!` or `?`, never with "…", and are unique across pages. Site pages write theirs by hand: a `description` key in each content file (home, get started, trust, Claude Code and Codex, contact, both languages), a `description` text for the two docs homes and the skill catalogue in `src/lib/docs-home.ts`, and one for the not-found page in `src/lib/not-found.ts`. Synced pages derive theirs from the lead (skill frontmatter `description`, else the first paragraph): whole sentences first, then, when no run of whole sentences lands in the range, the sentence that crosses 160 is closed early at a clause mark or, failing that, at a phrase boundary, with a full stop. A phrase boundary is a point where the words kept end a complete phrase and never a verb that waits for its object, a participle or an adjective that waits for its noun: before `and`, `or`, `plus`, `of` or `per`, after a closed bracket, or before a preposition, determiner or relative word when the last words kept are a noun phrase (a determiner within the two words before the last one). A page whose text cannot give 120 characters fails the build, naming the page.
7. The head also prints `og:url` (equal to the canonical link, printed exactly when it is), `og:type` (`article` under `/docs/` and `/tr/docs/`, else `website`), `og:site_name` = `proofline`, `og:locale` (`en_US`, `tr_TR`), `og:locale:alternate` (the other locale, exactly when hreflang alternates exist), `og:image:width` 1200, `og:image:height` 630, `og:image:type` `image/png`, a page-specific `og:image:alt`, and `twitter:card` = `summary_large_image` with `twitter:title`, `twitter:description`, `twitter:image`, `twitter:image:alt` equal to their `og:` counterparts. `npm run build` checks all of it in `check-dist guards`.
8. ADR 0002 point 5 (its `og:title` and description parts), point 6 (only for `og:title`) and point 7 are superseded by this ADR; each is marked in place and its text is kept. The rest of ADR 0002 stays in force.

## Alternatives considered

- A Playwright screenshot of an HTML template: Playwright is already a dev dependency, but the build would need a Chromium download in every Vercel build and a browser start per build; the CI job already spends its time budget on the browser checks (ADR 0008). Rejected.
- `sharp` rasterising an SVG template: `sharp` 0.35.5 is only an optional dependency of astro (`package-lock.json:4849`), and its SVG text goes through librsvg and the host's fonts, so the site's fonts would not be used and the bytes would depend on the host. Rejected.
- `@vercel/og`: it wraps Satori and resvg (WASM) for edge runtimes; a static build gains nothing from the wrapper and would add a third package. Rejected.
- Keep one static image (ADR 0002 point 7), with text drawn by hand: the owner asked for one template and per-page images that new docs pages get automatically. Rejected.
- Committed TTF copies of the fonts for Satori: needed only if Satori could not read WOFF2; Satori 0.63.2 documents TTF, OTF, WOFF and WOFF2, so copies would add files and ledger rows for nothing. Rejected; kept as the fallback if the WOFF2 subsets fail the glyph test.
- Hand-written descriptions for every synced page: about 50 texts kept in the site repository, and a new synced page would get none without a code or content change (AC-4). Rejected for this task; the derivation is the default.
- Keep `og:title` equal to `<title>`: 69 to 120 characters, longer than the room LinkedIn and X show; the owner asked for short titles. Rejected.

## Consequences

- Easier: every page, including a new synced page, gets its own image and full tag set from one place; the default image is no longer blank.
- Harder: the build renders about 64 PNG files (a cost per build that the cache keeps out of the repeated test builds); two new dependencies with an MPL-2.0 licence, one of them a native binary per platform (`@resvg/resvg-js-linux-x64-gnu` on CI and Vercel).
- Each English content file gains a `description`, which changes its hash: the five Turkish content files are stamped again (ADR 0002 point 4) once their descriptions are confirmed.
- PNG bytes are compared between two builds on one machine; they are not promised to be equal across CPU architectures.
- `docs/design/ARCHITECTURE.md` (the static `og-default.png` asset, the ADR 0002 row for the preview image) and `docs/design/IMAGES.md` (the sentence on `og-default.png`) are updated to name this ADR.

## Evidence

- verified: `npm view satori@0.63.2 readme`: "Satori supports four font formats: TTF, OTF, WOFF and WOFF2"; the same line in 0.55.5 and 0.60.3; latest is 0.64.3 (2026-12-01).
- verified: `npm view @resvg/resvg-js version`: 2.6.2 (2.7.0 exists only as alpha); prebuilt binaries for linux-x64-gnu and darwin-arm64 among its optional dependencies; licence MPL-2.0 for both packages.
- verified: the derivation rule run over `syncedSite().entries` at base 46d29297 gives 120 to 160 characters for all 50 synced pages, all distinct: 10 at a sentence boundary and 40 closed early at a clause mark or a phrase boundary; a first rule that only avoided function words left six descriptions ending on a cut phrase (`critical`, `written`, `existing`, `diff`, `marks`, `headless`), and the phrase boundary rule above replaced it.
- verified: `src/styles/tokens.css:58` `:root[data-theme="dark"]` holds `--frame #111416`, `--ink #e8e4dc`, `--muted #979c9f`, `--accent #4aa3b8`, `--block #e0354a`, `--grid rgba(232, 228, 220, 0.07)`.
- unverified until implemented: the two WOFF2 subsets of one family resolve Turkish letters together in Satori (AS-1 replaced); PNG bytes equal across two builds (AS-2); the test files stay within 60 s (AS-5).
