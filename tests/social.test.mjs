// Node tests for the social guard (T-1, ADR 0014 point 7): scripts/lib/social.mjs checks the share-preview head and image of every built page, and mode `guards` of
// scripts/check-dist.mjs runs it. The library cases pass pages and a file reader in, one fixture page per rule; the CLI cases run the checker on a temp tree. No build, no network.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPIED, checkSocial, pngSize } from '../scripts/lib/social.mjs';
import { DESCRIPTION_MAX, DESCRIPTION_MIN, OG_IMAGE_HEIGHT, OG_IMAGE_TYPE, OG_IMAGE_WIDTH, OG_LOCALE, OG_TITLE_MAX, ORIGIN, PHRASE, brand } from '../src/lib/meta.ts';
import { makeTempDir, removeTempDirs, sweepStale } from './temp-dirs.mjs';

sweepStale();
after(removeTempDirs);

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, '..');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** One PNG chunk: length, type, data and the CRC of type and data. */
function chunk(type, data = Buffer.alloc(0)) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A whole PNG file of the given size: the signature, an IHDR chunk, one IDAT chunk of `extra` zero bytes (the stand-in for the image data) and IEND. */
function png(width = 1200, height = 630, extra = 0) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', Buffer.alloc(extra)), chunk('IEND')]);
}

/**
 * A whole PNG file, every chunk with a CRC that matches its own type and data, in which exactly one fact differs from a good 1200 by 630 card: the IHDR data length or type, the width,
 * the height, the type or data of the last chunk or one byte of the signature. A CRC check cannot refuse it; only the check of that one fact can.
 */
function pngWhere(fact = {}) {
  const { width = 1200, height = 630, ihdrType = 'IHDR', ihdrLength = 13, iendData = Buffer.alloc(0), iendType = 'IEND', signature = PNG_SIGNATURE } = fact;
  const ihdr = Buffer.alloc(ihdrLength);
  if (ihdrLength >= 8) {
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
  }
  return Buffer.concat([signature, chunk(ihdrType, ihdr), chunk('IDAT', Buffer.alloc(10, 7)), chunk(iendType, iendData)]);
}

/** The one-fact files: [name, fact, the size pngSize reads (null: the file is refused)]. A wrong width or height is no broken file, so pngSize reports it and checkSocial refuses it. */
const ONE_FACT = [
  ['IHDR data of 12 bytes', { ihdrLength: 12 }, null],
  ['IHDR data of 14 bytes', { ihdrLength: 14 }, null],
  ['IHDR data of 0 bytes', { ihdrLength: 0 }, null],
  ['IHDR type IDAT', { ihdrType: 'IDAT' }, null],
  ['IHDR type IHDX', { ihdrType: 'IHDX' }, null],
  ['IHDR type ihdr', { ihdrType: 'ihdr' }, null],
  ['width 1199', { width: 1199 }, { width: 1199, height: 630 }],
  ['width 1201', { width: 1201 }, { width: 1201, height: 630 }],
  ['height 629', { height: 629 }, { width: 1200, height: 629 }],
  ['height 631', { height: 631 }, { width: 1200, height: 631 }],
  ['last chunk type IENX', { iendType: 'IENX' }, null],
  ['last chunk type iend', { iendType: 'iend' }, null],
  ['IEND with 1 data byte', { iendData: Buffer.from([0]) }, null],
  ['IEND with 4 data bytes', { iendData: Buffer.from([1, 2, 3, 4]) }, null],
  ...Array.from({ length: 8 }, (_, i) => [`signature byte ${i} changed`, { signature: Buffer.from(PNG_SIGNATURE.map((byte, at) => (at === i ? byte ^ 0x01 : byte))) }, null]),
];

/** The whole PNG of exactly `length` bytes (the three chunks and the signature take 69 bytes with an empty IDAT). */
const pngOfLength = (length) => png(1200, 630, length - png().length);

/** A closed description of exactly `n` code points, different for each `seed`. */
function describe_(seed, n = 140) {
  const base = `Page ${seed} explains one thing about proofline in whole words and a full stop. `;
  let text = base;
  while (text.length < n) text += 'It stays specific to the page and carries its own wording. ';
  return `${text.slice(0, n - 1).replace(/[ ,]$/, 'x')}.`;
}

