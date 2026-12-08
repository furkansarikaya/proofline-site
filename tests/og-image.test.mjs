// Node tests for the preview image template (T-1, ADR 0014): src/lib/og-image.ts renders one 1200x630 card with Satori and resvg from the committed WOFF2 fonts and the dark
// tokens, and src/lib/pipeline-geometry.ts holds the drawing it shares with the hero diagram. No test here builds the site: a card is an object, a render takes about a second, so
// the five renders below are made once and shared (cache off, so the bytes are the template's own); the cache tests use a card of their own.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { join, relative } from 'node:path';
import * as geometry from '../src/lib/pipeline-geometry.ts';
import * as image from '../src/lib/og-image.ts';
import { BRAND_MARK } from '../src/lib/nav.ts';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ENGLISH_HOME = { kind: 'home', lang: 'en', page: '/', muted: 'A script blocks', ink: 'a claim with no proof.', alt: 'proofline: A script blocks a claim with no proof.' };
const TURKISH_HOME = { kind: 'home', lang: 'tr', page: '/tr/', muted: 'Dayanaksız iddiayı', ink: 'bir script engeller.', alt: 'proofline: Dayanaksız iddiayı bir script engeller.' };
const LONGEST_EN = { kind: 'page', lang: 'en', page: '/docs/guides/long/', section: 'Guides', title: 'How a deterministic review gate decides a verdict', alt: 'Guides: How a deterministic review gate decides a verdict' };
const LONGEST_TR = { kind: 'page', lang: 'tr', page: '/tr/docs/guides/uzun/', section: 'Kılavuzlar', title: 'Deterministik bir review kapısı kararını nasıl verir', alt: 'Kılavuzlar: Deterministik bir review kapısı kararını nasıl verir' };
const TURKISH_LETTERS = 'Çalışma Öğrenci Ünite ığüşö İĞÜŞÖÇ çğıöşü';
const ALL_LETTERS = { kind: 'page', lang: 'tr', page: '/tr/guven/', section: 'Güven', title: TURKISH_LETTERS, alt: `Güven: ${TURKISH_LETTERS}` };

/** One PNG chunk: length, type, data and the CRC of type and data. */
function chunk(type, data = Buffer.alloc(0)) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * A whole PNG file, every chunk with a CRC that matches its own type and data, in which exactly one fact differs from a good 1200 by 630 card: the IHDR data length or type, the width,
 * the height, the type or data of the last chunk or one byte of the signature. A CRC check cannot refuse it; only the check of that one fact can.
 */
function pngWhere(fact = {}) {
  const { width = 1200, height = 630, ihdrType = 'IHDR', ihdrLength = 13, iendData = Buffer.alloc(0), iendType = 'IEND', idat = Buffer.alloc(10, 7), signature = SIGNATURE } = fact;
  const ihdr = Buffer.alloc(ihdrLength);
  if (ihdrLength >= 8) {
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
  }
  return Buffer.concat([signature, chunk(ihdrType, ihdr), ...(idat === null ? [] : [chunk('IDAT', idat)]), chunk(iendType, iendData)]);
}

/** The one-fact files that are no card: each is stored in the cache and must be drawn again. */
const NO_CARD = [
  ['IHDR data of 12 bytes', { ihdrLength: 12 }],
  ['IHDR data of 14 bytes', { ihdrLength: 14 }],
  ['IHDR data of 0 bytes', { ihdrLength: 0 }],
  ['IHDR type IDAT', { ihdrType: 'IDAT' }],
  ['IHDR type IHDX', { ihdrType: 'IHDX' }],
  ['IHDR type ihdr', { ihdrType: 'ihdr' }],
  ['width 1199', { width: 1199 }],
  ['width 1201', { width: 1201 }],
  ['height 629', { height: 629 }],
  ['height 631', { height: 631 }],
  ['last chunk type IENX', { iendType: 'IENX' }],
  ['last chunk type iend', { iendType: 'iend' }],
  ['IEND with 1 data byte', { iendData: Buffer.from([0]) }],
  ['IEND with 4 data bytes', { iendData: Buffer.from([1, 2, 3, 4]) }],
  ...Array.from({ length: 8 }, (_, i) => [`signature byte ${i} changed`, { signature: Buffer.from(SIGNATURE.map((byte, at) => (at === i ? byte ^ 0x01 : byte))) }]),
];

