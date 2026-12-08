// The navigation data of the docs surface (TASK-053, DESIGN-docs "Page structure", "Provenance" and "Copy"): the documentation tree with its groups, its order and its
// English-only tags, the page that comes before and the one that comes after a page, the links of the page foot, the provenance row and the texts of the surface in both
// languages. DocsLayout.astro and the four components read these functions; nothing here reads a file, so a test calls them with a site read from a fixture.
// Erasable TypeScript only and relative imports spelled with `.ts`, so Vite (the Astro build) and Node type stripping (`node --test`) load this file.
import type { Lang } from './meta.ts';
import { REPO_URL } from './nav.ts';
import type { SyncedEntry, SyncedSite } from './synced.ts';

/** The address of a file of the proofline repository on its `main` branch, in the editor of the host. */
export const EDIT_BASE = `${REPO_URL}/edit/main/`;

const SKILL = /^skills\/[^/]+\/SKILL\.md$/;
/** The two pages of the group "Reference", in this order (proof first, as the sample shows them). */
const REFERENCE = ['/docs/proof/', '/docs/limits/'];

export interface DocsText {
  readonly skip: string;
  readonly siteName: string;
  readonly treeName: string;
  readonly outlineName: string;
  readonly menuTree: string;
  readonly menuOutline: string;
  readonly home: string;
  readonly catalogue: string;
  readonly guides: string;
  readonly concepts: string;
  readonly skills: string;
  readonly reference: string;
  readonly edit: string;
  readonly markdown: string;
  readonly previous: string;
  readonly next: string;
}

const TEXT: Readonly<Record<Lang, DocsText>> = {
  en: {
    skip: 'Skip to the text', siteName: 'Site', treeName: 'Documentation', outlineName: 'On this page', menuTree: 'Docs', menuOutline: 'On this page',
    home: 'Docs home', catalogue: 'Skill catalogue', guides: 'Guides', concepts: 'Concepts', skills: 'Skills', reference: 'Reference',
    edit: 'Edit source', markdown: 'Markdown version', previous: 'Previous', next: 'Next',
  },
  tr: {
    skip: 'Metne geç', siteName: 'Site', treeName: 'Belgeler', outlineName: 'Bu sayfada', menuTree: 'Belgeler', menuOutline: 'Bu sayfada',
    home: 'Belgeler ana sayfası', catalogue: 'Skill kataloğu', guides: 'Kılavuzlar', concepts: 'Kavramlar', skills: "Skill'ler", reference: 'Başvuru',
    edit: 'Kaynakta düzenle', markdown: 'Markdown sürümü', previous: 'Önceki', next: 'Sonraki',
  },
};

/** The texts of the docs surface for a language (the Copy table of docs/design/DESIGN-docs.md). */
export function docsText(lang: Lang): DocsText {
  return TEXT[lang];
}

/**
 * The section word of a page for its preview image (ADR 0014): the word of the docs group the address belongs to, in the language of the page, from the words the docs surface prints.
 * Guides, concepts and skill pages have their group; the proof and limits pages are the reference; the docs homes, the catalogue and any other docs address are "Docs"; every page
 * written for the site is "Site". The Turkish prefix is dropped first, so `/tr/docs/guides/x/` is a guide.
 */
export function sectionOf(page: string, lang: Lang): string {
  const text = TEXT[lang];
  const address = page.startsWith('/tr/') ? page.slice(3) : page;
  if (address.startsWith('/docs/guides/')) return text.guides;
  if (address.startsWith('/docs/concepts/')) return text.concepts;
  if (address.startsWith('/docs/skills/') && address !== '/docs/skills/') return text.skills;
  if (REFERENCE.includes(address)) return text.reference;
  if (address.startsWith('/docs/')) return text.menuTree;
  return text.siteName;
}

export interface TreeLink {
  /** The address of the page, or null for an entry whose page is not built: it is shown as plain text, with no link. */
  readonly href: string | null;
  readonly label: string;
  /** True for a page that exists in English only, seen from the Turkish tree: the link goes to the English address and carries the tag `EN`. */
  readonly english: boolean;
  /** True for the page being shown. */
  readonly current: boolean;
  /** True for a skill name, which the reader types and so is set in the mono face. */
  readonly mono: boolean;
}

export interface TreeGroup {
  readonly id: 'top' | 'guides' | 'concepts' | 'skills' | 'reference';
  /** The title of the group, null for the top list. The title of the skills group holds its count. */
  readonly title: string | null;
  /** The number of skills, counted from the synced files; null for any other group. */
  readonly count: number | null;
  readonly links: readonly TreeLink[];
}

export interface DocsTree {
  /** The accessible name of the tree. */
  readonly name: string;
  readonly groups: readonly TreeGroup[];
}