/** The html of a valid page; `change` edits one tag: a string replaces the value, null removes the tag, an array of two values repeats it. */
function page(address, change = {}) {
  const lang = address.startsWith('/tr/') ? 'tr' : 'en';
  const home = address === '/' || address === '/tr/';
  const docs = address.startsWith('/docs/') || address.startsWith('/tr/docs/');
  const title = home ? brand(lang) : 'A page title · proofline';
  const description = describe_(address);
  const image = `${ORIGIN}/og${address}index.png`;
  const paired = address !== '/orphan/';
  const tags = {
    'name:description': description,
    'property:og:title': title,
    'property:og:description': description,
    'property:og:url': `${ORIGIN}${address}`,
    'property:og:type': docs ? 'article' : 'website',
    'property:og:site_name': 'proofline',
    'property:og:locale': OG_LOCALE[lang],
    'property:og:locale:alternate': paired ? OG_LOCALE[lang === 'en' ? 'tr' : 'en'] : null,
    'property:og:image': image,
    'property:og:image:width': '1200',
    'property:og:image:height': '630',
    'property:og:image:type': 'image/png',
    'property:og:image:alt': 'Site: A page title',
    'name:twitter:card': 'summary_large_image',
    'name:twitter:title': title,
    'name:twitter:description': description,
    'name:twitter:image': image,
    'name:twitter:image:alt': 'Site: A page title',
    ...change,
  };
  const metas = Object.entries(tags).flatMap(([key, value]) => {
    if (value === null) return [];
    const [kind, ...rest] = key.split(':');
    const values = Array.isArray(value) ? value : [value];
    return values.map((v) => `<meta ${kind}="${rest.join(':')}" content="${v.replaceAll('"', '&quot;')}">`);
  });
  const links = [`<link rel="canonical" href="${ORIGIN}${address}">`, ...(paired ? ['<link rel="alternate" hreflang="en" href="x"><link rel="alternate" hreflang="tr" href="y">'] : [])];
  return { address, html: `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>t</title>${metas.join('')}${links.join('')}</head><body></body></html>` };
}

/** A file reader over a map of URL path to Buffer; every `og` address of the fixture pages has a good image unless `files` says otherwise. */
const reader = (files = {}) => (pathname) => (pathname in files ? files[pathname] : pathname.startsWith('/og') ? png() : null);

/** Length in code points, as the guard counts it. */
const points = (text) => Array.from(text).length;

const PAGES = ['/', '/tr/', '/trust/', '/tr/guven/', '/docs/guides/x/', '/orphan/'];
const clean = () => PAGES.map((address) => page(address));
const run = (pages, files) => checkSocial({ pages, readFile: reader(files) });