/** The width and height of a PNG from its IHDR chunk. */
const sizeOf = (bytes) => ({ width: Buffer.from(bytes).readUInt32BE(16), height: Buffer.from(bytes).readUInt32BE(20) });

const renders = {};

before(async () => {
  for (const [name, card] of Object.entries({ english: ENGLISH_HOME, turkish: TURKISH_HOME, longestEn: LONGEST_EN, longestTr: LONGEST_TR, letters: ALL_LETTERS })) {
    renders[name] = await image.renderOgImage(card, { cache: false });
  }
}, { timeout: 120000 });

describe('the preview image template', () => {
  it('Turkish letters render and a missing glyph fails the build', async () => {
    // Every Turkish letter of the two subset files renders with no call for another font: the card with all of them is a PNG.
    assert.deepEqual(Buffer.from(renders.letters).subarray(0, 8), SIGNATURE, 'the card with every Turkish letter renders');
    // A character no loaded font holds stops the render and names the segment and the page; no image is returned.
    const missing = { ...ALL_LETTERS, page: '/tr/cjk/', title: 'Başlık 漢字' };
    await assert.rejects(image.renderOgImage(missing, { cache: false }), (error) => {
      assert.match(error.message, /^og image: no font holds "[^"]*漢[^"]*" \(\/tr\/cjk\/\)$/);
      return true;
    });
  });

  it('renderOgImage returns a 1200 by 630 PNG under one megabyte', () => {
    for (const name of ['english', 'turkish', 'longestEn', 'longestTr']) {
      const bytes = Buffer.from(renders[name]);
      assert.deepEqual(bytes.subarray(0, 8), SIGNATURE, `${name}: PNG signature`);
      assert.deepEqual(sizeOf(bytes), { width: 1200, height: 630 }, `${name}: 1200 by 630`);
      assert.ok(bytes.length > 2000 && bytes.length < 1_000_000, `${name}: ${bytes.length} bytes is under one megabyte and is a drawn picture`);
    }
  });

  it('the same card renders the same bytes twice', async () => {
    const again = await image.renderOgImage(ENGLISH_HOME, { cache: false });
    assert.ok(Buffer.from(again).equals(Buffer.from(renders.english)), 'two renders of one card with the cache off are byte for byte equal');
    assert.ok(!Buffer.from(renders.turkish).equals(Buffer.from(renders.english)), 'two different cards are two different pictures');
  });

  describe('cache', () => {
    const card = { kind: 'page', lang: 'en', page: '/cache-test/', section: 'Site', title: 'Cache test page', alt: 'Site: Cache test page' };
    after(() => rmSync(image.cachePath(card), { force: true }));

    it('the render cache lives under node_modules/.astro and ignores a corrupt file', async () => {
      const file = image.cachePath(card);
      assert.equal(relative(join(process.cwd(), 'node_modules', '.astro', 'proofline-og'), file).startsWith('..'), false, `the cache file ${file} is under node_modules/.astro/proofline-og`);
      assert.equal(image.ogCacheDir(), join(process.cwd(), 'node_modules', '.astro', 'proofline-og'));
      rmSync(file, { force: true });
      const first = Buffer.from(await image.renderOgImage(card));
      assert.ok(existsSync(file), 'a render with the cache on writes its file');
      assert.ok(readFileSync(file).equals(first), 'the file holds the rendered bytes');
      // A truncated file is no PNG of 1200 by 630: it is ignored, the card is drawn again and the file is rewritten.
      truncateSync(file, 10);
      const second = Buffer.from(await image.renderOgImage(card));
      assert.ok(second.equals(first), 'the card renders the same bytes after the file was cut');
      assert.equal(statSync(file).size, first.length, 'the cut file was written again');
      // A good file is read back: the third call returns the stored bytes.
      assert.ok(Buffer.from(await image.renderOgImage(card)).equals(first), 'a good cache file returns the same bytes');
      // A file that keeps the signature and a 1200 by 630 IHDR but is cut later, has a changed byte, or holds more than the PNG is no card either: each is drawn again and the file is rewritten.
      const damaged = {
        'cut after the header (100 bytes)': first.subarray(0, 100),
        'cut one byte before the end': first.subarray(0, first.length - 1),
        'cut before IEND': first.subarray(0, first.length - 12),
        'a byte of the image data changed': Buffer.concat([first.subarray(0, 200), Buffer.from([first[200] ^ 0xff]), first.subarray(201)]),
        'bytes after IEND': Buffer.concat([first, Buffer.from([0])]),
        'empty': Buffer.alloc(0),
        'a whole chunk after IEND': Buffer.concat([first, chunk('IEND')]),
      };
      // A whole file, every CRC matching, in which exactly one fact differs from a card: only the check of that fact refuses it.
      for (const [name, fact] of NO_CARD) damaged[name] = pngWhere(fact);
      // Every byte of a whole file counts: changing any one byte (signature, length, type, data or CRC) makes it no card.
      const good = pngWhere();
      for (let at = 0; at < good.length; at++) {
        const flipped = Buffer.from(good);
        flipped[at] ^= 0x01;
        damaged[`byte ${at} of a whole file changed`] = flipped;
      }
      for (const [name, bytes] of Object.entries(damaged)) {
        writeFileSync(file, bytes);
        const again = Buffer.from(await image.renderOgImage(card));
        assert.ok(again.equals(first), `${name}: the card is drawn again`);
        assert.ok(readFileSync(file).equals(first), `${name}: the file is written again`);
      }
      // The control: the same file with every fact right is a card, so it is read back as it is and never drawn again (the cases above fail for their one fact, not for the shape).
      writeFileSync(file, good);
      const kept = Buffer.from(await image.renderOgImage(card));
      assert.ok(kept.equals(good), 'a whole 1200 by 630 file with matching CRCs is returned as stored');
      assert.ok(readFileSync(file).equals(good), 'and the file is not written again');
      // The smallest whole file (signature, IHDR, IEND: 45 bytes) is a card too.
      const smallest = pngWhere({ idat: null });
      assert.equal(smallest.length, 45);
      writeFileSync(file, smallest);
      assert.ok(Buffer.from(await image.renderOgImage(card)).equals(smallest), 'a whole 45-byte file is returned as stored');
    });
  });

  it('section words are uppercased with the rule of the card language', () => {
    assert.equal(image.sectionLabel({ kind: 'page', lang: 'tr', section: 'İletişim' }), 'İLETİŞİM');
    assert.equal(image.sectionLabel({ kind: 'page', lang: 'tr', section: 'Site' }), 'SİTE', 'the Turkish i becomes the dotted capital I');
    assert.equal(image.sectionLabel({ kind: 'page', lang: 'tr', section: 'Kılavuzlar' }), 'KILAVUZLAR', 'the dotless i stays dotless');
    assert.equal(image.sectionLabel({ kind: 'page', lang: 'en', section: 'Site' }), 'SITE');
  });

  it('the muted part of a home headline stays on one line', () => {
    // At 72 the first part wraps into two lines (3 lines in all fit 4), so without the rule the size is 72; with it the size falls to the first one at which the first part holds one line.
    assert.equal(image.fitSize(['Proof beats claims', 'ships'], '/p/', 4), 72, 'no rule: two lines of the first part are allowed');
    assert.equal(image.fitSize(['Proof beats claims', 'ships'], '/p/', 4, true), 48, 'the first part must stay on one line');
    assert.throws(() => image.fitSize(['Proof beats claims and plans', 'ships'], '/p/', 4, true), /^Error: og image: title does not fit \(\/p\/\)$/, 'a first part that wraps at every size fails');
    // The two home cards: the sizes the real headlines get, and the size the card tree prints for the headline.
    assert.equal(image.fitSize([ENGLISH_HOME.muted, ENGLISH_HOME.ink], '/', 4), 72);
    assert.equal(image.fitSize([ENGLISH_HOME.muted, ENGLISH_HOME.ink], '/', 4, true), 56);
    assert.equal(image.fitSize([TURKISH_HOME.muted, TURKISH_HOME.ink], '/tr/', 4, true), 48);
    const sizes = (node, found = new Set()) => {
      if (typeof node?.props?.style?.fontSize === 'number') found.add(node.props.style.fontSize);
      for (const child of [node?.props?.children].flat()) if (child !== null && typeof child === 'object') sizes(child, found);
      return found;
    };
    assert.ok(sizes(image.cardTree(ENGLISH_HOME)).has(56) && !sizes(image.cardTree(ENGLISH_HOME)).has(72), 'the English home headline is printed at 56');
    assert.ok(sizes(image.cardTree(TURKISH_HOME)).has(48) && !sizes(image.cardTree(TURKISH_HOME)).has(72), 'the Turkish home headline is printed at 48');
  });

  it('a title that fits no size fails the build', async () => {
    assert.equal(image.fitSize(['Contact'], '/contact/', 3), 72, 'a short title takes the largest size');
    assert.equal(image.fitSize(['Claude Code and Codex'], '/claude-code-and-codex/', 3), 72);
    const longest = image.fitSize([LONGEST_EN.title], LONGEST_EN.page, 3);
    assert.ok(longest >= 44 && longest <= 72, `the longest title takes a size of the ladder, got ${longest}`);
    assert.throws(() => image.fitSize(['word '.repeat(60).trim()], '/too/long/', 3), /^Error: og image: title does not fit \(\/too\/long\/\)$/);
    assert.throws(() => image.fitSize(['A' + 'x'.repeat(40)], '/one/word/', 3), /og image: title does not fit \(\/one\/word\/\)/, 'one word wider than the column fits no size');
    const overlong = { ...LONGEST_EN, page: '/too/long/', title: 'word '.repeat(60).trim() };
    await assert.rejects(image.renderOgImage(overlong, { cache: false }), /^Error: og image: title does not fit \(\/too\/long\/\)$/);
  });

  it('the width estimate counts a capital, a digit and a Turkish capital wide and every other character narrow', () => {
    // A word of 12 narrow characters is 6.72 em wide, so it stays on a line of 7.08 em (the column at 72); 12 wide ones are 7.44 em and no longer fit, so the title takes 64.
    for (const char of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ...'ÇĞİÖŞÜ', ...'0123456789']) assert.equal(image.fitSize([char.repeat(12)], '/w/', 1), 64, `${char} is counted wide`);
    for (const char of [...'abcdefghijklmnopqrstuvwxyz', ...'çğıöşü', ...'.,-·_/']) assert.equal(image.fitSize([char.repeat(12)], '/w/', 1), 72, `${char} is counted narrow`);
    // The space between two words is counted too: 11 narrow characters, a space and one more fill 7.28 em, so at 72 they wrap into two lines and the title takes 64 for one line.
    assert.equal(image.fitSize(['aaaaaaaaaaa a'], '/w/', 1), 64);
    assert.equal(image.fitSize(['aaaaaaaaaa a'], '/w/', 1), 72, 'a space and 11 narrow characters in all fit (6.72 em)');
  });

  it('white space around and between the words of a title does not count', () => {
    // 12 narrow characters fill one line at 72 with room to spare; a space after them (7.28 em) would not fit, so a title that counted the empty word after a trailing space would wrap.
    for (const text of ['aaaaaaaaaaaa', 'aaaaaaaaaaaa ', ' aaaaaaaaaaaa', '  aaaaaaaaaaaa  ', 'aaaaaaaaaaaa\n', '\taaaaaaaaaaaa\t']) assert.equal(image.fitSize([text], '/w/', 1), 72, JSON.stringify(text));
    assert.equal(image.fitSize(['aaaaa  \n\t aaaaa'], '/w/', 1), image.fitSize(['aaaaa aaaaa'], '/w/', 1), 'a run of white space is one space');
    assert.equal(image.fitSize(['  '], '/w/', 1), 72, 'a title of white space only takes the largest size');
  });

  it('a word wider than the column fits no size in any part of the title', () => {
    const wide = `S${'u'.repeat(40)}`;
    assert.throws(() => image.fitSize([wide, 'ok'], '/p/', 4), /^Error: og image: title does not fit \(\/p\/\)$/, 'the first part has the wide word');
    assert.throws(() => image.fitSize(['ok', wide], '/p/', 4), /^Error: og image: title does not fit \(\/p\/\)$/, 'the second part has the wide word');
    assert.throws(() => image.fitSize([wide, 'ok'], '/p/', 4, true), /^Error: og image: title does not fit \(\/p\/\)$/);
    assert.equal(image.fitSize(['ok', 'ok'], '/p/', 4), 72);
  });

  it('a page card holds at most three title lines', async () => {
    // Measured with the estimate fitSize uses on the committed fonts: this title wraps into four lines at 44 and into more at every larger size, so 4 lines accept it and 3 refuse it.
    const fourLines = { ...LONGEST_EN, page: '/docs/guides/four/', title: 'How a deterministic review gate decides a verdict and records the proof' };
    assert.equal(image.fitSize([fourLines.title], fourLines.page, 4), 44, 'it fits four lines');
    assert.throws(() => image.fitSize([fourLines.title], fourLines.page, 3), /og image: title does not fit/, 'it does not fit three');
    assert.throws(() => image.cardTree(fourLines), /^Error: og image: title does not fit \(\/docs\/guides\/four\/\)$/, 'a page card holds at most three title lines');
    await assert.rejects(image.renderOgImage(fourLines, { cache: false }), /^Error: og image: title does not fit \(\/docs\/guides\/four\/\)$/);
    // The control: a title that fills three lines at 48 still draws, and the tree prints it at the size fitSize gives it for three lines.
    const threeLines = { ...LONGEST_EN, page: '/docs/guides/three/', title: Array(8).fill('claim').join(' ') };
    assert.equal(image.fitSize([threeLines.title], threeLines.page, 3), 48);
    assert.throws(() => image.fitSize([threeLines.title], threeLines.page, 2), /og image: title does not fit/, 'it needs exactly three lines: two refuse it');
    assert.doesNotThrow(() => image.cardTree(threeLines));
    assert.deepEqual(sizeOf(await image.renderOgImage(threeLines, { cache: false })), { width: 1200, height: 630 }, 'a page card that needs exactly three lines is drawn');
  });

  it('a home card holds at most four headline lines', async () => {
    // The home headline: a first part on one line and in all at most four lines. This ink needs five lines at its best size (48), so four lines refuse it and five accept it.
    const fiveLines = { ...ENGLISH_HOME, page: '/five/', ink: 'a claim with no proof, a plan with no check, a review that nobody' };
    assert.equal(image.fitSize([fiveLines.muted, fiveLines.ink], fiveLines.page, 5, true), 48, 'it fits five lines');
    assert.throws(() => image.fitSize([fiveLines.muted, fiveLines.ink], fiveLines.page, 4, true), /og image: title does not fit/, 'it does not fit four');
    assert.throws(() => image.cardTree(fiveLines), /^Error: og image: title does not fit \(\/five\/\)$/, 'a home card holds at most four headline lines');
    await assert.rejects(image.renderOgImage(fiveLines, { cache: false }), /^Error: og image: title does not fit \(\/five\/\)$/);
    // The control from below: a headline that needs exactly four lines at its best size (48) draws. Three lines refuse it, four accept it, and the tree and the renderer both take it.
    const fourLines = { ...ENGLISH_HOME, page: '/four/', ink: 'a claim with no proof, a plan with no check, a review' };
    assert.equal(image.fitSize([fourLines.muted, fourLines.ink], fourLines.page, 4, true), 48, 'it fits four lines');
    assert.throws(() => image.fitSize([fourLines.muted, fourLines.ink], fourLines.page, 3, true), /og image: title does not fit/, 'it needs exactly four lines: three refuse it');
    assert.doesNotThrow(() => image.cardTree(fourLines), 'a home card that needs exactly four lines is drawn');
    assert.deepEqual(sizeOf(await image.renderOgImage(fourLines, { cache: false })), { width: 1200, height: 630 }, 'the renderer draws it');
    assert.doesNotThrow(() => image.cardTree(ENGLISH_HOME));
    assert.doesNotThrow(() => image.cardTree(TURKISH_HOME));
  });
});

