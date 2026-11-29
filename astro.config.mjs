import { defineConfig } from 'astro/config';
import { indexing, logLines } from './src/lib/indexing.ts';

export default defineConfig({
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'directory', inlineStylesheets: 'never' },
  i18n: {
    locales: ['en', 'tr'],
    defaultLocale: 'en',
    routing: { prefixDefaultLocale: false },
  },
  integrations: [
    {
      // The synced pages and their Markdown copies (TASK-052): the routes are injected, so no file under src/pages holds brackets; their paths come from the
      // manifest of src/lib/synced.ts through getStaticPaths in each entry file.
      name: 'proofline-synced-routes',
      hooks: {
        'astro:config:setup': ({ injectRoute }) => {
          injectRoute({ pattern: '/docs/[...path]', entrypoint: new URL('./src/routes/synced-page.astro', import.meta.url) });
          injectRoute({ pattern: '/tr/docs/guides/[slug]', entrypoint: new URL('./src/routes/guide-page.astro', import.meta.url) });
          injectRoute({ pattern: '/[...path].md', entrypoint: new URL('./src/routes/markdown-copy.ts', import.meta.url) });
        },
      },
    },
    {
      // Prints the indexing mode and the two verification states once per build, never a value (TASK-006, ADR 0005 point 6).
      name: 'proofline-indexing',
      hooks: { 'astro:build:start': () => { for (const line of logLines(indexing)) console.log(line); } },
    },
  ],
});
