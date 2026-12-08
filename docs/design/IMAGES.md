# Image and font ledger

Every raster image and every self-hosted font file of the site, one row for each file (not for each page). A row is valid only with a file, a licence and a credit (images) or a source (fonts).

## Images

| file | source_url | license | credit | used_in |
|---|---|---|---|---|

No raster image is rendered on a page. The preview images are generated at build time by `src/lib/og-image.ts` (ADR 0014), served at `/og/.../index.png` and `/og-default.png`, and used only in `og:image` and `twitter:image` (set in `src/lib/meta.ts`), never drawn on a page, so they have no row; no PNG file is committed. The generated images use the Stack Sans Headline and JetBrains Mono files below and the dark colours of `src/styles/tokens.css`.

## Fonts

The licence text of each family is in `public/fonts/` (`OFL-*.txt`); its first line names the project address given as the source. All ten files are loaded by the `@font-face` rules of `src/styles/base.css` on every page; the Stack Sans Headline 400 and JetBrains Mono 500 files (latin and latin-ext) are also read by `src/lib/og-image.ts` for the preview images.

| file | family | license | source | used_in |
|---|---|---|---|---|
| fonts/stack-sans-headline-latin-400.woff2 | Stack Sans Headline | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, headlines (base.css), and the preview images (src/lib/og-image.ts) |
| fonts/stack-sans-headline-latin-ext-400.woff2 | Stack Sans Headline | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, headlines (base.css), and the preview images (src/lib/og-image.ts) |
| fonts/stack-sans-text-latin-400.woff2 | Stack Sans Text | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, body text (base.css) |
| fonts/stack-sans-text-latin-ext-400.woff2 | Stack Sans Text | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, body text (base.css) |
| fonts/stack-sans-text-latin-500.woff2 | Stack Sans Text | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, body text (base.css) |
| fonts/stack-sans-text-latin-ext-500.woff2 | Stack Sans Text | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, body text (base.css) |
| fonts/jetbrains-mono-latin-400.woff2 | JetBrains Mono | OFL-1.1 | https://github.com/JetBrains/JetBrainsMono | every page, code and command blocks (base.css) |
| fonts/jetbrains-mono-latin-ext-400.woff2 | JetBrains Mono | OFL-1.1 | https://github.com/JetBrains/JetBrainsMono | every page, code and command blocks (base.css) |
| fonts/jetbrains-mono-latin-500.woff2 | JetBrains Mono | OFL-1.1 | https://github.com/JetBrains/JetBrainsMono | every page, code and command blocks (base.css), and the preview images (src/lib/og-image.ts) |
| fonts/jetbrains-mono-latin-ext-500.woff2 | JetBrains Mono | OFL-1.1 | https://github.com/JetBrains/JetBrainsMono | every page, code and command blocks (base.css), and the preview images (src/lib/og-image.ts) |
