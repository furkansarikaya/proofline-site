import type { APIRoute, GetStaticPaths } from 'astro';
import { frontmatter as claudeEn } from '../content/pages/en/claude-code-and-codex.md';
import { frontmatter as contactEn } from '../content/pages/en/contact.md';
import { frontmatter as getStartedEn } from '../content/pages/en/get-started.md';
import { frontmatter as homeEn } from '../content/pages/en/home.md';
import { frontmatter as trustEn } from '../content/pages/en/trust.md';
import { frontmatter as claudeTr } from '../content/pages/tr/claude-code-ve-codex.md';
import { frontmatter as contactTr } from '../content/pages/tr/iletisim.md';
import { frontmatter as getStartedTr } from '../content/pages/tr/baslarken.md';
import { frontmatter as homeTr } from '../content/pages/tr/home.md';
import { frontmatter as trustTr } from '../content/pages/tr/guven.md';
import { readAgentsContent } from '../lib/agents.ts';
import { readContactContent } from '../lib/contact.ts';
import { docsText } from '../lib/docs-nav.ts';
import { homeText } from '../lib/docs-home.ts';
import { readGetStartedContent } from '../lib/get-started.ts';
import { ogParam, ogRoutes, pageCard } from '../lib/og-card.ts';
import { renderOgImage } from '../lib/og-image.ts';
import type { OgCard } from '../lib/meta.ts';
import { syncedSite } from '../lib/synced.ts';
import { readTrustContent } from '../lib/trust.ts';

// The preview image of every page (T-1, ADR 0014), at `/og` + the page address + `index.png`. The route `/og/[...path].png` is injected by astro.config.mjs. The pages written for the
// site are listed here, because their titles live in Markdown files that only Vite reads; the synced pages come from the manifest, so a page added to the lock has its image with no change
// of code. The guard of `npm run build` (scripts/lib/social.mjs) fails when a page's `og:image` file is missing, so a page added to this list's source and not to it cannot ship.
const siteTitles = (lang: 'en' | 'tr') => ({
  getStarted: readGetStartedContent(lang === 'en' ? getStartedEn : getStartedTr).title,
  trust: readTrustContent(lang === 'en' ? trustEn : trustTr).title,
  agents: readAgentsContent(lang === 'en' ? claudeEn : claudeTr, lang).title,
  contact: readContactContent(lang === 'en' ? contactEn : contactTr).title,
});

/** The cards of the 13 pages written for the site: both homes, the four pages of each language, both docs homes and the skill catalogue. */
function siteCards(): { page: string; card: OgCard }[] {
  const en = siteTitles('en');
  const tr = siteTitles('tr');
  const site = (page: string, lang: 'en' | 'tr', text: string) => ({ page, card: pageCard(page, lang, { kind: 'site', text }) });
  return [
    { page: '/', card: pageCard('/', 'en', { kind: 'home' }, homeEn.headline) },
    { page: '/tr/', card: pageCard('/tr/', 'tr', { kind: 'home' }, homeTr.headline) },
    site('/get-started/', 'en', en.getStarted),
    site('/tr/baslarken/', 'tr', tr.getStarted),
    site('/trust/', 'en', en.trust),
    site('/tr/guven/', 'tr', tr.trust),
    site('/claude-code-and-codex/', 'en', en.agents),
    site('/tr/claude-code-ve-codex/', 'tr', tr.agents),
    site('/contact/', 'en', en.contact),
    site('/tr/iletisim/', 'tr', tr.contact),
    site('/docs/', 'en', homeText('en').title),
    site('/tr/docs/', 'tr', homeText('tr').title),
    site('/docs/skills/', 'en', docsText('en').catalogue),
  ];
}

export const getStaticPaths: GetStaticPaths = () => ogRoutes(siteCards(), syncedSite()).map((route) => ({
  params: { path: ogParam(route.page) },
  props: { card: route.card },
}));

export const GET: APIRoute = async ({ props }) => new Response(await renderOgImage(props.card as OgCard), { headers: { 'Content-Type': 'image/png' } });
