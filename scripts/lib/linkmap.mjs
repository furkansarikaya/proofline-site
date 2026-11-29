// C16 link map (TASK-051, ADR 0003 point 4, ADR 0002 point 2): the address of every relative link and image of a synced document.
// A target is judged by its resolved repository path alone: a synced page gets its site address, any other file or directory of the archive at the pinned
// commit gets its GitHub address, and a target that is not in the archive (or leaves the repository root) is collected and reported by `finish()`.
// Pure and deterministic: no module state, no clock, no environment, no network; the only file access is `loadLinkMap`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { commitMismatch, sha256, validateLock, validatePin } from './lock.mjs';
import { transformDocument } from './transform.mjs';

export const REPOSITORY = 'https://github.com/furkansarikaya/proofline';

const HEX40 = /^[0-9a-f]{40}$/;
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Throws the one error shape of this module: `linkmap: <file>[:<line>]: <message>`. */
function fail(file, line, message) {
  throw new Error(`linkmap: ${file}${line === null ? '' : `:${line}`}: ${message}`);
}

// The address table of ADR 0002 point 2, checked in this order; `{name}` and `{skill}` are one path segment.
const ADDRESSES = [
  [/^docs\/guides\/tr\/([^/]+)\.md$/, (name) => `/tr/docs/guides/${name}/`],
  [/^docs\/guides\/([^/]+)\.md$/, (name) => `/docs/guides/${name}/`],
  [/^docs\/concepts\/([^/]+)\.md$/, (name) => `/docs/concepts/${name}/`],
  [/^docs\/proof\.md$/, () => '/docs/proof/'],
  [/^docs\/limits\.md$/, () => '/docs/limits/'],
  [/^skills\/([^/]+)\/SKILL\.md$/, (skill) => `/docs/skills/${skill}/`],
];

/** The site address of a synced page path (ADR 0002 point 2), or null for any other path. */
export function siteAddress(path) {
  for (const [pattern, address] of ADDRESSES) {
    const match = pattern.exec(path);
    if (match) return address(match[1]);
  }
  return null;
}

/** The archive index: `Map<path, 'blob' | 'tree'>` from the text of listing.tsv (`path<TAB>type<TAB>blob` per line). */
function indexOf(text) {
  const index = new Map();
  const lines = text.split('\n');
  lines.pop(); // the text ends with a line feed: the last piece is empty
  lines.forEach((line, i) => {
    const fields = line.split('\t');
    if (fields.length !== 3 || (fields[1] !== 'blob' && fields[1] !== 'tree')) fail('listing.tsv', i + 1, 'malformed line');
    index.set(fields[0], fields[1]);
  });
  return index;
}

