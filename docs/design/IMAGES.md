# Image and font ledger

Every raster image and every self-hosted font file of the site, one row for each file (not for each page). A row is valid only with a file, a licence and a credit (images) or a source (fonts).

## Images

| file | source_url | license | credit | used_in |
|---|---|---|---|---|

No raster image is rendered on a page. `public/og-default.png` is the text-free preview image of ADR 0002 point 7: it is used only in `og:image` (set in `src/lib/meta.ts`), never drawn on a page, so it has no row.

## Fonts

The licence text of each family is in `public/fonts/` (`OFL-*.txt`); its first line names the project address given as the source. All ten files are loaded by the `@font-face` rules of `src/styles/base.css` on every page.

| file | family | license | source | used_in |
|---|---|---|---|---|
| fonts/stack-sans-headline-latin-400.woff2 | Stack Sans Headline | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, headlines (base.css) |
| fonts/stack-sans-headline-latin-ext-400.woff2 | Stack Sans Headline | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, headlines (base.css) |
| fonts/stack-sans-text-latin-400.woff2 | Stack Sans Text | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, body text (base.css) |
| fonts/stack-sans-text-latin-ext-400.woff2 | Stack Sans Text | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, body text (base.css) |
| fonts/stack-sans-text-latin-500.woff2 | Stack Sans Text | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, body text (base.css) |
| fonts/stack-sans-text-latin-ext-500.woff2 | Stack Sans Text | OFL-1.1 | https://github.com/DylanYoungKoto/Stack-Sans | every page, body text (base.css) |
| fonts/jetbrains-mono-latin-400.woff2 | JetBrains Mono | OFL-1.1 | https://github.com/JetBrains/JetBrainsMono | every page, code and command blocks (base.css) |
| fonts/jetbrains-mono-latin-ext-400.woff2 | JetBrains Mono | OFL-1.1 | https://github.com/JetBrains/JetBrainsMono | every page, code and command blocks (base.css) |
| fonts/jetbrains-mono-latin-500.woff2 | JetBrains Mono | OFL-1.1 | https://github.com/JetBrains/JetBrainsMono | every page, code and command blocks (base.css) |
| fonts/jetbrains-mono-latin-ext-500.woff2 | JetBrains Mono | OFL-1.1 | https://github.com/JetBrains/JetBrainsMono | every page, code and command blocks (base.css) |
