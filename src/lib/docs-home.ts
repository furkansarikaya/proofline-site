// The data of the docs home pages and the skill catalogue (TASK-054, GH-45, ADR 0002 points 5 and 8, ADR 0003, DESIGN-docs "Layout rules" bullet "Catalogue" and "Gaps"): the groups
// of links of "/docs/" and of "/tr/docs/", the rows of the catalogue, the texts of the three pages in both languages and the entry the docs layout reads for a page that has no
// source file. Every list is computed from the synced site, so no count is typed anywhere: a number printed on a page is the length of a list read from the lock. The Turkish home
// lists the two Turkish guides first and then every English-only page as a link to its English address (FR-17: marked, never hidden). Nothing here reads a file.
// Erasable TypeScript only and relative imports spelled with `.ts`, so Vite (the Astro build) and Node type stripping (`node --test`) load this file.
import { docsText, docsTree } from './docs-nav.ts';
import type { Lang } from './meta.ts';
import { DOCS_SHORT_COMMIT } from './synced.ts';
import type { SyncedEntry, SyncedSite } from './synced.ts';

export interface HomeLink {
  readonly href: string;
  /** The text of the link: the title of the page, or the name of a skill. */
  readonly label: string;
  /** True for a skill name, which the reader types and so is set in the mono face. */
  readonly mono: boolean;
  /** True for a page that exists in English only, seen from the Turkish home: its text, its tag and its hidden words carry `lang="en"` and the words of the page language. */
  readonly english: boolean;
}

export interface HomeGroup {
  /** The id of the heading of the group; the outline and the links `/docs/#concepts` read it. */
  readonly id: 'guides' | 'concepts' | 'reference' | 'skills' | 'english';
  readonly title: string;
  readonly links: readonly HomeLink[];
  /** The line that opens the group of skills (a link to the catalogue); null for any other group. */
  readonly catalogue: HomeLink | null;
}

export interface HomeText {
  /** The H1 and the page title. */
  readonly title: string;
  /** The one sentence about what the documents are; it is also the lead of the meta description. */
  readonly sentence: string;
  /** The meta description of the page (ADR 0014 point 6): hand-written, 120 to 160 characters, checked by `checkDescription` when the head is built. */
  readonly description: string;
  /** The words that follow the link to /llms.txt, which makes the second line of the page. */
  readonly llms: string;
  /** The heading of the English-only list of the Turkish home (it holds the word the criterion names). */
  readonly englishHeading: string;
  /** The visually hidden words after the English title and its tag, so the item text says the page is in English. */
  readonly englishNote: string;
}

const TEXT: Readonly<Record<Lang, HomeText>> = {
  en: {
    title: 'Documentation',
    sentence: 'proofline is a deterministic engineering team for coding agents, and these documents hold its guides, concepts, proof and limits, and a page for each of its skills.',
    description: 'The proofline documents: guides, concepts, the proof and limits pages and one page for each skill, with an llms.txt file that lists every page for agents.',
    llms: ' lists every page with its Markdown address, for agents.',
    englishHeading: '',
    englishNote: '',
  },
  tr: {
    title: 'Belgeler',
    sentence: "proofline, kodlama ajanları için deterministik bir mühendislik ekibidir; bu belgeler kılavuzlarını, kavramlarını, kanıt ve sınır sayfalarını ve her skill'in sayfasını içerir.",
    description: "proofline belgeleri: kılavuzlar, kavramlar, kanıt ve sınır sayfaları ile her skill için bir sayfa; llms.txt her sayfayı ajanlar için listeler.",
    llms: ' her sayfayı Markdown adresiyle listeler; ajanlar içindir.',
    englishHeading: 'İngilizce sayfalar',
    englishNote: ', İngilizce sayfa',
  },
};

/** The texts of the docs home of a language (the run files hold English only; the Turkish copy is product text from the assignment). */
export function homeText(lang: Lang): HomeText {
  return TEXT[lang];
}

/** The address of the file that lists every page with its Markdown address, linked from both homes (ADR 0003). */
export const LLMS = '/llms.txt';

/** The line that opens the group of skills: a link to the catalogue. Its text is the English one in both languages (there is no Turkish catalogue page, FR-17). */
const catalogueLink = (lang: Lang): HomeLink => ({ href: '/docs/skills/', label: docsText('en').catalogue, mono: false, english: lang === 'tr' });

