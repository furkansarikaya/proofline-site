// The synced page manifest (TASK-052, ADR 0002 points 2 to 5, ADR 0003 points 4 to 7): every document of the synced set read from the cached, locked files,
// its page, its Markdown copy, its provenance sentence, the guide pairs of the Turkish headers and the skills index. The routes (src/routes/*), the llms.txt
// endpoint, the sitemap and the header read this one object. Every page and every copy goes through the one link map, whose `finish()` runs once after the last
// of them, so one broken link stops the build with the combined error. The site code does not fetch and has no clock: the files are the ones `sync fetch` verified.
// Erasable TypeScript only and relative imports spelled with `.ts` or `.mjs`, so Vite (the Astro build) and Node type stripping (`node --test`) load this file.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { blobId, commitMismatch, validateLock, validatePin } from '../../scripts/lib/lock.mjs';
import { loadLinkMap, siteAddress } from '../../scripts/lib/linkmap.mjs';
import { markdownCopy } from '../../scripts/lib/markdown-copy.mjs';
import { transformDocument } from '../../scripts/lib/transform.mjs';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { deriveDescription, warn as warnLine } from './meta.ts';
import type { Lang } from './meta.ts';
import { plainText, skillParts } from './skill-meta.ts';
import type { SkillMeta } from './skill-meta.ts';
import { checkStale, langOf, registerGuidePairs } from './translations.ts';
import type { Pair } from './translations.ts';

export interface SyncedEntry {
  /** The repository path of the document. */
  readonly path: string;
  /** The page address, with the trailing slash. */
  readonly address: string;
  /** The address of the Markdown copy: the page address with `.md` in place of the trailing slash. */
  readonly markdownAddress: string;
  readonly lang: Lang;
  /** The text of the document's one H1. */
  readonly h1: string;
  /** The lead of the meta description: the frontmatter description of a skill, the first paragraph as plain text of any other page. */
  readonly lead: string;
  /** The meta description (ADR 0014 point 6): 120 to 160 characters derived once from the lead, and from the paragraphs after it when the lead is short, closed with a full stop. */
  readonly description: string;
  /** The html of the H1 element and the html that follows it. */
  readonly head: string;
  readonly body: string;
  /** The provenance sentence of TASK-052 (the commit of 8 characters when the pin has no tag). The docs page reads `tag` and `shortCommit` through `provenance()` of
   *  src/lib/docs-nav.ts; this field stays because tests/turkish-guides.test.mjs pins it. */
  readonly provenance: string;
  /** The tag of the pin, null when the pin has none. */
  readonly tag: string | null;
  /** The first 7 characters of the pinned commit: what the provenance row shows when the pin has no tag. */
  readonly shortCommit: string;
  /** The headings of level 2 to 4 that have an id, in document order: the entries of the outline. */
  readonly headings: readonly { readonly depth: number; readonly text: string; readonly id: string }[];
  /** The language word of each code block of the document, in document order, lower case; an empty string for a block with none (a fence with no word, an indented block). */
  readonly fences: readonly string[];
  /** The Markdown copy. */
  readonly copy: string;
  /** The skill name and description of a skill page, else null. */
  readonly skill: { readonly name: string; readonly description: string } | null;
  /** The head parts of a skill page (sentence, rule, role words, version, and the body without the rule paragraph and the Role sentence), else null. A field of its own:
   *  `skill` and `skillsIndex` keep their keys. */
  readonly skillMeta: SkillMeta | null;
  /** The note of a Turkish guide whose English guide changed: the address and H1 of the English guide, else null. */
  readonly note: { readonly href: string; readonly h1: string } | null;
}

export interface SyncedSite {
  readonly pin: { readonly commit: string; readonly tag: string | null };
  /** One entry for each synced document, sorted by page address. */
  readonly entries: readonly SyncedEntry[];
  /** The pairs of the Turkish guides' headers, sorted by English address. */
  readonly pairs: readonly Pair[];
}