describe('the card tree', () => {
  const INK = '#e8e4dc';
  const MUTED = '#979c9f';
  const HEADLINE = 'Stack Sans Headline, Stack Sans Headline Ext';
  const MONO = 'JetBrains Mono, JetBrains Mono Ext';
  const tokens = image.darkTokens();
  const gates = image.gatesSvg(tokens);

  /** The tree with every picture address decoded: the gate drawing is named, the wordmark is its SVG text. */
  const plain = (node) => {
    if (Array.isArray(node)) return node.map(plain);
    if (node === null || typeof node !== 'object') return node;
    return Object.fromEntries(Object.entries(node).map(([key, value]) => {
      if (key !== 'src') return [key, plain(value)];
      assert.ok(value.startsWith('data:image/svg+xml;base64,'), 'a picture is an inline SVG');
      const svg = Buffer.from(value.split(',')[1], 'base64').toString();
      return [key, svg === gates ? '<gates>' : svg];
    }));
  };
  const div = (style, children) => ({ type: 'div', props: { style, ...(children === undefined ? {} : { children }) } });
  const headline = (size, color, value, spacing) => div({ display: 'flex', fontFamily: HEADLINE, fontWeight: 400, fontSize: size, lineHeight: 1.08, letterSpacing: spacing, color }, value);
  const column = (children) => div({ display: 'flex', flexDirection: 'column', position: 'absolute', left: 74, bottom: 74, width: 510 }, children);
  const mono = (top, place, children) => div({ display: 'flex', position: 'absolute', top, height: 15, fontFamily: MONO, fontWeight: 500, fontSize: 15, lineHeight: '15px', letterSpacing: 0.3, color: INK, whiteSpace: 'nowrap', ...place }, children);
  const gateLabel = (top, right, n, word) => mono(top, { right }, [div({ display: 'flex', opacity: 0.6, marginRight: 9.3 }, n), div({ display: 'flex' }, word)]);

  /** The parts every card shares, in the order the tree holds them, and the one part (the text column) that differs. */
  const wanted = (text) => div({ display: 'flex', position: 'relative', width: 1200, height: 630, backgroundColor: '#111416' }, [
    ...[50, 142, 233, 325, 417, 508, 600, 692, 783, 875, 967, 1058, 1149].map((left) => div({ position: 'absolute', left, top: 0, width: 1, height: 630, backgroundColor: 'rgba(232, 228, 220, 0.07)' })),
    { type: 'img', props: { style: { position: 'absolute', left: 74, top: 74 }, src: `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 22 22"><path d="${BRAND_MARK}" fill="none" stroke="${INK}" stroke-width="1.6"/></svg>`, width: 34, height: 34 } },
    div({ display: 'flex', position: 'absolute', left: 122, top: 74, height: 34, alignItems: 'center', fontFamily: HEADLINE, fontWeight: 400, fontSize: 34, lineHeight: '34px', letterSpacing: -0.34, color: INK, whiteSpace: 'nowrap' }, 'proofline'),
    text,
    { type: 'img', props: { style: { position: 'absolute', left: 602, top: 185 }, src: '<gates>', width: 540, height: 381.2 } },
    mono(445.3, { left: 589.6, width: 120, justifyContent: 'center', opacity: 0.75 }, 'TASK'),
    gateLabel(367, 457.3, '01', 'PLAN'),
    gateLabel(326, 386.3, '02', 'TEST'),
    gateLabel(285.1, 315.3, '03', 'REVIEW'),
    gateLabel(244.1, 244.3, '04', 'SECURITY'),
    gateLabel(203.1, 173.2, '05', 'VERIFY'),
    mono(200.1, { right: 63.1 }, 'CODE_DONE'),
    mono(440.2, { left: 814.3, width: 120, justifyContent: 'center' }, 'BLOCKED'),
  ]);

  it('a home card is the hairlines, the wordmark, the two-tone headline, the gate drawing and its eight labels', () => {
    assert.deepEqual(plain(image.cardTree(ENGLISH_HOME, tokens)), wanted(column([
      headline(56, MUTED, 'A script blocks', -1.568),
      headline(56, INK, 'a claim with no proof.', -1.568),
    ])));
    // The Turkish home card is the same layout at the size its headline gets (48), muted part first.
    assert.deepEqual(plain(image.cardTree(TURKISH_HOME, tokens)), wanted(column([
      headline(48, MUTED, 'Dayanaksız iddiayı', -1.344),
      headline(48, INK, 'bir script engeller.', -1.344),
    ])));
  });

  it('a page card is the same layout with the section word above the title', () => {
    const section = (word) => div({ display: 'flex', fontFamily: MONO, fontWeight: 500, fontSize: 26, lineHeight: '26px', letterSpacing: 3.12, color: MUTED, marginBottom: 20 }, word);
    assert.deepEqual(plain(image.cardTree(LONGEST_TR, tokens)), wanted(column([section('KILAVUZLAR'), headline(44, INK, LONGEST_TR.title, -1.232)])));
    assert.deepEqual(plain(image.cardTree(LONGEST_EN, tokens)), wanted(column([section('GUIDES'), headline(44, INK, LONGEST_EN.title, -1.232)])));
    const eight = { ...LONGEST_EN, title: Array(8).fill('claim').join(' ') };
    assert.deepEqual(plain(image.cardTree(eight, tokens)), wanted(column([section('GUIDES'), headline(48, INK, eight.title, -1.344)])));
    const short = { ...LONGEST_EN, title: 'Contact' };
    assert.deepEqual(plain(image.cardTree(short, tokens)), wanted(column([section('GUIDES'), headline(72, INK, 'Contact', -2.016)])));
  });

  it('the tree reads the dark tokens of tokens.css by default and paints the tokens it is given', () => {
    assert.deepEqual(image.cardTree(ENGLISH_HOME), image.cardTree(ENGLISH_HOME, tokens));
    const other = { frame: '#010203', ink: '#040506', muted: '#070809', accent: '#0a0b0c', block: '#0d0e0f', grid: '#101112' };
    const tree = JSON.stringify(plain(image.cardTree(ENGLISH_HOME, other)));
    for (const name of ['frame', 'ink', 'muted', 'grid']) assert.ok(tree.includes(other[name]), `the ${name} token is painted`);
    assert.ok(!tree.includes('#111416') && !tree.includes('#e8e4dc') && !tree.includes('#979c9f'), 'no colour of the real tokens is left');
  });
});

