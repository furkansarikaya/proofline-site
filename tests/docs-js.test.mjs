// Node tests for the docs surface script and sheet (TASK-053, GH-44): the three tokens and their contrast (AC-16), the absence of motion in docs.css (AC-21)
// and the size, the content and the loading of public/assets/docs.js (AC-22, AC-28). The tests read the source files; the page test builds the fixture site
// of tests/fixtures/docs/archive.json into a folder of its own. The browser behaviour of the script is in tests/browser/docs-js.mjs (ADR 0009).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { ENV_KEYS } from '../src/lib/indexing.ts';
import { blobId, buildLock, listing, serializeLock, treeText } from '../scripts/lib/lock.mjs';
import { makeTempDir } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => (existsSync(join(root, rel)) ? readFileSync(join(root, rel), 'utf8') : '');
const archive = JSON.parse(read('tests/fixtures/docs/archive.json'));
// The fixture pages are a few words long, and the meta description of a page is derived from its text (ADR 0014: 120 to 160 characters, a page with too little text fails the build), so each
// page of the fixture gets one more paragraph here, before the lock is built; the Turkish guides get a Turkish one after their blob ids are filled in.
const PAD = { en: 'This fixture page has one more paragraph, so that the description of the page can be derived from whole sentences of its own text.', tr: 'Bu örnek sayfada bir paragraf daha var; sayfanın açıklaması kendi cümlelerinden çıkarılabilsin diye eklendi ve yeterince uzundur.' };
const PAGE_FILE = /^(docs\/.*|skills\/[^/]+\/SKILL)\.md$/;
const padded = (files) => Object.fromEntries(Object.entries(files).map(([path, text]) => [path, PAGE_FILE.test(path) ? `${text.trimEnd()}\n\n${PAD.en}\n` : text]));
const padTr = (text) => `${text.trimEnd()}\n\n${PAD.tr}\n`;