/** Splits a target at its first `?` or `#`: the path part and the suffix (query and fragment) as written. */
function splitTarget(url) {
  const at = url.search(/[?#]/);
  return at === -1 ? { pathPart: url, suffix: '' } : { pathPart: url.slice(0, at), suffix: url.slice(at) };
}

/** The repository path segments of a target, or null when it leaves the repository root or cannot be decoded. */
function resolveSegments(pathPart, documentPath) {
  const stack = pathPart.startsWith('/') ? [] : documentPath.split('/').slice(0, -1);
  for (const raw of pathPart.split('/')) {
    let segment;
    try { segment = decodeURIComponent(raw); } catch { return null; }
    if (segment.includes('/')) return null;
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (stack.length === 0) return null; // no clamping: a later segment never brings the link back
      stack.pop();
    } else stack.push(segment);
  }
  return stack;
}

/**
 * Pure core: every input is passed in.
 * @param {{ commit: string, pages: string[], listing: string, readPage: (path: string) => string }} facts
 *   `commit` the 40 characters of the pin; `pages` the repository paths of the synced pages; `listing` the text of listing.tsv; `readPage` the source of a synced page.
 * @param {{ warn?: (message: string) => void }} [options]
 * @returns {{ rewrite: (url: string, info: { path: string, line: number, kind: string }) => string, finish: () => void }}
 */
export function createLinkMap({ commit, pages, listing, readPage }, { warn = console.warn } = {}) {
  if (typeof commit !== 'string' || !HEX40.test(commit)) fail('commit', null, 'must be 40 lower-case hexadecimal characters');
  const index = indexOf(listing);
  const synced = new Set(pages);
  for (const page of synced) {
    if (siteAddress(page) === null) fail(page, null, 'synced page has no site address');
    if (index.get(page) !== 'blob') fail(page, null, 'synced page is not a file in listing.tsv');
  }

  const broken = [];
  const warnings = [];
  const headingIds = new Map();

  /** The heading ids of a synced page, read and transformed once. */
  const idsOf = (target) => {
    if (!headingIds.has(target)) headingIds.set(target, new Set(transformDocument(target, readPage(target)).headings.map((heading) => heading.id)));
    return headingIds.get(target);
  };

  const encode = (segments) => segments.map(encodeURIComponent).join('/');

  const rewrite = (url, { path, line, kind }) => {
    const { pathPart: written, suffix } = splitTarget(url);
    const pathPart = written.replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+/, '');
    const colon = pathPart.indexOf(':');
    const slash = pathPart.indexOf('/');
    if (pathPart === '' || pathPart.startsWith('//') || (colon !== -1 && (slash === -1 || colon < slash))) return url;

    const segments = resolveSegments(pathPart, path);
    const target = segments === null ? null : segments.join('/');
    const type = target === null ? null : target === '' ? 'tree' : index.get(target);

    if (kind === 'link' && synced.has(target)) {
      const fragment = suffix.includes('#') ? suffix.slice(suffix.indexOf('#') + 1) : '';
      if (fragment !== '') {
        let wanted = fragment;
        try { wanted = decodeURIComponent(fragment); } catch { /* the raw text is compared */ }
        if (!idsOf(target).has(wanted)) warnings.push({ file: path, line, link: url, target, fragment: wanted });
      }
      return siteAddress(target) + suffix;
    }
    if (type === 'blob') return `${REPOSITORY}/blob/${commit}/${encode(segments)}${suffix}`;
    if (type === 'tree') return `${REPOSITORY}/tree/${commit}${target === '' ? '' : `/${encode(segments)}`}${suffix}`;
    broken.push({ file: path, line, link: url });
    return url;
  };

  /** Deduplicated by file, line and link (a page and its Markdown copy record the same link) and sorted by file, line and link. */
  const ordered = (items) => {
    const seen = new Map(items.map((item) => [`${item.file}\0${item.line}\0${item.link}`, item]));
    return [...seen.values()].sort((a, b) => byText(a.file, b.file) || a.line - b.line || byText(a.link, b.link));
  };

  const finish = () => {
    for (const w of ordered(warnings)) warn(`linkmap: warning: ${w.file}:${w.line}: ${w.link}: no heading with id "${w.fragment}" in ${w.target}`);
    const list = ordered(broken);
    if (list.length === 0) return;
    const error = new Error([
      `linkmap: ${list.length} broken link(s) at commit ${commit}: the target does not exist in the archive or leaves the repository root`,
      ...list.map((item) => `${item.file}:${item.line}: ${item.link}`),
    ].join('\n'));
    error.broken = list;
    throw error;
  };

  return { rewrite, finish };
}

/** Reads a JSON file and throws `linkmap: <name>: <message>` when it cannot be read or parsed. */
function readJson(file, name) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (error) { return fail(name, null, `cannot read as JSON (${error.code ?? error.message})`); }
}

/** File loader for the build (TASK-052): the pin, the lock and the cache folder of the pinned commit, checked, then the same object as `createLinkMap`. */
export function loadLinkMap(pinFile, lockFile, cacheRoot, options) {
  /** Throws the messages of a check (each already starts with its file name) in the module's error shape. */
  const check = (problems) => { if (problems.length > 0) throw new Error(problems.map((problem) => `linkmap: ${problem}`).join('\n')); };
  const pin = readJson(pinFile, 'sync/pin.json');
  check(validatePin(pin));
  const lock = readJson(lockFile, 'sync/lock.json');
  check(validateLock(lock));
  const mismatch = commitMismatch(pin, lock);
  check(mismatch === null ? [] : [mismatch]);

  const folder = join(cacheRoot, pin.commit);
  const listingName = `.cache/sync/${pin.commit}/listing.tsv`;
  let bytes;
  try { bytes = readFileSync(join(folder, 'listing.tsv')); } catch (error) { return fail(listingName, null, `cannot be read (${error.code ?? error.message})`); }
  if (sha256(bytes) !== lock.tree_sha256) fail(listingName, null, 'sha256 differs from tree_sha256 of sync/lock.json');

  const pages = lock.files.filter((file) => file.role === 'page').map((file) => file.path);
  const readPage = (path) => readFileSync(join(folder, ...path.split('/')), 'utf8');
  return createLinkMap({ commit: pin.commit, pages, listing: bytes.toString('utf8'), readPage }, options);
}