describe('checkSocial', () => {
  it('checkSocial accepts a complete head and names each missing or wrong tag', () => {
    const ok = run(clean());
    assert.deepEqual(ok.failures, [], ok.failures.join('\n'));
    assert.equal(ok.lines.at(-1), 'social: 6 pages, 6 images, 0 failures');

    // Each case is one broken page: the failures of the whole run, exactly (the page and the tag named, the value shown), and no other page fails.
    const O = ORIGIN;
    const cases = [
      ['a missing tag', page('/trust/', { 'property:og:image:alt': null }), ['/trust/: og:image:alt is missing']],
      ['a duplicate tag', page('/trust/', { 'property:og:title': ['A page title · proofline', 'A page title · proofline'] }), ['/trust/: og:title appears 2 times']],
      ['a twitter value that differs from og', page('/trust/', { 'name:twitter:title': 'Another · proofline' }), ['/trust/: twitter:title "Another · proofline" differs from its og: tag "A page title · proofline"']],
      ['a twitter image that differs', page('/trust/', { 'name:twitter:image': `${O}/og/other/index.png` }), [`/trust/: twitter:image "${O}/og/other/index.png" differs from its og: tag "${O}/og/trust/index.png"`]],
      ['an og:url with no canonical link', { ...page('/trust/'), html: page('/trust/').html.replace(/<link rel="canonical"[^>]*>/, '') }, ['/trust/: og:url is printed on a page with no canonical link']],
      ['a canonical link and no og:url', page('/trust/', { 'property:og:url': null }), ['/trust/: og:url is missing although the page has a canonical link']],
      ['an og:url that differs from the canonical', page('/trust/', { 'property:og:url': `${O}/other/` }), [`/trust/: og:url "${O}/other/" differs from the canonical link "${O}/trust/"`]],
      ['a locale alternate with no hreflang', page('/orphan/', { 'property:og:locale:alternate': 'tr_TR' }), ['/orphan/: og:locale:alternate is printed on a page with no hreflang links']],
      ['hreflang links and no locale alternate', page('/trust/', { 'property:og:locale:alternate': null }), ['/trust/: og:locale:alternate is missing although the page has hreflang links']],
      ['the same locale as alternate', page('/trust/', { 'property:og:locale:alternate': 'en_US' }), ['/trust/: og:locale:alternate is "en_US", expected "tr_TR"']],
      ['the same locale as alternate on a Turkish page', page('/tr/guven/', { 'property:og:locale:alternate': 'tr_TR' }), ['/tr/guven/: og:locale:alternate is "tr_TR", expected "en_US"']],
      ['a wrong og:type', page('/docs/guides/x/', { 'property:og:type': 'website' }), ['/docs/guides/x/: og:type is "website", expected "article"']],
      ['an article outside the docs', page('/trust/', { 'property:og:type': 'article' }), ['/trust/: og:type is "article", expected "website"']],
      ['a wrong locale', page('/tr/', { 'property:og:locale': 'en_US' }), ['/tr/: og:locale is "en_US", expected "tr_TR"']],
      ['a wrong locale on an English page', page('/trust/', { 'property:og:locale': 'tr_TR' }), ['/trust/: og:locale is "tr_TR", expected "en_US"']],
      ['a wrong locale on a Turkish site page', page('/tr/guven/', { 'property:og:locale': 'en_US' }), ['/tr/guven/: og:locale is "en_US", expected "tr_TR"']],
      ['a relative image address', page('/trust/', { 'property:og:image': '/og/trust/index.png', 'name:twitter:image': '/og/trust/index.png' }), ['/trust/: og:image "/og/trust/index.png" does not start with https://proofline.technology/']],
      ['a wrong width tag', page('/trust/', { 'property:og:image:width': '1000' }), ['/trust/: og:image:width is "1000", expected 1200']],
      ['a wrong height tag', page('/trust/', { 'property:og:image:height': '600' }), ['/trust/: og:image:height is "600", expected 630']],
      ['a wrong type tag', page('/trust/', { 'property:og:image:type': 'image/jpeg' }), ['/trust/: og:image:type is "image/jpeg", expected image/png']],
      ['a wrong card', page('/trust/', { 'name:twitter:card': 'summary' }), ['/trust/: twitter:card is "summary", expected "summary_large_image"']],
      ['an og:title without the name', page('/trust/', { 'property:og:title': 'A page title', 'name:twitter:title': 'A page title' }), ['/trust/: og:title "A page title" does not end with " · proofline"']],
      ['a home og:title that is not the name and phrase', page('/', { 'property:og:title': 'Home · proofline', 'name:twitter:title': 'Home · proofline' }), [`/: og:title is "Home · proofline", expected the name and phrase "${brand('en')}"`]],
      ['a Turkish home og:title that is the English name and phrase', page('/tr/', { 'property:og:title': brand('en'), 'name:twitter:title': brand('en') }), [`/tr/: og:title is "${brand('en')}", expected the name and phrase "${brand('tr')}"`]],
      ['an og:title above 70 characters', page('/trust/', { 'property:og:title': `${'x'.repeat(60)} · proofline`, 'name:twitter:title': `${'x'.repeat(60)} · proofline` }), ['/trust/: og:title is 72 characters, the limit is 70']],
      ['an empty alt', page('/trust/', { 'property:og:image:alt': ' ', 'name:twitter:image:alt': ' ' }), ['/trust/: og:image:alt is empty']],
    ];
    // The og:title limit is 70 characters: 70 passes and 71 fails (the title of a site page is "<text> · proofline", 12 characters of it are the name).
    const titled = (n) => { const text = `${'x'.repeat(n - 12)} · proofline`; return page('/trust/', { 'property:og:title': text, 'name:twitter:title': text }); };
    assert.deepEqual(run([titled(69)]).failures, [], '69 characters pass');
    assert.deepEqual(run([titled(70)]).failures, [], '70 characters pass');
    assert.deepEqual(run([titled(71)]).failures, ['/trust/: og:title is 71 characters, the limit is 70'], '71 characters fail');
    // The limit is for the pages the site writes: a docs page (English or Turkish) carries a synced title that may be longer, so no failure for its length. The same title on a site page fails.
    const longTitle = `${'x'.repeat(90)} · proofline`;
    for (const address of ['/docs/guides/x/', '/tr/docs/guides/x/']) {
      assert.deepEqual(run([page(address, { 'property:og:title': longTitle, 'name:twitter:title': longTitle })]).failures, [], `${address}: a 102-character title is no failure on a docs page`);
    }
    for (const address of ['/trust/', '/tr/guven/', '/docs-and-more/', '/tr/docs-and-more/']) {
      const failures = run([page(address, { 'property:og:title': longTitle, 'name:twitter:title': longTitle })]).failures;
      assert.ok(failures.includes(`${address}: og:title is 102 characters, the limit is 70`), `${address}: the limit holds: ${JSON.stringify(failures)}`);
    }
    // The type follows the address: article under /docs/ and /tr/docs/, website everywhere else (also the paths that only look like docs).
    for (const [address, expected, other] of [['/docs/guides/x/', 'article', 'website'], ['/tr/docs/guides/x/', 'article', 'website'], ['/tr/guven/', 'website', 'article'], ['/docs-and-more/', 'website', 'article'], ['/tr/docs-and-more/', 'website', 'article'], ['/', 'website', 'article']]) {
      assert.deepEqual(run([page(address)]).failures, [], `${address}: the type ${expected} passes`);
      assert.deepEqual(run([page(address, { 'property:og:type': other })]).failures, [`${address}: og:type is "${other}", expected "${expected}"`], `${address}: the type ${other} fails`);
    }
    // The site name is the lower-case name and nothing else; a missing or repeated tag is named, a wrong value is refused.
    assert.deepEqual(run([page('/trust/', { 'property:og:site_name': 'Proofline' })]).failures, ['/trust/: og:site_name is "Proofline", expected "proofline"']);
    assert.deepEqual(run([page('/trust/', { 'property:og:site_name': 'proofline.technology' })]).failures, ['/trust/: og:site_name is "proofline.technology", expected "proofline"']);
    assert.deepEqual(run([page('/trust/', { 'property:og:site_name': null })]).failures, ['/trust/: og:site_name is missing']);
    // The image alternative text is the one text of both tags: the twitter tag may not differ from the og: tag.
    assert.deepEqual(run([page('/trust/', { 'name:twitter:image:alt': 'Another alt text' })]).failures, ['/trust/: twitter:image:alt "Another alt text" differs from its og: tag "Site: A page title"']);
    assert.deepEqual(run([page('/trust/', { 'property:og:image:alt': 'Another alt text' })]).failures, ['/trust/: twitter:image:alt "Site: A page title" differs from its og: tag "Another alt text"']);
    assert.deepEqual(run([page('/trust/', { 'name:twitter:image:alt': null })]).failures, ['/trust/: twitter:image:alt is missing']);
    for (const [name, broken, expected] of cases) {
      const rest = clean().filter((p) => p.address !== broken.address);
      assert.deepEqual(run([...rest, broken]).failures, expected, name);
    }
  });

  it('checkSocial names each tag that is missing, repeated or only looks like the tag, and nothing else', () => {
    const TAGS = [
      ['name', 'description'], ['property', 'og:title'], ['property', 'og:description'], ['property', 'og:type'], ['property', 'og:site_name'], ['property', 'og:locale'],
      ['property', 'og:image'], ['property', 'og:image:width'], ['property', 'og:image:height'], ['property', 'og:image:type'], ['property', 'og:image:alt'],
      ['name', 'twitter:card'], ['name', 'twitter:title'], ['name', 'twitter:description'], ['name', 'twitter:image'], ['name', 'twitter:image:alt'],
    ];
    const O = ORIGIN;
    const tag = (kind, name) => new RegExp(`<meta ${kind}="${name}" content="[^"]*">`);
    const duplicated = (p, kind, name) => ({ ...p, html: p.html.replace(tag(kind, name), (found) => found + found) });
    // An attribute that holds the name and more is not that tag (a selector that matches a word of the attribute would count it).
    const widened = (p, kind, name) => ({ ...p, html: p.html.replace(`<meta ${kind}="${name}"`, `<meta ${kind}="${name} x"`) });
    for (const [kind, name] of TAGS) {
      assert.deepEqual(run([page('/trust/', { [`${kind}:${name}`]: null })]).failures, [`/trust/: ${name} is missing`], `${name}: missing`);
      assert.deepEqual(run([duplicated(page('/trust/'), kind, name)]).failures, [`/trust/: ${name} appears 2 times`], `${name}: repeated`);
      assert.deepEqual(run([widened(page('/trust/'), kind, name)]).failures, [`/trust/: ${name} is missing`], `${name}: the attribute holds more than the name`);
      // The other attribute kind is no tag either: <meta name="og:title"> is not <meta property="og:title">.
      const swapped = { ...page('/trust/'), html: page('/trust/').html.replace(`<meta ${kind}="${name}"`, `<meta ${kind === 'name' ? 'property' : 'name'}="${name}"`) };
      assert.deepEqual(run([swapped]).failures, [`/trust/: ${name} is missing`], `${name}: the other attribute kind`);
    }
    // The two optional tags: repeated is named once (and not also called missing), a name that only looks like the tag counts as missing.
    for (const [kind, name, message] of [['property', 'og:url', 'og:url is missing although the page has a canonical link'], ['property', 'og:locale:alternate', 'og:locale:alternate is missing although the page has hreflang links']]) {
      assert.deepEqual(run([duplicated(page('/trust/'), kind, name)]).failures, [`/trust/: ${name} appears 2 times`], `${name}: repeated`);
      assert.deepEqual(run([widened(page('/trust/'), kind, name)]).failures, [`/trust/: ${message}`], `${name}: the attribute holds more than the name`);
    }
    // A tag with no content attribute has the empty value (an alt text of no characters), never a placeholder.
    const noContent = (p, kind, name) => ({ ...p, html: p.html.replace(tag(kind, name), `<meta ${kind}="${name}">`) });
    assert.deepEqual(run([noContent(page('/trust/'), 'property', 'og:image:alt')]).failures, ['/trust/: og:image:alt is empty', '/trust/: twitter:image:alt "Site: A page title" differs from its og: tag ""']);
    assert.deepEqual(run([noContent(page('/trust/'), 'name', 'twitter:image:alt')]).failures, ['/trust/: twitter:image:alt "" differs from its og: tag "Site: A page title"']);
    // A canonical link with no href has the empty address: an og:url of no characters is the same address.
    const bareCanonical = { ...page('/trust/', { 'property:og:url': '' }), html: page('/trust/', { 'property:og:url': '' }).html.replace(/<link rel="canonical"[^>]*>/, '<link rel="canonical">') };
    assert.deepEqual(run([bareCanonical]).failures, []);
    // A closed build prints neither the canonical link nor og:url: no failure; a repeated canonical link is read at its first.
    const closed = { ...page('/trust/', { 'property:og:url': null }), html: page('/trust/', { 'property:og:url': null }).html.replace(/<link rel="canonical"[^>]*>/, '') };
    assert.deepEqual(run([closed]).failures, []);
    const twice = { ...page('/trust/'), html: page('/trust/').html.replace(/<link rel="canonical"[^>]*>/, (found) => found + `<link rel="canonical" href="${O}/other/">`) };
    assert.deepEqual(run([twice]).failures, []);
    // One hreflang link is enough to need the alternate locale; none of them with the tag is a failure, and with 3 links (x-default too) the tag is right.
    const hreflangs = (p, links) => ({ ...p, html: p.html.replace(/<link rel="alternate" hreflang="en" href="x"><link rel="alternate" hreflang="tr" href="y">/, links) });
    assert.deepEqual(run([hreflangs(page('/trust/', { 'property:og:locale:alternate': null }), '<link rel="alternate" hreflang="tr" href="y">')]).failures, ['/trust/: og:locale:alternate is missing although the page has hreflang links']);
    assert.deepEqual(run([hreflangs(page('/trust/'), '<link rel="alternate" hreflang="en" href="x"><link rel="alternate" hreflang="tr" href="y"><link rel="alternate" hreflang="x-default" href="z">')]).failures, []);
    assert.deepEqual(run([hreflangs(page('/trust/'), '<link rel="alternate" href="y">')]).failures, ['/trust/: og:locale:alternate is printed on a page with no hreflang links'], 'an alternate link with no hreflang is no hreflang link');
    // The description tags: a defect of the plain `description` tag alone is found (the three are compared, and the plain tag is the one measured).
    assert.deepEqual(run([page('/trust/', { 'name:description': 'Short.' })]).failures, ['/trust/: description, og:description and twitter:description differ', '/trust/: description is 6 characters, expected 120 to 160']);
  });

  it('checkSocial rejects a missing, misshapen or oversized image file', () => {
    const trust = '/og/trust/index.png';
    const failures = (files) => run(clean(), files).failures;
    assert.deepEqual(failures({ [trust]: null }), [`/trust/: og:image file ${trust} does not exist in the build`]);
    assert.deepEqual(failures({ [trust]: Buffer.from('not a png at all, just some text bytes of the right length') }), [`/trust/: og:image file ${trust} is not a complete PNG`]);
    assert.deepEqual(failures({ [trust]: png(1200, 600) }), [`/trust/: og:image file ${trust} is 1200 by 600, expected 1200 by 630`]);
    assert.deepEqual(failures({ [trust]: png(1200, 630, 1_000_000) }), [`/trust/: og:image file ${trust} is ${png(1200, 630, 1_000_000).length} bytes, the limit is under 1000000`]);
    assert.deepEqual(failures({ [trust]: png(1200, 630, 900_000) }), [], 'a file under the limit passes');
    // The edge: under one million bytes means 999 999 passes and 1 000 000 fails.
    assert.equal(pngOfLength(1_000_000).length, 1_000_000);
    assert.deepEqual(failures({ [trust]: pngOfLength(999_999) }), [], '999999 bytes pass');
    assert.deepEqual(failures({ [trust]: pngOfLength(1_000_000) }), [`/trust/: og:image file ${trust} is 1000000 bytes, the limit is under 1000000`], 'exactly 1000000 bytes fail');
    assert.deepEqual(failures({ [trust]: pngOfLength(1_000_001) }), [`/trust/: og:image file ${trust} is 1000001 bytes, the limit is under 1000000`]);
    // A PNG cut after its header (a half-written file) is no complete PNG, whatever its size says.
    // A whole file, every CRC matching, in which one fact differs: a wrong size is named, any other fact makes it no complete PNG.
    assert.deepEqual(failures({ [trust]: pngWhere() }), [], 'the control passes');
    for (const [name, fact, size] of ONE_FACT) {
      const expected = size === null ? `/trust/: og:image file ${trust} is not a complete PNG` : `/trust/: og:image file ${trust} is ${size.width} by ${size.height}, expected 1200 by 630`;
      assert.deepEqual(failures({ [trust]: pngWhere(fact) }), [expected], name);
    }
    assert.deepEqual(failures({ [trust]: png().subarray(0, 33) }), [`/trust/: og:image file ${trust} is not a complete PNG`], 'cut right after IHDR');
    assert.deepEqual(failures({ [trust]: png(1200, 630, 5000).subarray(0, 100) }), [`/trust/: og:image file ${trust} is not a complete PNG`], 'cut in the image data');
  });

  it('checkSocial rejects a shared or out-of-range description', () => {
    const shared = describe_('shared');
    const a = page('/trust/', { 'name:description': shared, 'property:og:description': shared, 'name:twitter:description': shared });
    const b = page('/contact/', { 'name:description': shared, 'property:og:description': shared, 'name:twitter:description': shared });
    const two = run([a, b]);
    assert.deepEqual(two.failures, [`/contact/: description is also the description of /trust/`]);
    const edit = (text) => page('/trust/', { 'name:description': text, 'property:og:description': text, 'name:twitter:description': text });
    assert.deepEqual(run([edit(describe_('x', DESCRIPTION_MIN - 1))]).failures, ['/trust/: description is 119 characters, expected 120 to 160']);
    assert.deepEqual(run([edit(describe_('x', DESCRIPTION_MAX + 1))]).failures, ['/trust/: description is 161 characters, expected 120 to 160']);
    // Both edges are inside the range: a description of exactly 120 and one of exactly 160 characters pass, each checked alone (one page each).
    for (const n of [DESCRIPTION_MIN, DESCRIPTION_MIN + 1, DESCRIPTION_MAX - 1, DESCRIPTION_MAX]) {
      assert.equal(points(describe_('edge', n)), n, `the fixture is ${n} characters`);
      assert.deepEqual(run([edit(describe_('edge', n))]).failures, [], `${n} characters pass`);
    }
    assert.deepEqual(run([edit(`${describe_('x', 150).slice(0, -1)}…`)]).failures, ['/trust/: description holds an ellipsis', '/trust/: description does not end in a full stop, "!" or "?"']);
    // An ellipsis inside the text is refused too, whatever the last character is.
    const inside = describe_('y', 150);
    assert.deepEqual(run([edit(`${inside.slice(0, 40)}…${inside.slice(41)}`)]).failures, ['/trust/: description holds an ellipsis']);
    // The closing mark is a full stop, "!" or "?": each passes, and a letter, a comma, a colon, a semicolon, a quote or a bracket does not.
    const bare = describe_('mark', 140).slice(0, -1);
    for (const mark of ['.', '!', '?']) assert.deepEqual(run([edit(`${bare}${mark}`)]).failures, [], `"${mark}" closes a description`);
    for (const mark of ['x', ',', ':', ';', ')', '"', '…']) {
      const failures = run([edit(`${bare}${mark}`)]).failures;
      assert.ok(failures.includes('/trust/: description does not end in a full stop, "!" or "?"'), `"${mark}" does not close a description: ${JSON.stringify(failures)}`);
    }
    // A mark inside the text, with the last character a letter, does not close it.
    assert.ok(run([edit(`${bare.slice(0, 50)}?${bare.slice(51)}`)]).failures.includes('/trust/: description does not end in a full stop, "!" or "?"'), 'a mark before the end is no closing mark');
    // The three tags must be one string.
    assert.deepEqual(run([page('/trust/', { 'property:og:description': describe_('other') })]).failures, ['/trust/: description, og:description and twitter:description differ']);
    // The brand suffix of either language is refused.
    for (const lang of ['en', 'tr']) {
      const suffix = ` proofline: ${PHRASE[lang]}.`;
      const text = describe_('s', 150 - suffix.length).slice(0, -1) + suffix;
      assert.ok(run([edit(text)]).failures.includes('/trust/: description ends with the brand suffix'), `${lang} suffix`);
    }
    // The not-found page is checked for its description only: it carries no canonical link and no pair, and needs no other tag.
    const lost = { address: '/404.html', html: '<!doctype html><html><head><meta name="description" content="Short."><meta property="og:description" content="Short."><meta name="twitter:description" content="Short."></head></html>' };
    assert.deepEqual(run([lost]).failures, ['/404.html: description is 6 characters, expected 120 to 160']);
    const fine = describe_('lost');
    const good = { address: '/404.html', html: lost.html.replaceAll('Short.', fine) };
    assert.deepEqual(run([good]).failures, []);
  });

  it('checkSocial reads the constants it copies from src/lib/meta.ts', () => {
    assert.deepEqual(
      { ORIGIN: COPIED.ORIGIN, DESCRIPTION_MIN: COPIED.DESCRIPTION_MIN, DESCRIPTION_MAX: COPIED.DESCRIPTION_MAX, OG_TITLE_MAX: COPIED.OG_TITLE_MAX, IMAGE_WIDTH: COPIED.IMAGE_WIDTH, IMAGE_HEIGHT: COPIED.IMAGE_HEIGHT, IMAGE_TYPE: COPIED.IMAGE_TYPE },
      { ORIGIN, DESCRIPTION_MIN, DESCRIPTION_MAX, OG_TITLE_MAX, IMAGE_WIDTH: OG_IMAGE_WIDTH, IMAGE_HEIGHT: OG_IMAGE_HEIGHT, IMAGE_TYPE: OG_IMAGE_TYPE },
    );
    assert.deepEqual(COPIED.BRAND, { en: brand('en'), tr: brand('tr') });
    assert.deepEqual(COPIED.LOCALE, OG_LOCALE);
  });
});

