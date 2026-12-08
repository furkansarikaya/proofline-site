// Browser checks of the docs layout (TASK-053, GH-44, AC-1, AC-2, AC-5, AC-10, AC-17 to AC-20): run only by `npm run test:browser`, never by `node --test` discovery (ADR 0009).
// The `before` hook builds the fixture site of tests/fixtures/docs/archive.json (the synced pages and the endpoints, the real stylesheets and docs.js) into a folder of its
// own and serves it; Chromium of the Playwright library measures the pages. No sleep: every value is read from layout, computed styles and key presses.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startServer } from '../../scripts/serve-dist.mjs';
import { ENV_KEYS } from '../../src/lib/indexing.ts';
import { blobId, buildLock, listing, serializeLock, treeText } from '../../scripts/lib/lock.mjs';
import { makeTempDir, removeTempDirs, sweepStale } from '../temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const archive = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'docs', 'archive.json'), 'utf8'));
// A few pages of the archive are short, and the meta description of a page is derived from its text (ADR 0014: 120 to 160 characters, a page with too little text fails the build), so each page
// gets one more paragraph here, before the lock is built; the Turkish guides get a Turkish one after their blob ids are filled in.
const PAD = { en: 'This fixture page has one more paragraph, so that the description of the page can be derived from whole sentences of its own text.', tr: 'Bu örnek sayfada bir paragraf daha var; sayfanın açıklaması kendi cümlelerinden çıkarılabilsin diye eklendi ve yeterince uzundur.' };
const PAGE_FILE = /^(docs\/.*|skills\/[^/]+\/SKILL)\.md$/;
const padded = (files) => Object.fromEntries(Object.entries(files).map(([path, text]) => [path, PAGE_FILE.test(path) ? `${text.trimEnd()}\n\n${PAD.en}\n` : text]));
const padTr = (text) => `${text.trimEnd()}\n\n${PAD.tr}\n`;
sweepStale();

const HEIGHT = 900;
const WORKFLOW = '/docs/concepts/workflow/';
const DAILY_EN = '/docs/guides/daily-use/';
const DAILY_TR = '/tr/docs/guides/gunluk-kullanim/';

let site;
let browser;
let buildStatus = -1;
let buildOutput = '';

