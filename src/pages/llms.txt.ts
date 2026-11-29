import type { APIRoute } from 'astro';
import { syncedSite } from '../lib/synced.ts';

// llms.txt (TASK-052, ADR 0003 point 6): `# proofline`, then one line `- [{title}]({address})` for each synced document sorted by its Markdown address, with the
// document H1 as the title and the root-relative address of the Markdown copy. Written in both indexing modes; no date, so the build stays byte-stable.
const escapeTitle = (title: string): string => title.replace(/[\\[\]]/g, '\\$&');

export const GET: APIRoute = () => {
  const lines = syncedSite().entries
    .map((entry) => ({ markdown: entry.markdownAddress, line: `- [${escapeTitle(entry.h1)}](${entry.markdownAddress})` }))
    .sort((a, b) => (a.markdown < b.markdown ? -1 : a.markdown > b.markdown ? 1 : 0))
    .map((item) => item.line);
  return new Response(`${['# proofline', ...lines].join('\n')}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