describe('pngSize', () => {
  it('pngSize reads the size of a PNG and rejects another file', () => {
    assert.deepEqual(pngSize(png(1200, 630)), { width: 1200, height: 630 });
    assert.deepEqual(pngSize(png(1, 2)), { width: 1, height: 2 });
    assert.equal(pngSize(Buffer.from('GIF89a and more bytes to pad the length of this buffer out')), null, 'another file type');
    assert.equal(pngSize(png().subarray(0, 20)), null, 'a cut header');
    assert.equal(pngSize(Buffer.alloc(0)), null);
    assert.equal(pngSize('text'), null, 'not a buffer');
    const noHeader = png();
    noHeader.write('IDAT', 12, 'latin1');
    assert.equal(pngSize(noHeader), null, 'a PNG whose first chunk is not IHDR');
    // The wrong type above also breaks the CRC, so the CRC check alone would refuse it. These first chunks are whole (13 bytes of data, a CRC that matches their own type)
    // and end in a valid IEND: only the type check can refuse them.
    const size13 = png().subarray(16, 29);
    for (const type of ['IDAT', 'IHDX', 'ihdr', 'PLTE']) {
      const wrongType = Buffer.concat([PNG_SIGNATURE, chunk(type, size13), chunk('IEND')]);
      assert.equal(pngSize(wrongType), null, `a whole first chunk of type ${type} is no IHDR`);
    }
    assert.deepEqual(pngSize(Buffer.concat([PNG_SIGNATURE, chunk('IHDR', size13), chunk('IEND')])), { width: 1200, height: 630 }, 'the same bytes under the type IHDR are read');
    // Each byte of the 8-byte signature counts: a file whose chunks are all valid but whose signature differs in one byte is no PNG (the IHDR label alone would not tell).
    for (let i = 0; i < 8; i++) {
      const wrong = png();
      wrong[i] ^= 0x01;
      assert.equal(pngSize(wrong), null, `signature byte ${i} changed`);
    }
    // A whole file, every CRC matching, in which exactly one fact differs (the IHDR length or type, the width, the height, the data of IEND, a signature byte): only the check of that fact can tell.
    assert.deepEqual(pngSize(pngWhere()), { width: 1200, height: 630 }, 'the control: a good card is read');
    for (const [name, fact, size] of ONE_FACT) assert.deepEqual(pngSize(pngWhere(fact)), size, name);
  });

  it('pngSize rejects a PNG that is cut, changed or followed by other bytes', () => {
    const whole = png(1200, 630, 3000);
    assert.deepEqual(pngSize(whole), { width: 1200, height: 630 });
    assert.equal(pngSize(whole.subarray(0, 33)), null, 'cut right after the IHDR chunk');
    assert.equal(pngSize(whole.subarray(0, 100)), null, 'cut in the image data');
    assert.equal(pngSize(whole.subarray(0, whole.length - 12)), null, 'cut before IEND');
    assert.equal(pngSize(whole.subarray(0, whole.length - 1)), null, 'cut in the last CRC');
    assert.equal(pngSize(Buffer.concat([whole, Buffer.from([0])])), null, 'a byte after IEND');
    const changed = Buffer.from(whole);
    changed[200] ^= 0xff;
    assert.equal(pngSize(changed), null, 'a changed byte of the image data fails its CRC');
    const wrongIhdr = Buffer.from(whole);
    wrongIhdr[17] ^= 0x01;
    assert.equal(pngSize(wrongIhdr), null, 'a changed IHDR byte fails its CRC');
    const noEnd = Buffer.concat([whole.subarray(0, whole.length - 12), chunk('IDAT', Buffer.alloc(4))]);
    assert.equal(pngSize(noEnd), null, 'the last chunk is no IEND');
    // Every byte of a whole file counts: changing any one byte (signature, length, type, data or CRC) refuses it.
    const good = pngWhere();
    for (let at = 0; at < good.length; at++) {
      const flipped = Buffer.from(good);
      flipped[at] ^= 0x01;
      assert.equal(pngSize(flipped), null, `byte ${at} changed`);
    }
    assert.equal(pngSize(Buffer.concat([good, chunk('IEND')])), null, 'a whole chunk after IEND');
    assert.equal(pngSize(new Uint8Array(good)), null, 'a Uint8Array is no Buffer');
  });
});

