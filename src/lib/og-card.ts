// What each preview image says (T-1, ADR 0014): the card of a page, the alt text that describes it and the card list of the synced pages. The head (src/layouts/Base.astro) and the image
// endpoints (src/routes/og-image.ts, src/pages/og-default.png.ts) both read this file, so the picture and its `og:image:alt` cannot differ. It draws nothing and imports no renderer:
// src/lib/og-image.ts renders a card, and satori and resvg stay out of the chunk of every page. Erasable TypeScript only and relative imports spelled with `.ts`.
import { sectionOf } from './docs-nav.ts';
import { NAME, OG_DEFAULT_PATH, ogImagePath } from './meta.ts';
import type { Lang, OgCard, PageTitle } from './meta.ts';
import type { SyncedSite } from './synced.ts';

/** The two parts of the home headline, as the home content files hold them: the muted part first, then the ink part. */
export interface Headline {
  readonly muted: string;
  readonly ink: string;
}

type CardFields = OgCard extends infer C ? (C extends unknown ? Omit<C, 'alt'> : never) : never;

/** The `og:image:alt` of a card: a home or default card is the name and the headline, a page card its section word, a colon and its title. */
export function cardAlt(card: CardFields): string {
  return card.kind === 'home' ? `${NAME}: ${card.muted} ${card.ink}` : `${card.section}: ${card.title}`;
}

/** The home card of a language (also the default image): the wordmark, the two-tone headline and the gate drawing, with no section label. */
export function homeCard(lang: Lang, page: string, headline: Headline): OgCard {
  const fields = { kind: 'home' as const, lang, page, muted: headline.muted, ink: headline.ink };
  return { ...fields, alt: cardAlt(fields) };
}

/**
 * The card of a page. The two home pages and the not-found page (whose image is the default one) show the headline the page passes; every other page shows its section word
 * (`sectionOf` of src/lib/docs-nav.ts) above its title, the site-written title or the synced H1.
 */
export function pageCard(page: string, lang: Lang, title: PageTitle, headline?: Headline): OgCard {
  if (title.kind === 'home' || ogImagePath(page) === OG_DEFAULT_PATH) {
    if (headline === undefined) throw new Error(`${page}: a home or default card needs the headline of the home content`);
    return homeCard(lang, page, headline);
  }
  const fields = { kind: 'page' as const, lang, page, section: sectionOf(page, lang), title: title.kind === 'site' ? title.text : title.h1 };
  return { ...fields, alt: cardAlt(fields) };
}

export interface OgRoute {
  /** The page address the image belongs to. */
  readonly page: string;
  /** The address of the image file, as `og:image` prints it after the origin. */
  readonly path: string;
  readonly card: OgCard;
}

/** The cards of the synced pages: one for each entry of the manifest, so a page added to the lock gets its card and its image address with no change of code. */
export function syncedCards(site: Pick<SyncedSite, 'entries'>): { page: string; card: OgCard }[] {
  return site.entries.map((entry) => ({ page: entry.address, card: pageCard(entry.address, entry.lang, { kind: 'synced', h1: entry.h1 }) }));
}

/** The image routes: the cards of the pages written for the site followed by the cards of the synced pages. Two cards for one page address throw. */
export function ogRoutes(siteCards: readonly { page: string; card: OgCard }[], site: Pick<SyncedSite, 'entries'>): OgRoute[] {
  const routes = [...siteCards, ...syncedCards(site)].map(({ page, card }) => ({ page, path: ogImagePath(page), card }));
  const seen = new Set<string>();
  for (const route of routes) {
    if (seen.has(route.path)) throw new Error(`og image: two cards for ${route.page}`);
    seen.add(route.path);
  }
  return routes;
}

/** The `path` parameter of the injected route `/og/[...path].png` for a page address: `/` is `index`, `/tr/` is `tr/index`, `/docs/x/` is `docs/x/index`. */
export function ogParam(page: string): string {
  return `${page.slice(1)}index`;
}
