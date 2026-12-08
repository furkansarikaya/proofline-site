// Browser checks of the content components of the docs surface (TASK-053, GH-44, AC-12 to AC-15): run only by `npm run test:browser`, never by `node --test` discovery
// (ADR 0009). The `before` hook builds the fixture site of tests/fixtures/docs/archive.json into a folder of its own and serves it; Chromium of the Playwright library
// measures the code boxes, the table box, the heading anchors and the inline code. No sleep: every value is read from layout and computed styles.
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
  const dir = makeTempDir('proofline-site-docs-components-');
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

/** What the workflow page of the fixture holds: a box with its copy button, a table box, an anchor, inline code. */
const NEED = ['main div.code button.copy', 'main div.code pre code', 'main a.h-a', 'main [role="region"] table', 'main p code'];

/** Opens a page of the built fixture site in a fresh context, runs `fn(page)` and always closes the context. */
async function withPage({ path = WORKFLOW, width = 1440, scheme = 'light' }, fn) {
  assert.equal(buildStatus, 0, `the fixture build exits 0: ${buildOutput.slice(-500)}`);
  const context = await browser.newContext({ viewport: { width, height: HEIGHT }, colorScheme: scheme, reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    await page.goto(`${site.url}${path}`);
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    // The elements a test measures must exist: a page without them fails here as a missing element, not as a script error in the measurement.
    const missing = await page.evaluate((selectors) => selectors.filter((s) => document.querySelector(s) === null), path === WORKFLOW ? NEED : NEED.slice(0, 3));
    assert.deepEqual(missing, [], `${path} at ${width}: the page holds the elements to measure`);
    return await fn(page);
  } finally {
    await context.close();
  }
}

/** The page's own helpers as a string, so a page function can use them: a token resolved to the value the browser computes for a property. */
const HELPERS = `
  const token = (name, property = 'color') => { const p = document.createElement('span'); p.style[property] = 'var(' + name + ')'; document.body.append(p); const c = getComputedStyle(p)[property]; p.remove(); return c; };
`;
const inPage = (body) => `(() => { ${HELPERS} ${body} })()`;

const SOURCE = archive.files['docs/concepts/workflow.md'];
const BASH_SOURCE = `${SOURCE.split('```bash\n')[1].split('\n```')[0]}\n`;

describe('docs components in Chromium', { timeout: 300000 }, () => {
  it('docs components: inline code ground, face and size', async () => {
    const m = await withPage({}, (page) => page.evaluate(inPage(`
      const inline = document.querySelector('main p code');
      const block = document.querySelector('main div.code pre code');
      const s = getComputedStyle(inline); const b = getComputedStyle(block);
      return {
        inline: { bg: s.backgroundColor, family: s.fontFamily, size: parseFloat(s.fontSize), parent: parseFloat(getComputedStyle(inline.parentElement).fontSize), color: s.color },
        block: { bg: b.backgroundColor, size: parseFloat(b.fontSize), parent: parseFloat(getComputedStyle(block.parentElement).fontSize), color: b.color },
        tokens: { code: token('--code-bg', 'backgroundColor'), ink: token('--ink'), page: token('--bg', 'backgroundColor') }, body: getComputedStyle(document.body).backgroundColor,
      };`)));
    assert.equal(m.inline.bg, m.tokens.code, 'inline code has the --code-bg ground');
    assert.equal(m.body, m.tokens.page, 'over the --bg ground of the page');
    assert.ok(m.inline.family.startsWith('"JetBrains Mono"'), `inline code is set in JetBrains Mono (${m.inline.family})`);
    assert.ok(Math.abs(m.inline.size - m.inline.parent * 0.88) < 0.05, `inline code is 0.88em (${m.inline.size} of ${m.inline.parent})`);
    assert.equal(m.inline.color, m.tokens.ink, 'inline code has the --ink text colour');
    assert.equal(m.block.bg, 'rgba(0, 0, 0, 0)', 'code inside a block has no ground of its own');
    assert.ok(Math.abs(m.block.size - m.block.parent * 0.88) > 0.05 || m.block.size === m.block.parent, 'and is not 0.88em of its block');
    assert.equal(m.block.color, m.tokens.ink);
  });

  it('docs components: a code block is a box with a copy button in its corner', async () => {
    for (const lang of ['en', 'tr']) {
      const path = lang === 'en' ? WORKFLOW : DAILY_TR;
      const m = await withPage({ path }, (page) => page.evaluate(inPage(`
        const box = document.querySelector('main div.code');
        const pre = box.querySelector('pre'); const button = box.querySelector('button.copy');
        const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
        const s = getComputedStyle(box); const p = getComputedStyle(pre); const c = getComputedStyle(button);
        return {
          box: rect(box), button: rect(button), name: button.getAttribute('aria-label'), text: button.textContent, inCode: pre.querySelector('code').textContent.includes(button.textContent),
          ground: s.backgroundColor, install: token('--install-bg', 'backgroundColor'), border: s.borderTopWidth + ' ' + s.borderTopStyle + ' ' + s.borderTopColor, rule: token('--rule'),
          tab: pre.getAttribute('tabindex'), overflowX: p.overflowX, paddingRight: parseFloat(p.paddingRight), radius: s.borderTopLeftRadius, shadow: s.boxShadow,
          buttonBorder: [c.borderLeftWidth, c.borderLeftColor, c.borderBottomWidth, c.borderBottomColor, c.borderTopWidth, c.borderRightWidth], position: c.position,
        };`)));
      assert.equal(m.ground, m.install, `${lang}: the --install-bg ground`);
      assert.equal(m.border, `1px solid ${m.rule}`, `${lang}: a 1 px --rule border`);
      assert.equal(m.tab, '0', `${lang}: the pre is focusable`);
      assert.match(m.overflowX, /^(auto|scroll)$/, `${lang}: the pre scrolls sideways`);
      assert.equal(m.name, lang === 'en' ? 'Copy this code' : 'Bu kodu kopyala');
      assert.equal(m.text, lang === 'en' ? 'Copy' : 'Kopyala');
      assert.ok(!m.inCode, `${lang}: the button text is not in the code`);
      assert.ok(Math.round(m.button.width) >= 44 && Math.round(m.button.height) === 44, `${lang}: the button is at least 44 wide and 44 high`);
      assert.ok(Math.abs(m.button.right - (m.box.right - 1)) <= 1 && Math.abs(m.button.top - (m.box.top + 1)) <= 1, `${lang}: the button sits in the top right corner`);
      assert.deepEqual([m.buttonBorder[0], m.buttonBorder[1], m.buttonBorder[2], m.buttonBorder[3]], ['1px', m.rule, '1px', m.rule], `${lang}: a --rule border on its left and bottom edges`);
      assert.deepEqual([m.buttonBorder[4], m.buttonBorder[5]], ['0px', '0px'], `${lang}: and none on the other two`);
      assert.ok(m.paddingRight >= m.button.width, `${lang}: the right padding keeps the first line clear of the button (${m.paddingRight})`);
      assert.equal(m.radius, '0px', `${lang}: square`);
      assert.equal(m.shadow, 'none', `${lang}: no shadow`);
    }
    const text = await withPage({}, (page) => page.evaluate(() => [...document.querySelectorAll('main div.code code')].map((c) => c.textContent)));
    assert.equal(text[1], BASH_SOURCE, 'the code text equals the fixture source');
  });

  it('docs components: the copy button holds its visible text in both languages and stays inside the box', async () => {
    for (const lang of ['en', 'tr']) {
      const path = lang === 'en' ? WORKFLOW : DAILY_TR;
      for (const text of lang === 'en' ? ['Copy', 'Kopyala'] : ['Kopyala']) {
        const m = await withPage({ path }, (page) => page.evaluate(inPage(`
          const box = document.querySelector('main div.code'); const pre = box.querySelector('pre'); const button = box.querySelector('button.copy');
          button.textContent = ${JSON.stringify(text)};
          const b = button.getBoundingClientRect(); const x = box.getBoundingClientRect();
          return { scroll: button.scrollWidth, client: button.clientWidth, height: b.height, width: b.width, left: b.left, right: b.right, top: b.top, boxLeft: x.left, boxRight: x.right, boxTop: x.top, padding: parseFloat(getComputedStyle(pre).paddingRight) };`)));
        assert.ok(m.scroll <= m.client, `${lang} "${text}": the text fits the button (scrollWidth ${m.scroll}, clientWidth ${m.client})`);
        assert.ok(m.width >= 44 && Math.round(m.height) === 44, `${lang} "${text}": at least 44 wide and 44 high (${m.width} by ${m.height})`);
        assert.ok(m.left >= m.boxLeft && m.right <= m.boxRight + 0.5 && m.top >= m.boxTop, `${lang} "${text}": the button stays inside the code box`);
        assert.ok(Math.abs(m.right - (m.boxRight - 1)) <= 1 && Math.abs(m.top - (m.boxTop + 1)) <= 1, `${lang} "${text}": the button sits in the top right corner`);
        assert.ok(m.padding >= m.width, `${lang} "${text}": the right padding of the code (${m.padding}) is as wide as the button (${m.width})`);
      }
    }
  });

  it('docs components: command blocks wrap below 720 px and the others scroll', async () => {
    for (const [width, wraps] of [[390, true], [1440, false]]) {
      const m = await withPage({ width }, (page) => page.evaluate(() => [...document.querySelectorAll('main div.code')].map((box) => {
        const pre = box.querySelector('pre'); const s = getComputedStyle(pre);
        return { cls: box.className, white: s.whiteSpace, wrapped: pre.scrollWidth <= pre.clientWidth + 1, scrolls: pre.scrollWidth > pre.clientWidth + 1, text: pre.textContent.slice(0, 6) };
      })));
      assert.equal(m.length, 4);
      // the order of the fixture page: no word, bash, json, the tilde fence sh
      assert.deepEqual(m.map((b) => b.cls.includes('code-wrap')), [false, true, false, true], `${width}: the hook sits on bash and sh`);
      assert.equal(m[1].wrapped && m[3].wrapped, wraps, `${width}: bash and sh ${wraps ? 'wrap' : 'do not wrap'}`);
      assert.equal(m[1].white === 'pre-wrap' && m[3].white === 'pre-wrap', wraps, `${width}: the white space of the command blocks`);
      assert.ok(m[2].scrolls && m[2].white === 'pre', `${width}: json scrolls sideways`);
      assert.ok(m[0].scrolls && m[0].white === 'pre', `${width}: a block with no word scrolls sideways`);
      if (!wraps) assert.ok(m[1].scrolls && m[3].scrolls && m[1].white === 'pre', `${width}: nothing wraps on a wide screen`);
    }
  });

  it('docs components: a table is a bordered box that scrolls sideways', async () => {
    for (const [lang, path, name] of [['en', WORKFLOW, 'Table, scrolls sideways']]) {
      const m = await withPage({ path, width: 390 }, (page) => page.evaluate(inPage(`
        const region = document.querySelector('main [role="region"]'); const table = region.querySelector('table');
        const s = getComputedStyle(region);
        const probe = document.createElement('span'); probe.style.width = '1ch'; probe.style.display = 'inline-block';
        const widths = [...table.querySelectorAll('th, td')].map((c) => { c.append(probe); const ch = probe.getBoundingClientRect().width; probe.remove(); return c.getBoundingClientRect().width / ch; });
        const head = table.querySelector('th'); const hs = getComputedStyle(head);
        return {
          role: region.getAttribute('role'), tab: region.getAttribute('tabindex'), name: region.getAttribute('aria-label'), border: s.borderTopWidth + ' ' + s.borderTopStyle + ' ' + s.borderTopColor, rule: token('--rule'),
          scrolls: region.scrollWidth > region.clientWidth, page: document.documentElement.scrollWidth, rows: table.querySelectorAll('tbody tr').length, columns: table.querySelectorAll('thead th').length,
          min: Math.min(...widths), max: Math.max(...widths), headBg: hs.backgroundColor, surface: token('--surface', 'backgroundColor'), headWeight: hs.fontWeight, overflowX: s.overflowX,
        };`)));
      assert.deepEqual([m.role, m.tab, m.name], ['region', '0', name], `${lang}: a focusable region with its name`);
      assert.equal(m.border, `1px solid ${m.rule}`, `${lang}: a 1 px border`);
      assert.ok(m.rows >= 57 && m.columns > 6, `${lang}: the table has ${m.rows} rows and ${m.columns} columns`);
      assert.ok(m.scrolls && /^(auto|scroll)$/.test(m.overflowX), `${lang}: the box scrolls sideways`);
      assert.ok(m.page <= 390, `${lang}: the page does not (${m.page})`);
      assert.equal(m.headBg, m.surface, `${lang}: the header row is on --surface`);
      assert.equal(m.headWeight, '500', `${lang}: weight 500`);
      assert.ok(m.min >= 9 - 0.1 && m.max <= 14 + 0.1,`${lang}: each cell is 9 to 14ch wide (${m.min} to ${m.max})`);
    }
  });

  it('docs components: a heading anchor shows on hover and on focus', async () => {
    const m = await withPage({}, async (page) => {
      const anchor = page.locator('main h2 a.h-a').first();
      const state = () => anchor.evaluate((a) => getComputedStyle(a).opacity);
      const rest = await state();
      await page.locator('main h2').first().hover();
      const hover = await state();
      await page.mouse.move(0, 0);
      await page.keyboard.press('Tab');
      await anchor.focus();
      const focus = await state();
      const facts = await page.evaluate(() => {
        const heading = document.querySelector('main h2');
        const a = heading.querySelector('a.h-a');
        const plain = [...heading.childNodes].filter((n) => n !== a).map((n) => n.textContent).join('');
        return { href: a.getAttribute('href'), id: heading.id, name: a.getAttribute('aria-label'), plain, h1: document.querySelectorAll('h1 a.h-a').length, ids: [...document.querySelectorAll('main h2')].map((h) => h.id), found: ['real-output', 'real-output-1'].map((id) => document.getElementById(id) !== null) };
      });
      return { rest, hover, focus, facts };
    });
    assert.equal(m.rest, '0', 'the anchor is not shown at rest');
    assert.equal(m.hover, '1', 'it shows on hover');
    assert.equal(m.focus, '1', 'and on keyboard focus');
    assert.equal(m.facts.href, `#${m.facts.id}`);
    assert.equal(m.facts.name, 'Link to this section');
    assert.equal(m.facts.plain, 'Classes', 'the heading text without the link is the source text');
    assert.equal(m.facts.h1, 0, 'the H1 has no anchor');
    assert.deepEqual(m.facts.ids, ['classes', 'real-output', 'real-output-1'], 'two headings with one text have two ids');
    assert.deepEqual(m.facts.found, [true, true], 'and both targets exist');
  });
});