const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** Builds the fixture site into a folder of its own: the source, the scripts and the public files of the repository, the fixture archive as pin, lock and cache. */
function buildFixture() {
  const dir = makeTempDir('proofline-site-docs-layout-');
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
  buildOutput = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  buildStatus = run.status;
  if (run.status === 0) {
    // The docs pages load the search bundle (TASK-057), so the fixture site gets it the way `npm run build` makes it: Pagefind over the built folder.
    const search = spawnSync(join(root, 'node_modules', '.bin', 'pagefind'), ['--site', out, '--quiet'], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    buildOutput += `${search.stdout ?? ''}${search.stderr ?? ''}`;
    buildStatus = search.status;
  }
  return out;
}

before(async () => {
  const out = buildFixture();
  if (buildStatus === 0) site = await startServer({ root: out });
  browser = await chromium.launch();
}, { timeout: 400000 });

after(async () => {
  try {
    await browser?.close();
    await site?.close();
  } finally {
    removeTempDirs();
  }
});

/** What every docs page of the fixture holds: the header with its search place, the tree, the outline, the two menu buttons, the text with a code block and an anchor. */
const NEED = ['header [data-search-slot]', 'nav#tree', 'nav#toc', 'main', '#mbar button[data-menu="tree"]', '#mbar button[data-menu="toc"]', 'main pre', 'main a.h-a', '.pagefoot'];

/** Opens a page of the built fixture site in a fresh context, runs `fn(page)` and always closes the context. */
async function withPage({ path = WORKFLOW, width = 1440, scheme = 'light', js = true, need = NEED }, fn) {
  assert.equal(buildStatus, 0, `the fixture build exits 0: ${buildOutput.slice(-500)}`);
  const context = await browser.newContext({ viewport: { width, height: HEIGHT }, colorScheme: scheme, reducedMotion: 'reduce', javaScriptEnabled: js });
  try {
    const page = await context.newPage();
    await page.goto(`${site.url}${path}`);
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    // The elements a test measures must exist: a page without them fails here as a missing element, not as a script error in the measurement.
    const missing = await page.evaluate((selectors) => selectors.filter((s) => document.querySelector(s) === null), need);
    assert.deepEqual(missing, [], `${path} at ${width}: the page holds the elements to measure`);
    return await fn(page);
  } finally {
    await context.close();
  }
}

/** The page's own helpers, written as a string so a page function can use them: a box in page coordinates and a token resolved to the colour the browser computes. */
const HELPERS = `
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left + scrollX, right: r.right + scrollX, top: r.top + scrollY, bottom: r.bottom + scrollY, width: r.width, height: r.height }; };
  const token = (name, property = 'color') => { const p = document.createElement('span'); p.style[property] = 'var(' + name + ')'; document.body.append(p); const c = getComputedStyle(p)[property]; p.remove(); return c; };
`;
const inPage = (body) => `(() => { ${HELPERS} ${body} })()`;

describe('docs layout in Chromium', { timeout: 300000 }, () => {
  it('docs layout: three columns at 1440 px', async () => {
    const css = readFileSync(join(root, 'src', 'styles', 'docs.css'), 'utf8');
    assert.doesNotMatch(css, /75ch|33em/, 'docs.css holds no 75ch and no 33em literal');
    assert.match(css, /var\(--measure\)/, 'the text column reads var(--measure)');
    const m = await withPage({}, (page) => page.evaluate(inPage(`
      const q = (s) => document.querySelector(s);
      const cs = (el) => getComputedStyle(el);
      return {
        header: box(q('header')), tree: box(q('nav#tree')), main: box(q('main')), toc: box(q('nav#toc')), shell: box(q('main').parentElement),
        treeStyle: { position: cs(q('nav#tree')).position, top: cs(q('nav#tree')).top, overflowY: cs(q('nav#tree')).overflowY, borderRight: cs(q('nav#tree')).borderRightWidth + ' ' + cs(q('nav#tree')).borderRightStyle + ' ' + cs(q('nav#tree')).borderRightColor },
        tocStyle: { position: cs(q('nav#toc')).position, top: cs(q('nav#toc')).top, overflowY: cs(q('nav#toc')).overflowY },
        fontSize: parseFloat(cs(q('main')).fontSize), rule: token('--rule'), columnGap: cs(q('main').parentElement).columnGap,
        measure: cs(q('main')).maxWidth, order: ['nav#tree', 'nav#toc', 'main'].map((s) => box(q(s)).left),
      };`)));
    assert.ok(m.header.bottom <= Math.min(m.tree.top, m.main.top, m.toc.top) + 1, `the header sits above the three columns (${m.header.bottom} then ${m.tree.top})`);
    assert.ok(m.tree.left < m.main.left && m.main.left < m.toc.left, 'from the left: the tree, the text column, the outline');
    assert.equal(Math.round(m.tree.width), 256, 'the tree is 256 px wide');
    assert.equal(Math.round(m.toc.width), 216, 'the outline is 216 px wide');
    assert.equal(m.fontSize, 17, 'the text column has a font size of 17 px');
    assert.ok(Math.abs(m.main.width - 561) <= 1, `the text column is 33em, 561 px at 17 px (${m.main.width})`);
    assert.equal(m.columnGap, '48px', 'the column gap is 48 px');
    assert.ok(Math.abs(m.main.left - m.tree.right - 48) <= 1 && Math.abs(m.toc.left - m.main.right - 48) <= 1, 'the boxes are 48 px apart');
    assert.ok(m.shell.width <= 1400, `the page is at most 1400 px wide (${m.shell.width})`);
    for (const [name, style] of [['tree', m.treeStyle], ['outline', m.tocStyle]]) {
      assert.equal(style.position, 'sticky', `the ${name} is sticky`);
      assert.equal(style.top, '0px', `the ${name} sticks at the top`);
      assert.match(style.overflowY, /^(auto|scroll)$/, `the ${name} scrolls by itself`);
    }
    assert.equal(m.treeStyle.borderRight, `1px solid ${m.rule}`, 'a 1 px line in the rule colour closes the tree on the right');
  });

  it('docs layout: two columns at 1000 px and one at 390 px', async () => {
    const mid = await withPage({ width: 1000 }, (page) => page.evaluate(inPage(`
      const q = (s) => document.querySelector(s);
      const shown = (el) => el !== null && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden';
      const dock = q('button[data-menu="tree"]'); const outline = q('button[data-menu="toc"]');
      return {
        tree: box(q('nav#tree')), main: box(q('main')), gap: getComputedStyle(q('main').parentElement).columnGap, treeLine: getComputedStyle(q('nav#tree')).borderRightWidth,
        tocShown: shown(q('nav#toc')), dockShown: shown(dock), outlineShown: shown(outline), outlineExpanded: outline && outline.getAttribute('aria-expanded'), scroll: document.documentElement.scrollWidth,
        treeShown: shown(q('nav#tree')),
      };`)));
    assert.equal(Math.round(mid.tree.width), 240, '1000: the tree is 240 px wide');
    assert.ok(Math.abs(mid.main.left - mid.tree.right - 36) <= 1 && mid.gap === '36px', `1000: the column gap is 36 px (${mid.gap})`);
    assert.ok(mid.treeShown && !mid.dockShown, '1000: the tree is open and the Docs button is not shown');
    assert.ok(mid.outlineShown && mid.outlineExpanded === 'false' && !mid.tocShown, '1000: the outline is a closed panel behind the On this page button');
    assert.equal(mid.treeLine, '1px', '1000: the tree has its right line');
    assert.ok(mid.scroll <= 1000);

    const narrow = await withPage({ width: 390 }, (page) => page.evaluate(inPage(`
      const q = (s) => document.querySelector(s);
      const shown = (el) => el !== null && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden';
      const buttons = [...document.querySelectorAll('#mbar button[data-menu]')];
      const tree = q('nav#tree'); const toc = q('nav#toc');
      tree.classList.add('open'); toc.classList.add('open');
      return {
        scroll: document.documentElement.scrollWidth, buttons: buttons.map((b) => ({ text: b.textContent.trim(), expanded: b.getAttribute('aria-expanded'), shown: shown(b), controls: b.getAttribute('aria-controls') })),
        treeHeight: box(tree).height, tocHeight: box(toc).height, vh: innerHeight, treeLine: getComputedStyle(tree).borderRightWidth, columns: [box(tree).left, box(q('main')).left, box(toc).left],
      };`)));
    assert.ok(narrow.scroll <= 390, `390: no sideways scroll (${narrow.scroll})`);
    assert.deepEqual(narrow.buttons.map((b) => [b.text, b.expanded, b.shown]), [['Docs', 'false', true], ['On this page', 'false', true]], '390: both buttons are shown and closed');
    assert.deepEqual(narrow.buttons.map((b) => b.controls), ['tree', 'toc'], '390: each button names its panel');
    assert.ok(narrow.treeHeight <= HEIGHT * 0.7 + 1 && narrow.tocHeight <= HEIGHT * 0.7 + 1, `390: the open panels are at most 70vh (${narrow.treeHeight}, ${narrow.tocHeight})`);
    assert.equal(narrow.treeLine, '0px', '390: no line right of the tree');
    assert.ok(new Set(narrow.columns).size <= 1, `390: one column (${narrow.columns})`);
    // the edge of the line: 819 without it, 820 with it
    for (const [width, line] of [[819, '0px'], [820, '1px']]) {
      assert.equal(await withPage({ width }, (page) => page.evaluate(() => getComputedStyle(document.querySelector('nav#tree')).borderRightWidth)), line, `${width}: the line of the tree`);
    }
  });

  it('docs layout: the top group lists the two later pages, as plain text while they are not built', async () => {
    const m = await withPage({}, (page) => page.evaluate(inPage(`
      const rows = [...document.querySelectorAll('nav#tree .tree-top li')];
      return { rows: rows.map((li) => ({ text: li.textContent.trim(), links: li.querySelectorAll('a').length, tabindex: li.querySelector('.off') && li.querySelector('.off').getAttribute('tabindex') })) };`)));
    assert.deepEqual(m.rows.map((r) => r.text), ['Docs home', ['Ski', 'll catalogue'].join('')], 'both entries are listed, in the order of the design');
    assert.ok(m.rows.every((r) => r.links === 1 || (r.links === 0 && r.tabindex === null)), 'an entry is one link, or plain text that takes no focus');
  });

  it('docs layout: the current link is marked', async () => {
    const m = await withPage({}, (page) => page.evaluate(inPage(`
      const links = [...document.querySelectorAll('nav#tree a')];
      const current = links.filter((a) => a.getAttribute('aria-current') === 'page');
      const mark = (a) => { const s = getComputedStyle(a); return { weight: s.fontWeight, bg: s.backgroundColor, bar: s.borderLeftWidth + ' ' + s.borderLeftStyle + ' ' + s.borderLeftColor }; };
      return { count: current.length, href: current[0] && current[0].getAttribute('href'), mark: current[0] && mark(current[0]), other: mark(links.find((a) => a !== current[0])), accent: token('--accent'), surface: token('--surface', 'backgroundColor'), total: links.length };`)));
    assert.equal(m.count, 1, 'exactly one tree link is the current page');
    assert.equal(m.href, WORKFLOW);
    assert.equal(m.mark.weight, '500', 'the weight is 500');
    assert.equal(m.mark.bg, m.surface, 'the ground is --surface');
    assert.equal(m.mark.bar, `2px solid ${m.accent}`, 'a 2 px bar in --accent on the left edge');
    assert.equal(m.other.weight, '400', 'another link keeps weight 400');
    assert.notEqual(m.other.bg, m.surface, 'and no --surface ground');
    assert.ok(!m.other.bar.endsWith(m.accent), 'and no accent bar');
  });

  it('docs layout: the search trigger sits in the header focus order', async () => {
    for (const [path, lang] of [[WORKFLOW, 'en'], [DAILY_TR, 'tr']]) {
      const m = await withPage({ path }, async (page) => {
        const slot = await page.evaluate(inPage(`
          const slots = [...document.querySelectorAll('[data-search-slot]')];
          const header = document.querySelector('header');
          const order = [...header.querySelectorAll('nav, [data-search-slot], #b-gh')].map((el) => el.tagName === 'NAV' ? 'nav' : el.id || 'slot');
          const trigger = slots[0].querySelector('#b-search');
          return { count: slots.length, inHeader: slots.every((s) => header.contains(s)), trigger: trigger !== null && trigger.tagName === 'BUTTON' && trigger.getAttribute('aria-keyshortcuts') === '/ Control+K Meta+K', order,
            searchButtons: document.querySelectorAll('header #b-search').length, tag: slots[0].tagName };`));
        const stops = [];
        for (let i = 0; i < 40; i += 1) {
          await page.keyboard.press('Tab');
          const here = await page.evaluate(() => { const a = document.activeElement; return { id: a.id, tag: a.tagName, header: !!a.closest('header'), slot: !!a.closest('[data-search-slot]'), cls: a.className }; });
          if (!here.header && stops.length > 0 && stops.at(-1).header) break;
          stops.push(here);
        }
        return { slot, stops };
      });
      assert.equal(m.slot.count, 1, `${lang}: one search place`);
      assert.ok(m.slot.inHeader && m.slot.trigger, `${lang}: in the header and holding the search button`);
      assert.deepEqual(m.slot.order, ['nav', 'slot', 'b-gh'], `${lang}: after the menu and before the GitHub link`);
      assert.equal(m.slot.searchButtons, 1, `${lang}: one search button`);
      assert.equal(m.stops.filter((s) => s.slot).length, 1, `${lang}: the place takes exactly one focus stop`);
      const header = m.stops.filter((s) => s.header);
      const at = header.findIndex((s) => s.id === 'b-search');
      assert.ok(at > 0 && header[at + 1].id === 'b-gh', `${lang}: the search button comes after the menu links and right before the GitHub link`);
      header.splice(at, 1);
      // The language link is printed only when its target is built: the Turkish guide has its English pair, the English workflow page of the fixture has no Turkish page.
      assert.deepEqual(header.map((s) => s.id).filter((id) => id !== ''), lang === 'tr' ? ['b-gh', 'b-lang', 'b-theme'] : ['b-gh', 'b-theme'], `${lang}: GitHub, language (when there is one), theme come last, after the menu links`);
      assert.ok(header[0].cls.includes('brand') || header[0].tag === 'A', `${lang}: the brand comes first`);
    }
  });

  it('docs layout: landmarks and names', async () => {
    for (const [path, lang, names] of [[WORKFLOW, 'en', ['Site', 'Documentation', 'On this page']], [DAILY_TR, 'tr', ['Site', 'Belgeler', 'Bu sayfada']]]) {
      const m = await withPage({ path }, (page) => page.evaluate(() => ({
        lang: document.documentElement.lang, header: document.querySelectorAll('header').length, main: document.querySelectorAll('main').length,
        navs: [...document.querySelectorAll('nav')].map((n) => n.getAttribute('aria-label')), h1: document.querySelectorAll('h1').length,
        skip: (() => { const a = document.querySelector('a'); return { text: a.textContent.trim(), target: a.getAttribute('href'), first: a === document.querySelector('body a, body button') }; })(),
        mainId: document.querySelector('main').id,
      })));
      assert.equal(m.lang, lang);
      assert.deepEqual([m.header, m.main, m.h1], [1, 1, 1], `${lang}: one header, one main, one H1`);
      assert.deepEqual(m.navs, names, `${lang}: three nav regions, each named`);
      assert.equal(m.skip.text, lang === 'en' ? 'Skip to the text' : 'Metne geç');
      assert.equal(m.skip.target, `#${m.mainId}`, `${lang}: the skip link leads to the main element`);
      assert.ok(m.skip.first, `${lang}: the skip link is the first link of the page`);
      // the first Tab press reaches the skip link
      const first = await withPage({ path }, async (page) => { await page.keyboard.press('Tab'); return page.evaluate(() => document.activeElement.textContent.trim()); });
      assert.equal(first, m.skip.text, `${lang}: the first focus is the skip link`);
    }
  });

  it('docs layout: document order with scripts disabled', async () => {
    for (const width of [1440, 390]) {
      for (const scheme of ['light', 'dark']) {
        const m = await withPage({ width, scheme, js: false }, async (page) => {
          const facts = await page.evaluate(inPage(`
            const q = (s) => document.querySelector(s);
            const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
            const shown = (el) => el !== null && el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
            const skip = q('a'); const parts = [skip, q('header'), q('nav#tree'), q('nav#toc'), q('main')];
            return {
              order: parts.every((p, i) => i === 0 || before(parts[i - 1], p)), visible: ['nav#tree', 'nav#toc', 'main'].map((s) => shown(q(s))),
              hidden: ['#mbar', '.copy', '#b-theme', '[data-search-slot]'].map((s) => [s, [...document.querySelectorAll(s)].some(shown)]),
              bg: getComputedStyle(document.body).backgroundColor, pre: [...document.querySelectorAll('main pre')].map((p) => [p.getAttribute('tabindex'), getComputedStyle(p).userSelect, p.scrollWidth > 0]),
              region: [...document.querySelectorAll('main [role="region"]')].map((r) => r.getAttribute('tabindex')), js: document.documentElement.classList.contains('js'),
            };`));
          await page.click('main h3 a.h-a >> nth=0', { force: true });
          return { ...facts, hash: await page.evaluate(() => location.hash) };
        });
        const label = `${width} ${scheme}`;
        assert.ok(m.order, `${label}: the order is skip link, header, tree, outline, text`);
        assert.deepEqual(m.visible, [true, true, true], `${label}: the tree, the outline and the text are shown`);
        for (const [selector, shown] of m.hidden) assert.equal(shown, false, `${label}: ${selector} is not shown without a script`);
        assert.equal(m.bg, scheme === 'dark' ? 'rgb(13, 15, 16)' : 'rgb(222, 218, 211)', `${label}: the system theme applies by the sheet`);
        assert.ok(m.pre.length > 0 && m.pre.every(([tab, select]) => tab === '0' && select !== 'none'), `${label}: the code stays focusable and selectable`);
        assert.ok(m.region.every((tab) => tab === '0'), `${label}: the table box is focusable`);
        assert.equal(m.js, false);
        assert.equal(m.hash, '#commands', `${label}: a heading anchor works`);
      }
    }
  });

  it('docs layout: reads and works with and without the script', async () => {
    for (const js of [false, true]) {
      for (const width of [1440, 390]) {
        const errors = [];
        const stops = await withPage({ width, js }, async (page) => {
          page.on('pageerror', (e) => errors.push(e.message));
          const seen = [];
          for (let i = 0; i < 90; i += 1) {
            await page.keyboard.press('Tab');
            const here = await page.evaluate(() => {
              const a = document.activeElement;
              if (a === document.body) return null;
              const where = a.closest('nav#tree') ? 'tree' : a.closest('nav#toc') ? 'toc' : a.closest('header') ? 'header' : a.closest('#mbar') ? 'mbar' : a.closest('.pagefoot') ? 'foot' : a.closest('main') ? 'main' : 'other';
              return { where, tag: a.tagName, role: a.getAttribute('role'), cls: a.className, name: a.getAttribute('aria-label') || a.textContent.trim().slice(0, 30) };
            });
            if (here !== null) seen.push(here);
          }
          return seen;
        });
        const label = `js ${js} ${width}`;
        const where = stops.map((s) => s.where);
        assert.equal(where[0], 'other', `${label}: the skip link first`);
        assert.ok(where.includes('header') && where.includes('main') && where.includes('foot'), `${label}: the keyboard reaches the header, the text and the foot`);
        assert.ok(stops.some((s) => s.tag === 'PRE'), `${label}: a code block takes focus`);
        assert.ok(stops.some((s) => s.role === 'region'), `${label}: the table box takes focus`);
        assert.ok(stops.some((s) => s.cls === 'h-a'), `${label}: a heading anchor takes focus`);
        // a closed panel is out of the focus order: with the script the tree is a panel below 820px and the outline one below 1180px; without it both are always open
        if (!js || width >= 820) assert.ok(where.includes('tree'), `${label}: tree links take focus`);
        if (!js || width >= 1180) assert.ok(where.includes('toc'), `${label}: outline links take focus`);
        if (js && width < 820) assert.ok(where.includes('mbar'), `${label}: the menu buttons take focus`);
        if (!js) assert.ok(!where.includes('mbar') && !stops.some((s) => s.tag === 'BUTTON' && s.cls.includes('copy')), `${label}: no button without a script`);
        assert.deepEqual(errors, [], `${label}: no page error`);
      }
    }
  });

  it('search slot reserves at least 44 by 44 from 820px and is absent below', async () => {
    // TASK-057 (AC-3, S1 and S2): from 820 px the header slot holds the one trigger in a box of at least 44 by 44 between the menu and the tools; below 820 px the slot is not shown and the
    // trigger at the end of the button row is the one search control; neighbours do not move once the page is first drawn. Geometry only, light and dark.
    for (const scheme of ['light', 'dark']) {
      for (const [width, wide] of [[1280, true], [1180, true], [1179, true], [1099, true], [1000, true], [900, true], [899, true], [821, true], [820, true], [819, false], [375, false]]) {
        const m = await withPage({ width, scheme, need: [...NEED, '#b-search', '#mbar button[commandfor="search"]'] }, async (page) => {
          const first = await page.evaluate(inPage(`
            const q = (s) => document.querySelector(s);
            const shown = (el) => el !== null && el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
            const tools = q('header .tools');
            const state = () => ({
              slot: box(q('[data-search-slot]')), trigger: box(q('#b-search')), compact: box(q('#mbar button[commandfor="search"]')), nav: box(q('header nav')), tools: box(tools), brand: box(q('header .brand')),
            });
            return {
              state: state(), slotShown: shown(q('[data-search-slot]')), triggerShown: shown(q('#b-search')), compactShown: shown(q('#mbar button[commandfor="search"]')), ids: document.querySelectorAll('#b-search').length,
              exposed: [...document.querySelectorAll('button[commandfor="search"]')].filter((b) => shown(b)).length, overflow: document.documentElement.scrollWidth,
            };`));
          await page.evaluate(() => document.fonts.ready);
          const later = await page.evaluate(inPage(`
            const q = (s) => document.querySelector(s);
            return { slot: box(q('[data-search-slot]')), nav: box(q('header nav')), tools: box(q('header .tools')), brand: box(q('header .brand')) };`));
          return { first, later };
        });
        const label = `${scheme} ${width}`;
        assert.equal(m.first.ids, 1, `${label}: one element with the id b-search`);
        assert.equal(m.first.exposed, 1, `${label}: exactly one search control is shown`);
        assert.ok(m.first.overflow <= width, `${label}: no sideways scroll (${m.first.overflow})`);
        if (wide) {
          const { slot, trigger, nav, tools, brand } = m.first.state;
          assert.ok(m.first.slotShown && m.first.triggerShown && !m.first.compactShown, `${label}: the header trigger is shown, the compact one is not`);
          assert.ok(slot.width >= 44 && slot.height >= 44, `${label}: the slot box is at least 44 by 44 (${slot.width} by ${slot.height})`);
          assert.ok(trigger.width >= 44 && trigger.height >= 44, `${label}: the trigger is at least 44 by 44 (${trigger.width} by ${trigger.height})`);
          // From 1180 px the header is one row (brand, menu, slot, tools); from 820 to 1179 px the docs header keeps the two rows of the phone layout of the site header (GH-62: with the web font loaded
          // the Turkish menu does not fit one row beside the trigger below 1180 px), the menu on the second row, and the slot sits between the brand and the tools.
          const oneRow = width >= 1180;
          assert.ok((oneRow ? nav.right : brand.right) <= slot.left + 1 && slot.right <= tools.left + 1, `${label}: the slot sits before the tools and after the ${oneRow ? 'menu' : 'brand'}`);
          assert.equal(nav.top >= slot.bottom - 1, !oneRow, `${label}: the menu is on a second row below the slot exactly when the header has two rows (${nav.top} ${slot.bottom})`);
        } else {
          const { compact } = m.first.state;
          assert.ok(!m.first.slotShown && !m.first.triggerShown && m.first.compactShown, `${label}: the slot is not shown, the compact trigger is`);
          assert.equal(m.first.state.slot.width * m.first.state.slot.height, 0, `${label}: the slot takes no room`);
          assert.ok(compact.width >= 44 && compact.height >= 44, `${label}: the compact trigger is at least 44 by 44 (${compact.width} by ${compact.height})`);
        }
        for (const name of ['slot', 'nav', 'tools', 'brand']) assert.deepEqual(m.later[name], m.first.state[name], `${label}: the ${name} box does not move after the fonts are ready`);
      }
    }
  });

  it('each docs menu link is one line from 900 to 1099 px in both languages', async () => {
    // GH-62 AC-4: the docs header keeps two rows below 1180 px, so every link of the menu is as high at 900, 1000 and 1099 px as the same link at 1280 px, with the web font loaded (withPage waits
    // for document.fonts.ready; the pages need only the menu, the trigger and the slot, the short English page has no outline or code block), no sideways scroll and a search slot of at least 44 by 44.
    for (const [path, lang] of [[DAILY_EN, 'en'], [DAILY_TR, 'tr']]) {
      const measure = (width) => withPage({ path, width, need: ['header nav a', '#b-search', 'header [data-search-slot]'] }, (page) => page.evaluate(inPage(`
        const slot = box(document.querySelector('[data-search-slot]'));
        return { links: [...document.querySelectorAll('header nav a')].map((a) => [a.textContent.trim(), box(a).height]), slot: [slot.width, slot.height], over: document.documentElement.scrollWidth - document.documentElement.clientWidth };`)));
      const base = await measure(1280);
      assert.ok(base.links.length >= 4, `${lang}: the menu has its links (${base.links.length})`);
      for (const width of [900, 1000, 1099]) {
        const m = await measure(width);
        assert.deepEqual(m.links, base.links, `${lang} ${width}: every menu link box is as high as at 1280 px (one line)`);
        assert.equal(m.over, 0, `${lang} ${width}: no horizontal overflow`);
        assert.ok(m.slot[0] >= 44 && m.slot[1] >= 44, `${lang} ${width}: the slot is at least 44 by 44 (${m.slot})`);
      }
    }
  });

  it('docs layout: no motion with reduced motion asked', async () => {
    const m = await withPage({}, (page) => page.evaluate(() => {
      const all = [...document.querySelectorAll('body *')];
      return {
        scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
        moving: all.filter((el) => { const s = getComputedStyle(el); return s.transitionDuration.split(',').some((d) => parseFloat(d) !== 0) || s.animationName !== 'none'; }).length,
        count: all.length,
      };
    }));
    assert.equal(m.scrollBehavior, 'auto', 'scroll-behavior computes to auto');
    assert.equal(m.moving, 0, `no element of ${m.count} has a transition or an animation`);
  });

  it('docs layout: a page with no heading has no outline and no overflow', async () => {
    const need = ['header [data-search-slot]', 'nav#tree', 'main', '#mbar button[data-menu="tree"]', '.pagefoot'];
    for (const width of [1440, 1000, 390]) {
      const m = await withPage({ path: '/docs/limits/', width, need }, (page) => page.evaluate(() => ({
        outline: document.querySelectorAll('nav#toc, button[data-menu="toc"]').length, navs: document.querySelectorAll('nav').length, h1: document.querySelectorAll('h1').length,
        scroll: document.documentElement.scrollWidth, buttons: [...document.querySelectorAll('#mbar button[data-menu]')].map((b) => b.textContent.trim()),
      })));
      assert.equal(m.outline, 0, `${width}: no outline and no button for it`);
      assert.equal(m.navs, 2, `${width}: two nav regions on a page with no outline (the site menu and the tree)`);
      assert.equal(m.h1, 1);
      assert.ok(m.scroll <= width, `${width}: no sideways scroll (${m.scroll})`);
      assert.deepEqual(m.buttons, ['Docs'], `${width}: the button row holds the Docs button only`);
    }
  });

  it('docs layout: focus rings and target sizes', async () => {
    const m = await withPage({ width: 390 }, async (page) => {
      await page.keyboard.press('Tab');
      const targets = {
        'skip link': 'a:first-of-type', 'tree link': 'nav#tree a', 'outline link': 'nav#toc a', 'Docs button': 'button[data-menu="tree"]', 'foot link': '.pagefoot a',
        'code block': 'main pre', 'table box': 'main [role="region"]', 'heading anchor': 'main a.h-a',
      };
      const out = {};
      for (const [name, selector] of Object.entries(targets)) {
        out[name] = await page.evaluate(inPage(`
          const el = document.querySelector(${JSON.stringify(selector)});
          if (el === null) return null;
          const hidden = el.closest('nav#tree, nav#toc');
          if (hidden) hidden.classList.add('open');
          el.focus();
          const s = getComputedStyle(el);
          return { style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset, color: s.outlineColor, accent: token('--accent'), focused: document.activeElement === el };`));
      }
      const sizes = await page.evaluate(() => {
        const height = (s) => [...document.querySelectorAll(s)].map((el) => Math.round(el.getBoundingClientRect().height));
        document.querySelectorAll('nav#tree, nav#toc').forEach((n) => n.classList.add('open'));
        return { buttons: height('#mbar button[data-menu]'), search: height('#mbar button[commandfor="search"]'), foot: height('.pagefoot .srcline a'), tree: height('nav#tree li a'), toc: height('nav#toc li a') };
      });
      return { out, sizes };
    });
    for (const [name, ring] of Object.entries(m.out)) {
      assert.ok(ring !== null, `${name}: the element exists`);
      assert.ok(ring.focused, `${name}: it takes focus`);
      assert.deepEqual([ring.style, ring.width, ring.offset, ring.color], ['solid', '2px', '3px', ring.accent], `${name}: a 2 px accent ring with a 3 px offset`);
    }
    assert.ok(m.sizes.buttons.length === 2 && m.sizes.buttons.every((h) => h >= 44), `the menu buttons are at least 44 px high (${m.sizes.buttons})`);
    assert.ok(m.sizes.search.length === 1 && m.sizes.search.every((h) => h >= 44), `the compact search trigger is at least 44 px high (${m.sizes.search})`);
    assert.ok(m.sizes.foot.length === 2 && m.sizes.foot.every((h) => h >= 44), `the two foot links are at least 44 px high (${m.sizes.foot})`);
    assert.ok(m.sizes.tree.length > 0 && m.sizes.tree.every((h) => h >= 32), `the tree rows are at least 32 px high (${m.sizes.tree})`);
    assert.ok(m.sizes.toc.length > 0 && m.sizes.toc.every((h) => h >= 32), `the outline rows are at least 32 px high (${m.sizes.toc})`);
  });
});

