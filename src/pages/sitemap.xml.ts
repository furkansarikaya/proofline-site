import type { APIRoute } from 'astro';
import { indexing, pageAddresses, sitemapXml } from '../lib/indexing.ts';
import { syncedAddresses } from '../lib/synced.ts';

// The page list comes from the `.astro` files of src/pages (endpoints, the 404 page and `_` files are left out) and from the synced pages, whose routes are
// injected by astro.config.mjs and so are not in the glob. Only the keys of the glob are used.
const files = Object.keys(import.meta.glob('./**/*.astro'));

// A closed build answers with no body, so Astro writes no dist/sitemap.xml (it prints one "Skipped writing" warning).
export const GET: APIRoute = () => indexing.indexable
  ? new Response(sitemapXml(pageAddresses(files, syncedAddresses())), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } })
  : new Response(null, { status: 404 });
