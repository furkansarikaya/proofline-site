import type { APIRoute, GetStaticPaths } from 'astro';
import { syncedSite } from '../lib/synced.ts';

// The Markdown copy of every synced document (TASK-052, ADR 0003 point 6), at the page address with `.md` in place of the trailing slash. The route `/[...path].md`
// is injected by astro.config.mjs; the paths come from the manifest only, so no copy exists for a page written for the site and there is no index.md.
export const getStaticPaths: GetStaticPaths = () => syncedSite().entries.map((entry) => ({
  params: { path: entry.markdownAddress.slice(1, -'.md'.length) },
  props: { copy: entry.copy },
}));

export const GET: APIRoute = ({ props }) => new Response(props.copy as string, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