/**
 * The groups of links of a docs home, in the order the page prints them. English: Guides, Concepts, Reference (proof and limits) and Skills (a catalogue line, then every skill
 * name), each in the order of the documentation tree, a group with no page left out. Turkish: the Turkish guides, then one group of every English-only page (the catalogue, the
 * English guides, the concepts, proof and limits, the skills) each as a link to its English address.
 */
export function docsHomeGroups(site: SyncedSite, lang: Lang): HomeGroup[] {
  const text = docsText(lang);
  const tree = docsTree(site, lang, lang === 'en' ? '/docs/' : '/tr/docs/');
  const links = (id: string, wanted: (link: { english: boolean }) => boolean): HomeLink[] =>
    (tree.groups.find((group) => group.id === id)?.links ?? [])
      .filter((link) => link.href !== null && wanted(link))
      .map((link) => ({ href: link.href as string, label: link.label, mono: link.mono, english: link.english }));
  const any = () => true;

  if (lang === 'en') {
    const groups: HomeGroup[] = [
      { id: 'guides', title: text.guides, links: links('guides', any), catalogue: null },
      { id: 'concepts', title: text.concepts, links: links('concepts', any), catalogue: null },
      { id: 'reference', title: text.reference, links: links('reference', any), catalogue: null },
      { id: 'skills', title: text.skills, links: links('skills', any), catalogue: catalogueLink(lang) },
    ];
    return groups.filter((group) => group.links.length > 0);
  }

  const english = (link: { english: boolean }): boolean => link.english;
  const only = [catalogueLink(lang), ...links('guides', english),...links('concepts', english), ...links('reference', english), ...links('skills', english)];
  const groups: HomeGroup[] = [
    { id: 'guides', title: text.guides, links: links('guides', (link) => !link.english), catalogue: null },
    { id: 'english', title: TEXT.tr.englishHeading, links: only, catalogue: null },
  ];
  return groups.filter((group) => group.links.length > 0);
}

export interface CatalogueRow {
  readonly name: string;
  readonly address: string;
  /** The first sentence of the description. */
  readonly sentence: string;
}

/** The rows of the catalogue: one for each skill of the lock, sorted by name. */
export function catalogueRows(site: SyncedSite): CatalogueRow[] {
  return site.entries
    .flatMap((entry) => (entry.skill === null || entry.skillMeta === null ? [] : [{ name: entry.skill.name, address: entry.address, sentence: entry.skillMeta.sentence }]))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The lead of the catalogue, which is also the source of its meta description: the count is the number of rows read from the lock. */
export function catalogueLead(count: number): string {
  return `proofline ships ${count} ${count === 1 ? 'skill' : 'skills'}. A skill is one method with one rule, run by a role of the workflow.`;
}

/** The meta description of the catalogue (ADR 0014 point 6): the count is the number of rows read from the lock; for any count from 1 to 999 the text stays within 120 to 160 characters. */
export function catalogueDescription(count: number): string {
  return `proofline ships ${count} ${count === 1 ? 'skill' : 'skills'}: one list with a sentence for each, where a skill is one method with one rule, run by a role of the workflow.`;
}

/**
 * The entry the docs layout reads for a page that has no source file (the docs home pages and the catalogue): the tree, the outline and the provenance row take the language,
 * the address, the headings and the pin from it. An empty `path` is what tells the page foot to leave itself out (its edit link points at a source file).
 */
export function docsPageEntry(
  site: SyncedSite,
  page: { readonly lang: Lang; readonly address: string; readonly h1: string; readonly lead: string; readonly description: string; readonly headings?: SyncedEntry['headings'] },
): SyncedEntry {
  return {
    path: '', address: page.address, markdownAddress: '', lang: page.lang, h1: page.h1, lead: page.lead, description: page.description, head: '', body: '', provenance: '', tag: site.pin.tag, shortCommit: site.pin.commit.slice(0, DOCS_SHORT_COMMIT),
    headings: page.headings ?? [], fences: [], copy: '', skill: null, skillMeta: null, note: null,
  };
}

/** The outline entries of a docs home: its group headings, in the order of the page. */
export function homeHeadings(groups: readonly HomeGroup[]): SyncedEntry['headings'] {
  return groups.map((group) => ({ depth: 2, text: group.title, id: group.id }));
}
