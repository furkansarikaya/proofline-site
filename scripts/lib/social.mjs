// The social guard (T-1, ADR 0014 point 7, mode `guards` of scripts/check-dist.mjs): the share-preview head of every built page and its image. Pure: it reads the `{ address, html }` pages
// it is given and the files of the tree through `readFile(pathname)` (a Buffer, or null for a missing file). No file system, clock, environment or network; it imports only cheerio and
// copies the few constants it needs from src/lib/meta.ts (tests/social.test.mjs compares them), because the tests run copies of scripts/ in folders that hold no src/.
//   - Every page except 404.html has each tag once with its value: og:title, og:description, og:type, og:site_name, og:locale, og:image (absolute, its file a PNG of 1200 by 630 under one
//     megabyte), og:image:width, og:image:height, og:image:type, og:image:alt, twitter:card and the four twitter tags that equal their og: counterpart. og:url equals the canonical link and exists
//     exactly when the canonical link does; og:locale:alternate exists exactly when the hreflang links do and names the other locale.
//   - Every page, the 404 page included, has one description in three tags: equal, 120 to 160 characters, closed by `.`, `!` or `?`, no ellipsis, no brand suffix, and no other page shares it.
import { crc32 } from 'node:zlib';
import { load } from 'cheerio';

const ORIGIN = 'https://proofline.technology';
const DESCRIPTION_MIN = 120;
const DESCRIPTION_MAX = 160;
const OG_TITLE_MAX = 70;
const IMAGE = { width: 1200, height: 630, type: 'image/png', limit: 1_000_000 };
const BRAND = {
  en: 'proofline: a deterministic engineering team for Claude Code and Codex',
  tr: 'proofline: Claude Code ve Codex için deterministik bir mühendislik ekibi',
};
const NOT_FOUND = '/404.html';
const HOMES = ['/', '/tr/'];
const LOCALE = { en: 'en_US', tr: 'tr_TR' };
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The constants this file copies from src/lib/meta.ts, for the test that keeps them equal. */
export const COPIED = { ORIGIN, DESCRIPTION_MIN, DESCRIPTION_MAX, OG_TITLE_MAX, IMAGE_WIDTH: IMAGE.width, IMAGE_HEIGHT: IMAGE.height, IMAGE_TYPE: IMAGE.type, BRAND, LOCALE };

/**
 * The size of a whole PNG file, or null when the bytes are no complete PNG: the signature, then chunks that each hold their length, type, data and a CRC that matches, the first one an IHDR of
 * 13 bytes, the last one an empty IEND that ends the file exactly (a file cut anywhere, with a changed byte or with bytes after IEND is refused).
 */
export function pngSize(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 33 || !bytes.subarray(0, 8).equals(SIGNATURE)) return null;
  let at = 8;
  let first = true;
  let size = null;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > bytes.length) return null;
    const type = bytes.subarray(at + 4, at + 8).toString('latin1');
    if (crc32(bytes.subarray(at + 4, at + 8 + length)) !== bytes.readUInt32BE(at + 8 + length)) return null;
    if (first) {
      if (type !== 'IHDR' || length !== 13) return null;
      size = { width: bytes.readUInt32BE(at + 8), height: bytes.readUInt32BE(at + 12) };
      first = false;
    }
    if (type === 'IEND') return length === 0 && end === bytes.length ? size : null;
    at = end;
  }
  return null;
}

const langOf = (address) => (address.startsWith('/tr/') ? 'tr' : 'en');
const points = (text) => Array.from(text).length;

/**
 * The failure lines of a built site. `pages` are `{ address, html }`, `readFile(pathname)` returns the Buffer of a file of the tree or null.
 * Returns `{ lines, failures }`: `failures` holds one line for each broken rule, naming the page and the tag, `lines` those followed by the summary.
 */