/**
 * The documentation tree of a language: the top list (the docs home and the skill catalogue), then the guides, the concepts, the skills and the reference pages, each
 * group sorted by page address. The Turkish tree lists every English page: a page with a Turkish version (the two guides, first in their group) links its `/tr/` address,
 * any other links its English address and is marked `english`. The count of the skills is the number of `skills/<name>/SKILL.md` files of the lock (the entries of the
 * site), never a typed number. The docs home and the catalogue are pages of a later task: both are always listed, in this order, and `built` lists the addresses that are
 * built. An entry whose address is outside it has `href` null (the tree shows it as plain text, since a link to a page that is not built would fail the link check);
 * `null` treats both as built.
 */
export function docsTree(site: SyncedSite, lang: Lang, current: string, built: readonly string[] | null = null): DocsTree {
  const text = TEXT[lang];
  const byAddress = new Map(site.entries.map((entry) => [entry.address, entry]));
  const turkishOf = new Map(site.pairs.map((pair) => [pair.en, pair.tr]));
  const english = site.entries.filter((entry) => entry.lang === 'en');

  const linkOf = (entry: SyncedEntry, mono = false): TreeLink => {
    const turkish = lang === 'tr' ? byAddress.get(turkishOf.get(entry.address) ?? '') : undefined;
    if (turkish !== undefined) return { href: turkish.address, label: turkish.h1, english: false, current: turkish.address === current, mono };
    return { href: entry.address, label: mono && entry.skill !== null ? entry.skill.name : entry.h1, english: lang === 'tr', current: entry.address === current, mono };
  };
  const under = (prefix: string): SyncedEntry[] => english.filter((entry) => entry.address.startsWith(prefix));
  const hasTurkish = (entry: SyncedEntry): number => (lang === 'tr' && turkishOf.has(entry.address) ? 0 : 1);

  const homeAddress = lang === 'en' ? '/docs/' : '/tr/docs/';
  const isBuilt = (address: string): boolean => built === null || built.includes(address);
  const top: TreeLink[] = [
    { href: isBuilt(homeAddress) ? homeAddress : null, label: text.home, english: false, current: current === homeAddress && isBuilt(homeAddress), mono: false },
    { href: isBuilt('/docs/skills/') ? '/docs/skills/' : null, label: text.catalogue, english: lang === 'tr', current: current === '/docs/skills/' && isBuilt('/docs/skills/'), mono: false },
  ];

  const skills = english.filter((entry) => SKILL.test(entry.path));
  const guides = under('/docs/guides/').sort((a, b) => hasTurkish(a) - hasTurkish(b));
  const reference = REFERENCE.flatMap((address) => english.filter((entry) => entry.address === address));

  return {
    name: text.treeName,
    groups: [
      { id: 'top', title: null, count: null, links: top },
      { id: 'guides', title: text.guides, count: null, links: guides.map((entry) => linkOf(entry)) },
      { id: 'concepts', title: text.concepts, count: null, links: under('/docs/concepts/').map((entry) => linkOf(entry)) },
      { id: 'skills', title: `${text.skills} (${skills.length})`, count: skills.length, links: skills.map((entry) => linkOf(entry, true)) },
      { id: 'reference', title: text.reference, count: null, links: reference.map((entry) => linkOf(entry)) },
    ],
  };
}

export interface Neighbour {
  readonly href: string;
  /** The H1 of the page. */
  readonly title: string;
  /** True for an English page seen from the Turkish tree. */
  readonly english: boolean;
}

/**
 * The page before and the page after a page, in the order of the tree from top to bottom across its groups (the top list is no part of it). The first page has no
 * previous page and the last has no next page; a page outside the tree (the docs home) has neither.
 */
export function neighbours(site: SyncedSite, lang: Lang, current: string): { prev: Neighbour | null; next: Neighbour | null } {
  const order = docsTree(site, lang, current).groups.filter((group) => group.id !== 'top').flatMap((group) => group.links).filter((link) => link.href !== null);
  const at = order.findIndex((link) => link.href === current);
  const of = (link: TreeLink | undefined): Neighbour | null => (link === undefined ? null : { href: link.href, title: link.label, english: link.english });
  if (at === -1) return { prev: null, next: null };
  return { prev: of(order[at - 1]), next: of(order[at + 1]) };
}

/** The two links of the page foot: the file on the `main` branch in the editor of the host, and the Markdown copy of the page. */
export function footLinks(entry: Pick<SyncedEntry, 'path' | 'markdownAddress'>): { edit: string; markdown: string } {
  return { edit: `${EDIT_BASE}${entry.path}`, markdown: entry.markdownAddress };
}

/** The provenance row under the H1: the tag of the pin, or the 7 characters of the commit when the pin has no tag. A blob id or the whole commit is never shown. */
export function provenance(entry: Pick<SyncedEntry, 'lang' | 'tag' | 'shortCommit'>): string {
  const reference = entry.tag || entry.shortCommit;
  return entry.lang === 'en' ? `Taken from proofline ${reference}` : `proofline ${reference} sürümünden alındı`;
}