export interface SyncedOptions {
  /** The sink of the build warnings; the default is the one warning line of the build. */
  readonly warn?: (message: string) => void;
  /** False leaves the translation index alone (the unit tests); the default registers the guide pairs. */
  readonly register?: boolean;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const ENGLISH_GUIDE = /^docs\/guides\/[^/]+\.md$/;
const SKILL = /^skills\/[^/]+\/SKILL\.md$/;
const SHORT_COMMIT = 8;
/** The characters of the commit the provenance row shows when the pin has no tag (the docs home pages read it too, through `docsPageEntry` of src/lib/docs-home.ts). */
export const DOCS_SHORT_COMMIT = 7;
const FRONTMATTER = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

/** Throws the one error shape of this module: `synced: <where>: <message>`. */
function fail(where: string, message: string): never {
  throw new Error(`synced: ${where}: ${message}`);
}

/**
 * Adds the `description` of an entry (ADR 0014 point 6): derived from the lead the first time it is read, then kept. The property is not enumerable, so a copy, a comparison or a JSON text of
 * an entry never reads it. A page whose text cannot give a description fails where its head is built (every page of the site reads it, so the build stops) and the error names the page.
 */
function withDescription<T extends object>(entry: T, page: string, texts: readonly string[]): T & { readonly description: string } {
  let derived: string | null = null;
  Object.defineProperty(entry, 'description', {
    enumerable: false,
    configurable: true,
    get(): string {
      derived ??= deriveDescription(page, texts);
      return derived;
    },
  });
  return entry as T & { readonly description: string };
}

/** The page addresses of a lock: one for each file inside the six globs of the address table (through the link map's table), sorted. A pure function of the lock. */
export function syncedRoutes(lock: { readonly files: readonly { readonly path: string }[] }): string[] {
  const addresses = new Set<string>();
  for (const file of lock.files) {
    const address = siteAddress(file.path);
    if (address !== null) addresses.add(address);
  }
  return [...addresses].sort(byText);
}

/** The provenance sentence of a language: the pin's tag, or the first characters of the commit when the pin has no tag. */
function provenanceOf(lang: Lang, pin: { readonly commit: string; readonly tag: string | null }): string {
  const reference = pin.tag ?? pin.commit.slice(0, SHORT_COMMIT);
  return lang === 'en' ? `Taken from proofline ${reference}` : `proofline ${reference} sürümünden alındı`;
}

interface MdNode {
  type: string;
  lang?: string | null;
  children?: MdNode[];
}

/**
 * The language word of each code block of a Markdown source, in document order, lower case ('' for a block with none). The transform drops the word and its allowlist has
 * no class on `pre` (ADR 0003 point 5), so the docs layout reads it here, from the raw text, with the parser the transform uses, and matches it to the `pre` elements by
 * their order. The front matter is masked as the transform masks it, so its indented lines are no code block.
 */
export function fenceLanguages(text: string): string[] {
  const bare = text.replace(/^﻿+/, '').replace(FRONTMATTER, (block: string) => block.replace(/[^\r\n]/g, ' '));
  const words: string[] = [];
  const walk = (node: MdNode): void => {
    if (node.type === 'code') words.push((node.lang ?? '').toLowerCase());
    for (const child of node.children ?? []) walk(child);
  };
  walk(unified().use(remarkParse).use(remarkGfm).parse(bare) as MdNode);
  return words;
}

function readJson(file: string, name: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return fail(name, `cannot read as JSON (${(error as NodeJS.ErrnoException).code ?? (error as Error).message})`);
  }
}

/**
 * Reads the pin, the lock and the cache under `root` and builds every page and every Markdown copy. A document that cannot be read, a cache file that differs from the
 * lock, a document without exactly one H1, a Turkish guide without a header or with a header that does not name an English guide of the lock, and one or more broken
 * links stop it with an error that names the document.
 */