export function checkSocial({ pages, readFile }) {
  const failures = [];
  const fail = (address, message) => failures.push(`${address}: ${message}`);
  const seen = new Map();
  let images = 0;

  for (const { address, html } of pages) {
    const $ = load(html);
    const lang = langOf(address);
    const all = (kind, name) => $(`meta[${kind}="${name}"]`).toArray().map((el) => el.attribs.content ?? '');
    /** The one value of a tag; a missing or repeated tag is a failure and gives null. */
    const one = (kind, name, { optional = false } = {}) => {
      const values = all(kind, name);
      if (values.length === 1) return values[0];
      if (values.length === 0 && optional) return null;
      fail(address, values.length === 0 ? `${name} is missing` : `${name} appears ${values.length} times`);
      return null;
    };

    // ---- the description: every page, the not-found page included
    const descriptions = [one('name', 'description'), one('property', 'og:description'), one('name', 'twitter:description')];
    const description = descriptions[0];
    if (descriptions.every((value) => value !== null)) {
      if (new Set(descriptions).size !== 1) fail(address, 'description, og:description and twitter:description differ');
      const length = points(description);
      if (length < DESCRIPTION_MIN || length > DESCRIPTION_MAX) fail(address, `description is ${length} characters, expected ${DESCRIPTION_MIN} to ${DESCRIPTION_MAX}`);
      if (description.includes('…')) fail(address, 'description holds an ellipsis');
      if (!/[.!?]$/.test(description)) fail(address, 'description does not end in a full stop, "!" or "?"');
      for (const name of ['en', 'tr']) if (description.endsWith(` ${BRAND[name]}.`)) fail(address, 'description ends with the brand suffix');
      if (seen.has(description)) fail(address, `description is also the description of ${seen.get(description)}`);
      else seen.set(description, address);
    }
    if (address === NOT_FOUND) continue;

    // ---- the other tags: every page but the not-found page
    const title = one('property', 'og:title');
    if (title !== null) {
      if (HOMES.includes(address)) {
        if (title !== BRAND[lang]) fail(address, `og:title is "${title}", expected the name and phrase "${BRAND[lang]}"`);
      } else {
        if (!title.endsWith(' · proofline')) fail(address, `og:title "${title}" does not end with " · proofline"`);
        if (!address.startsWith('/docs/') && !address.startsWith('/tr/docs/') && points(title) > OG_TITLE_MAX) fail(address, `og:title is ${points(title)} characters, the limit is ${OG_TITLE_MAX}`);
      }
    }
    const type = one('property', 'og:type');
    const expectedType = address.startsWith('/docs/') || address.startsWith('/tr/docs/') ? 'article' : 'website';
    if (type !== null && type !== expectedType) fail(address, `og:type is "${type}", expected "${expectedType}"`);
    const site = one('property', 'og:site_name');
    if (site !== null && site !== 'proofline') fail(address, `og:site_name is "${site}", expected "proofline"`);
    const locale = one('property', 'og:locale');
    if (locale !== null && locale !== LOCALE[lang]) fail(address, `og:locale is "${locale}", expected "${LOCALE[lang]}"`);

    // og:url exists exactly when the canonical link does, and equals it
    const canonicals = $('link[rel="canonical"]').toArray().map((el) => el.attribs.href ?? '');
    const url = one('property', 'og:url', { optional: true });
    if (canonicals.length === 0) {
      if (url !== null) fail(address, 'og:url is printed on a page with no canonical link');
    } else if (url === null) {
      if (all('property', 'og:url').length === 0) fail(address, 'og:url is missing although the page has a canonical link');
    } else if (url !== canonicals[0]) {
      fail(address, `og:url "${url}" differs from the canonical link "${canonicals[0]}"`);
    }

    // og:locale:alternate exists exactly when the hreflang links do, and names the other locale
    const hreflang = $('link[rel="alternate"][hreflang]').length;
    const alternate = one('property', 'og:locale:alternate', { optional: true });
    if (hreflang === 0 && alternate !== null) fail(address, 'og:locale:alternate is printed on a page with no hreflang links');
    if (hreflang > 0 && alternate === null && all('property', 'og:locale:alternate').length === 0) fail(address, 'og:locale:alternate is missing although the page has hreflang links');
    if (alternate !== null && alternate !== LOCALE[lang === 'en' ? 'tr' : 'en']) fail(address, `og:locale:alternate is "${alternate}", expected "${LOCALE[lang === 'en' ? 'tr' : 'en']}"`);

    // the image: an absolute address, its file a PNG of the right size under the limit
    const image = one('property', 'og:image');
    if (image !== null) {
      if (!image.startsWith(`${ORIGIN}/`)) {
        fail(address, `og:image "${image}" does not start with ${ORIGIN}/`);
      } else {
        images += 1;
        const bytes = readFile(image.slice(ORIGIN.length));
        if (bytes === null) fail(address, `og:image file ${image.slice(ORIGIN.length)} does not exist in the build`);
        else {
          const size = pngSize(bytes);
          if (size === null) fail(address, `og:image file ${image.slice(ORIGIN.length)} is not a complete PNG`);
          else if (size.width !== IMAGE.width || size.height !== IMAGE.height) fail(address, `og:image file ${image.slice(ORIGIN.length)} is ${size.width} by ${size.height}, expected ${IMAGE.width} by ${IMAGE.height}`);
          if (bytes.length >= IMAGE.limit) fail(address, `og:image file ${image.slice(ORIGIN.length)} is ${bytes.length} bytes, the limit is under ${IMAGE.limit}`);
        }
      }
    }
    const width = one('property', 'og:image:width');
    if (width !== null && width !== String(IMAGE.width)) fail(address, `og:image:width is "${width}", expected ${IMAGE.width}`);
    const height = one('property', 'og:image:height');
    if (height !== null && height !== String(IMAGE.height)) fail(address, `og:image:height is "${height}", expected ${IMAGE.height}`);
    const imageType = one('property', 'og:image:type');
    if (imageType !== null && imageType !== IMAGE.type) fail(address, `og:image:type is "${imageType}", expected ${IMAGE.type}`);
    const alt = one('property', 'og:image:alt');
    if (alt !== null && alt.trim() === '') fail(address, 'og:image:alt is empty');

    // twitter: the card, and four values equal to their og: counterpart
    const card = one('name', 'twitter:card');
    if (card !== null && card !== 'summary_large_image') fail(address, `twitter:card is "${card}", expected "summary_large_image"`);
    for (const [name, counterpart] of [['twitter:title', title], ['twitter:image', image], ['twitter:image:alt', alt]]) {
      const value = one('name', name);
      if (value !== null && counterpart !== null && value !== counterpart) fail(address, `${name} "${value}" differs from its og: tag "${counterpart}"`);
    }
  }
  return { lines: [...failures, `social: ${pages.length} pages, ${images} images, ${failures.length} failures`], failures };
}