const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** The fixture site of tests/fixtures/docs/archive.json, built once into a folder of its own: the source, the scripts and the public files of the repository. */
let built = null;
function fixtureBuild() {
  if (built !== null) return built;
  const dir = makeTempDir('proofline-site-docs-js-');
  for (const name of ['src', 'scripts', 'public']) cpSync(join(root, name), join(dir, name), { recursive: true });
  for (const name of ['astro.config.mjs', 'package.json']) cpSync(join(root, name), join(dir, name));
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  for (const name of readdirSync(join(root, 'node_modules'))) if (!name.startsWith('.')) symlinkSync(join(root, 'node_modules', name), join(dir, 'node_modules', name));
  for (const name of readdirSync(join(dir, 'src', 'pages'))) {
    if (!['robots.txt.ts', 'sitemap.xml.ts', 'llms.txt.ts'].includes(name)) rmSync(join(dir, 'src', 'pages', name), { recursive: true, force: true });
  }
  const files = padded({ ...archive.files });
  const fill = (text) => text.replace(/\{\{blob:([^}]+)\}\}/g, (_, path) => blobId(Buffer.from(files[path])));
  files['docs/guides/tr/gunluk-kullanim.md'] = padTr(fill(archive.turkish.daily));
  files['docs/guides/tr/prompt-katalogu.md'] = padTr(fill(archive.turkish.prompt));
  const entries = Object.entries(files).map(([path, text]) => ({ path, type: 'blob', data: Buffer.from(text) }));
  put(join(dir, 'sync', 'pin.json'), `${JSON.stringify({ commit: archive.commit, tag: archive.tag })}\n`);
  put(join(dir, 'sync', 'lock.json'), serializeLock(buildLock(archive.commit, entries)));
  put(join(dir, '.cache', 'sync', archive.commit, 'listing.tsv'), treeText(listing(entries)));
  for (const [path, text] of Object.entries(files)) put(join(dir, '.cache', 'sync', archive.commit, ...path.split('/')), text);
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  const out = join(makeTempDir('proofline-site-docs-dist-'), 'dist');
  const run = spawnSync(process.execPath, [join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build', '--outDir', out], { cwd: dir, env, encoding: 'utf8', timeout: 300000 });
  assert.equal(run.status, 0, `the fixture build exits 0: ${(run.stdout ?? '') + (run.stderr ?? '')}`.slice(-600));
  built = out;
  return out;
}
const pageOf = (address) => load(readFileSync(join(fixtureBuild(), ...address.split('/').filter(Boolean), 'index.html'), 'utf8'));

// ---- a small reader of tokens.css: the custom properties of each of the four blocks -------------------------------------------------------------------

/** { name: value } of the custom properties inside one block of the sheet, found by its opening line. */
function block(css, opening) {
  const at = css.indexOf(opening);
  assert.ok(at >= 0, `tokens.css holds the block "${opening}"`);
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
  return Object.fromEntries([...body.matchAll(/(--[a-z-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

// ---- the WCAG 2.x contrast ratio ---------------------------------------------------------------------------------------------------------------------

const channel = (c) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('docs tokens', () => {
  it('docs tokens: the three tokens and the contrast of ink and muted', () => {
    const css = read('src/styles/tokens.css');
    const blocks = {
      'light by default': block(css, ':root {'),
      'dark by system setting': block(css, ':root:not([data-theme="light"]) {'),
      'light by attribute': block(css, ':root[data-theme="light"] {'),
      'dark by attribute': block(css, ':root[data-theme="dark"] {'),
    };
    const WANT = {
      light: { '--install-bg': '#e8e5df', '--code-bg': 'rgba(10, 10, 10, 0.07)', '--measure': '33em' },
      dark: { '--install-bg': '#121618', '--code-bg': 'rgba(232, 228, 220, 0.09)', '--measure': '33em' },
    };
    for (const [label, tokens] of Object.entries(blocks)) {
      const mode = label.startsWith('dark') ? 'dark' : 'light';
      for (const [name, value] of Object.entries(WANT[mode])) assert.equal(tokens[name], value, `${label}: ${name} holds ${value}`);
    }
    // the contrast of --ink and --muted on --install-bg, computed from the token values of the file (two decimals)
    const want = { light: { ink: 15.75, muted: 5.62 }, dark: { ink: 14.36, muted: 6.56 } };
    for (const [label, mode] of [['light by default', 'light'], ['light by attribute', 'light'], ['dark by system setting', 'dark'], ['dark by attribute', 'dark']]) {
      const tokens = blocks[label];
      const ink = Number(ratio(tokens['--ink'], tokens['--install-bg']).toFixed(2));
      const muted = Number(ratio(tokens['--muted'], tokens['--install-bg']).toFixed(2));
      assert.equal(ink, want[mode].ink, `${label}: ink on --install-bg is ${want[mode].ink}`);
      assert.equal(muted, want[mode].muted, `${label}: muted on --install-bg is ${want[mode].muted}`);
      assert.ok(ink >= 4.5 && muted >= 4.5, `${label}: both ratios are at least 4.5`);
    }
  });
});

// ---- AC-21: no motion in docs.css -----------------------------------------------------------------------------------------------------------------

describe('docs css', () => {
  it('docs css: no transition, no animation, no smooth scroll', () => {
    const css = read('src/styles/docs.css');
    assert.ok(css.length > 0, 'src/styles/docs.css exists');
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
    // the sheet is the real one before its absences mean anything: it holds the columns, the three breakpoints and the focus ring
    assert.match(code, /grid-template-columns:\s*256px minmax\(0, var\(--measure\)\) 216px/, 'docs.css holds the three columns');
    for (const query of ['1179px', '819px', '720px']) assert.ok(code.includes(`@media (max-width: ${query})`), `docs.css holds the ${query} breakpoint`);
    assert.match(code, /outline:\s*2px solid var\(--accent\)/, 'docs.css holds the focus ring');
    assert.doesNotMatch(code, /transition|animation|@keyframes/i, 'docs.css holds no transition and no animation');
    for (const match of code.matchAll(/scroll-behavior\s*:\s*([^;}]+)/g)) assert.equal(match[1].trim(), 'auto', 'a scroll-behavior is never smooth');
    // colours come from the tokens: no colour literal outside var(--token); no shadow, no gradient, no radius
    assert.doesNotMatch(code, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/, 'docs.css holds no colour literal');
    assert.doesNotMatch(code, /gradient|box-shadow\s*:\s*(?!none)|border-radius\s*:\s*(?!0)/i, 'no gradient, shadow or radius');
  });
});

// ---- AC-22: the size of docs.js and how the pages load it ---------------------------------------------------------------------------------------------

describe('docs.js', () => {
  it('docs.js: size and how pages load it', { timeout: 600000 }, () => {
    const file = join(root, 'public', 'assets', 'docs.js');
    assert.ok(existsSync(file), 'public/assets/docs.js exists');
    const code = readFileSync(file, 'utf8');
    assert.ok(statSync(file).size <= 4096, `docs.js is at most 4096 bytes (${statSync(file).size})`);
    for (const word of ['document.cookie', 'fetch', 'XMLHttpRequest', 'sendBeacon', 'eval']) assert.ok(!code.includes(word), `docs.js holds no ${word}`);
    const storage = [...code.matchAll(/localStorage\s*\.\s*(\w+)\s*\(([^)]*)\)/g)];
    assert.ok(storage.length >= 2, 'docs.js reads and writes the saved theme');
    for (const [call, method, args] of storage) {
      assert.match(method, /^(getItem|setItem)$/, `${call}: only getItem and setItem`);
      assert.match(args, /^\s*(['"])theme\1/, `${call}: only the key theme`);
    }
    assert.equal([...code.matchAll(/localStorage/g)].length, storage.length, 'every use of localStorage is one of those calls');
    assert.doesNotMatch(code, /sessionStorage|indexedDB|\.cookie/, 'no other storage');

    for (const [address, lang] of [['/docs/concepts/workflow/', 'en'], ['/tr/docs/guides/gunluk-kullanim/', 'tr']]) {
      const $ = pageOf(address);
      assert.equal($('html').attr('lang'), lang);
      // TASK-057 (AC-2): the search adds the Pagefind component script, the one module script of the page, so the head holds the docs script and that one.
      assert.equal($('head script').length, 2, `${address}: the head holds two script elements`);
      assert.equal($('script').length, 2, `${address}: the page holds two script elements`);
      assert.equal($('head > script[type="module"][src="/pagefind/pagefind-component-ui.js"]').length, 1, `${address}: the second is the pagefind component script`);
      const tag = $('head > script[src="/assets/docs.js"]');
      assert.equal(tag.length, 1, `${address}: it is docs.js, in the head`);
      for (const attribute of ['async', 'defer', 'type', 'nomodule', 'integrity', 'crossorigin']) assert.equal(tag.attr(attribute), undefined, `${address}: no ${attribute} attribute`);
      assert.equal(tag.text(), '', `${address}: no inline body`);
      assert.equal($('body script').length, 0, `${address}: no script in the body`);
      assert.ok(!$.html().includes('controls.js'), `${address}: no reference to controls.js`);
      assert.equal($('[style]').length + $('style').length, 0, `${address}: no inline style`);
    }
  });
});