export function loadSyncedSite(root: string = process.cwd(), options: SyncedOptions = {}): SyncedSite {
  const pinFile = join(root, 'sync', 'pin.json');
  const lockFile = join(root, 'sync', 'lock.json');
  const cacheRoot = join(root, '.cache', 'sync');
  const pin = readJson(pinFile, 'sync/pin.json') as { commit: string; tag: string | null };
  const lock = readJson(lockFile, 'sync/lock.json') as { commit: string; files: { path: string; role: string; blob: string }[] };
  const problems = [...validatePin(pin), ...validateLock(lock)];
  const mismatch = problems.length === 0 ? commitMismatch(pin, lock) : null;
  if (mismatch !== null) problems.push(mismatch);
  if (problems.length > 0) throw new Error(problems.map((problem: string) => `synced: ${problem}`).join('\n'));

  const warn = options.warn ?? warnLine;
  const map = loadLinkMap(pinFile, lockFile, cacheRoot, options.warn === undefined ? {} : { warn: options.warn });
  const folder = join(cacheRoot, pin.commit);
  const files = lock.files.filter((file) => siteAddress(file.path) !== null).sort((a, b) => byText(siteAddress(a.path) as string, siteAddress(b.path) as string));
  const blobOf = new Map(files.map((file) => [file.path, file.blob]));
  const guides = new Set(files.map((file) => file.path).filter((path) => ENGLISH_GUIDE.test(path)));

  const built = files.map((file) => {
    const path = file.path;
    const address = siteAddress(path) as string;
    const bytes = readFileSync(join(folder, ...path.split('/')));
    if (blobId(bytes) !== file.blob) fail(path, 'the cached file differs from sync/lock.json (run node scripts/sync.mjs fetch)');
    const text = bytes.toString('utf8');
    const page = transformDocument(path, text, { rewrite: map.rewrite });
    const copy = markdownCopy(path, text, map.rewrite);
    const h1s = page.headings.filter((heading: { depth: number }) => heading.depth === 1);
    if (h1s.length !== 1) fail(`${address} (${path})`, `expected one H1, found ${h1s.length}`);
    const close = page.html.indexOf('</h1>');
    if (!page.html.startsWith('<h1') || close === -1) fail(`${address} (${path})`, 'the document does not start with its H1');
    const split = close + '</h1>'.length;
    const head = page.html.slice(0, split);
    const body = page.html.slice(split);
    const lang = langOf(address);

    let skill: SyncedEntry['skill'] = null;
    let skillMeta: SkillMeta | null = null;
    let lead: string;
    if (SKILL.test(path)) {
      const description = page.frontmatter.description;
      if (typeof description !== 'string' || description.trim() === '') fail(`${address} (${path})`, 'the skill has no frontmatter description');
      skill = { name: path.split('/')[1] as string, description: (description as string).replace(/\s+/g, ' ').trim() };
      skillMeta = skillParts(skill.name, page.frontmatter, body);
      lead = description as string;
    } else {
      const paragraph = /<p>([\s\S]*?)<\/p>/.exec(body);
      if (paragraph === null) fail(`${address} (${path})`, 'the document has no paragraph for the description');
      lead = plainText((paragraph as RegExpExecArray)[1] as string);
    }
    // The texts of the description: the lead first; the paragraphs that follow it are read only when the lead runs out below 120 characters (the lead of a page without a skill is its first paragraph).
    const paragraphs = [...body.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) => plainText(match[1] as string));
    // A Turkish guide opens with the notice that names its English source and the header line: the description is made from the text after it, never from the notice.
    const descriptionTexts = lang === 'tr' ? paragraphs.slice(1) : [lead, ...(skill === null ? paragraphs.slice(1) : paragraphs)];

    let from: { source: string; blob: string } | null = null;
    if (lang === 'tr') {
      if (page.translatedFrom === null) fail(`${address} (${path})`, 'no translated-from header');
      from = page.translatedFrom;
      if (!guides.has(from.source)) fail(`${address} (${path})`, `translated-from names ${from.source}, which is not an English guide of the lock`);
    }
    const headings = page.headings.filter((heading: { depth: number; id: string }) => heading.depth >= 2 && heading.depth <= 4 && heading.id !== '');
    return {
      path, address, markdownAddress: `${address.slice(0, -1)}.md`, lang, h1: h1s[0].text as string, lead, descriptionTexts, head, body, provenance: provenanceOf(lang, pin),
      tag: pin.tag ?? null, shortCommit: pin.commit.slice(0, DOCS_SHORT_COMMIT), headings, fences: fenceLanguages(text), copy, skill, skillMeta, from,
    };
  });
  map.finish();

  // The pairs and the stale notes: the English H1 of a note is read from the English entry, so the second pass comes after the first.
  const h1Of = new Map(built.map((entry) => [entry.path, entry.h1]));
  const pairs: Pair[] = [];
  const notes = new Map<string, SyncedEntry['note']>();
  for (const entry of built) {
    if (entry.from === null) continue;
    const english = siteAddress(entry.from.source) as string;
    pairs.push({ en: english, tr: entry.address });
    const stale = checkStale(entry.address, { kind: 'guide', recordedBlob: entry.from.blob, englishBlob: blobOf.get(entry.from.source) as string }, { warn });
    if (stale) notes.set(entry.path, { href: english, h1: h1Of.get(entry.from.source) as string });
  }
  pairs.sort((a, b) => byText(a.en, b.en));
  if (options.register !== false) registerGuidePairs(pairs);

  const entries: SyncedEntry[] = built.map(({ from: _from, descriptionTexts, ...entry }) => withDescription({ ...entry, note: notes.get(entry.path) ?? null }, entry.address, descriptionTexts));
  return { pin: { commit: pin.commit, tag: pin.tag }, entries, pairs };
}

let loaded: { root: string; site: SyncedSite } | null = null;

/** The site of the working folder, read once per build: the first call also registers the guide pairs in the translation index. A folder without sync/lock.json (the fixture
 *  sites of the other page tests hold a pin and a few cached files only) has no synced document; `npm run build` fetches against the lock first, so the real site cannot
 *  reach this branch. */
export function syncedSite(): SyncedSite {
  const root = process.cwd();
  if (loaded === null || loaded.root !== root) {
    loaded = { root, site: existsSync(join(root, 'sync', 'lock.json')) ? loadSyncedSite(root) : { pin: { commit: '', tag: null }, entries: [], pairs: [] } };
    // The cut sentence of each skill description is printed once, so a reviewer of the build output can read where the rule cut it (the rule is a text heuristic).
    for (const entry of loaded.site.entries) if (entry.skill !== null && entry.skillMeta !== null) console.info(`[proofline] skill sentence: ${entry.skill.name}: ${entry.skillMeta.sentence}`);
  }
  return loaded.site;
}

/** The page addresses of the site, sorted: what the header and the sitemap add to the pages written for the site. */
export function syncedAddresses(site: SyncedSite = syncedSite()): string[] {
  return site.entries.map((entry) => entry.address);
}

/** The data of the skill catalogue (a later task reads it): one `{ name, description, address }` for each skill, sorted by name. */
export function skillsIndex(site: SyncedSite = syncedSite()): { name: string; description: string; address: string }[] {
  return site.entries
    .flatMap((entry) => (entry.skill === null ? [] : [{ name: entry.skill.name, description: entry.skill.description, address: entry.address }]))
    .sort((a, b) => byText(a.name, b.name));
}