describe('the gate drawing', () => {
  it('the dark tokens are read from tokens.css and a missing one throws', () => {
    const tokens = image.darkTokens();
    assert.deepEqual(
      { frame: tokens.frame, ink: tokens.ink, muted: tokens.muted, accent: tokens.accent, block: tokens.block, grid: tokens.grid },
      { frame: '#111416', ink: '#e8e4dc', muted: '#979c9f', accent: '#4aa3b8', block: '#e0354a', grid: 'rgba(232, 228, 220, 0.07)' },
    );
    assert.throws(() => image.parseDarkTokens(':root[data-theme="dark"] { --frame: #111416; --ink: #e8e4dc; }'), /missing --muted/);
    assert.throws(() => image.parseDarkTokens(':root { --frame: #111416; }'), /dark/);
  });

  it('the gate SVG has no class, var, text element or gradient', () => {
    const svg = image.gatesSvg(image.darkTokens());
    for (const forbidden of ['class=', 'var(', '<text', '<tspan', 'gradient', 'filter', '<style', 'url(#']) assert.ok(!svg.includes(forbidden), `the gate SVG holds no ${forbidden}`);
    assert.match(svg, /^<svg [^>]*viewBox="0 0 850 600"/, 'the 850 by 600 viewBox of the hero drawing');
    // The paint is inlined: the five token colours and nothing else (an opacity is a number, not a colour).
    const colours = new Set([...svg.matchAll(/(?:fill|stroke)="(#[0-9a-f]{6})"/g)].map((m) => m[1]));
    assert.deepEqual([...colours].sort(), ['#111416', '#4aa3b8', '#e0354a', '#e8e4dc'], 'frame, ink, accent and block only');
    assert.equal((svg.match(/#e0354a/g) ?? []).length, 1, 'the block colour fills one top: the blocked slab');
    assert.equal((svg.match(/#4aa3b8/g) ?? []).length, 1, 'the accent fills one top: the finished slab');
    assert.match(svg, /translate\(686\.4 -396\)/, 'the finished slab sits at the exit');
    assert.match(svg, /translate\(312 -180\)/, 'the blocked slab sits at the review gate');
  });

  it('the gate SVG is built from the shared geometry of the hero drawing', () => {
    const svg = image.gatesSvg(image.darkTokens());
    // Literal values read from the page the hero diagram renders (belt entry, first gate), so a change of either side shows here.
    assert.equal(geometry.belt.left, '10,521.5 93.2,569.5 93.2,557.5 10,509.5');
    assert.equal(geometry.belt.top, '10,509.5 756.2,79 839.4,127 93.2,557.5');
    assert.equal(geometry.beltDash, '69.8,523 779.6,113.5');
    assert.equal(geometry.gates.length, 5);
    assert.deepEqual(geometry.gates.map((g) => g.name), ['PLAN', 'TEST', 'REVIEW', 'SECURITY', 'VERIFY']);
    assert.equal(geometry.gates[0].back.left, '124.9,425.2 137.9,432.7 137.9,352.7 124.9,345.2');
    assert.deepEqual([geometry.gates[0].labelX, geometry.gates[0].labelY, geometry.gates[4].labelY], [221.4, 306.8, 48.8]);
    assert.deepEqual([geometry.taskX, geometry.taskY, geometry.exitX, geometry.blockX, geometry.blockY], [75, 520, 761.4, 116.6, 556]);
    for (const points of [geometry.belt.left, geometry.belt.top, geometry.beltDash, geometry.gates[0].back.left, geometry.gates[4].lintel.top, geometry.slab.top, geometry.check, geometry.crossAlong]) {
      assert.ok(svg.includes(`points="${points}"`), `the gate SVG draws the points ${points}`);
    }
    assert.equal((svg.match(/<polygon/g) ?? []).length > 80, true, 'belt, five gates in two parts, two slabs: more than eighty polygons');
  });

  it('the gate labels are placed from the geometry anchors, scaled into the drawing box', () => {
    const labels = image.gateLabels();
    assert.deepEqual(labels.map((l) => l.text), ['TASK', '01 PLAN', '02 TEST', '03 REVIEW', '04 SECURITY', '05 VERIFY', 'CODE_DONE', 'BLOCKED']);
    const done = labels.find((l) => l.text === 'CODE_DONE');
    assert.equal(done.anchor, 'end');
    assert.ok(Math.abs(done.x - (602 + 0.6353 * 842)) < 0.2, `CODE_DONE ends at x ${done.x}`);
    for (const label of labels) assert.ok(label.x <= 1150 && label.x >= 50 && label.y <= 580 && label.y >= 50, `${label.text} stays inside the safe area (${label.x}, ${label.y})`);
  });
});

describe('the renderer dependencies', () => {
  it('satori and resvg are exact-pinned dependencies and the lock holds them', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'));
    assert.equal(manifest.dependencies.satori, '0.63.2', 'satori is a dependency at the exact version of ADR 0014');
    assert.equal(manifest.dependencies['@resvg/resvg-js'], '2.6.2', 'resvg-js is a dependency at the exact version of ADR 0014');
    assert.equal(manifest.devDependencies?.satori, undefined, 'the renderer is a build dependency, not a dev dependency');
    const lock = JSON.parse(readFileSync(join(process.cwd(), 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages['node_modules/satori']?.version, '0.63.2', 'the lock holds satori 0.63.2');
    assert.equal(lock.packages['node_modules/@resvg/resvg-js']?.version, '2.6.2', 'the lock holds resvg-js 2.6.2');
    assert.ok(lock.packages['node_modules/@resvg/resvg-js-linux-x64-gnu'], 'the lock holds the binary CI and Vercel install');
  });
});