describe('guards mode runs the social check', () => {
  /** A temp tree with one good page and its image, as the build writes them, and a probes, pin and cache for the command guards. */
  function tree(change = {}, files = true) {
    const dir = makeTempDir('proofline-site-social-');
    const home = page('/', change);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), home.html);
    if (files) {
      mkdirSync(join(dir, 'og'), { recursive: true });
      writeFileSync(join(dir, 'og', 'index.png'), png());
    }
    return dir;
  }
  const guard = (dir, extra = []) => {
    const probes = join(makeTempDir('proofline-site-social-probes-'), 'PROBES.md');
    cpSync(join(here, 'fixtures', 'guards', 'PROBES.md'), probes);
    const r = spawnSync(process.execPath, [join(REPO, 'scripts', 'check-dist.mjs'), 'guards', dir, '--probes', probes, ...extra], { cwd: REPO, encoding: 'utf8', timeout: 25000 });
    return { status: r.status, lines: (r.stdout ?? '').split('\n').filter((l) => l !== ''), stderr: r.stderr ?? '' };
  };

  it('a good tree passes and a broken head or a missing image fails the guards with the page and the tag named', () => {
    const good = guard(tree());
    assert.equal(good.status, 0, good.lines.join('\n') + good.stderr);
    assert.equal(good.lines.at(-1), 'social: 1 pages, 1 images, 0 failures');

    const broken = guard(tree({ 'property:og:image:alt': null }));
    assert.equal(broken.status, 1);
    assert.ok(broken.lines.includes('/: og:image:alt is missing'), broken.lines.join('\n'));

    const noImage = guard(tree({}, false));
    assert.equal(noImage.status, 1);
    assert.ok(noImage.lines.includes('/: og:image file /og/index.png does not exist in the build'), noImage.lines.join('\n'));

    // The flag leaves the social check out: the command guards alone, as on a tree whose pages carry no head.
    const off = guard(tree({}, false), ['--no-social']);
    assert.equal(off.status, 0, off.lines.join('\n'));
    assert.ok(!off.lines.some((l) => l.startsWith('social:')), 'no social line with --no-social');
    const twice = guard(tree(), ['--no-social', '--no-social']);
    assert.equal(twice.status, 2, 'the flag at most once');
  });
});
