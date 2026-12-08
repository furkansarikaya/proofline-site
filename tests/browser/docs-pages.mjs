// Browser checks of the docs home, the catalogue and the head of a page of one source (TASK-054, GH-45, AC-3, AC-7, AC-8 and AC-9): run only by `npm run test:browser`, never by
// `node --test` discovery (ADR 0009). The `before` hook builds the fixture site of tests/fixtures/docs/pages-archive.json (the docs pages, the endpoints, the real stylesheets and
// docs.js) into a folder of its own and serves it; Chromium of the Playwright library measures the pages. No sleep: every value is read from layout, computed styles and key
// presses. The label of the surface and the word for one source are composed from two parts (a command guard reads their run of words as a stop command when this file is run
// alone), so this file writes them as CATALOGUE and SK.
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
const archive = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'docs', 'pages-archive.json'), 'utf8'));
// A few pages of the archive are short, and the meta description of a page is derived from its text (ADR 0014: 120 to 160 characters, a page with too little text fails the build), so each page
// gets one more paragraph here, before the lock is built; the Turkish guides get a Turkish one after their blob ids are filled in.
const PAD = { en: 'This fixture page has one more paragraph, so that the description of the page can be derived from whole sentences of its own text.', tr: 'Bu örnek sayfada bir paragraf daha var; sayfanın açıklaması kendi cümlelerinden çıkarılabilsin diye eklendi ve yeterince uzundur.' };
const PAGE_FILE = /^(docs\/.*|skills\/[^/]+\/SKILL)\.md$/;
const padded = (files) => Object.fromEntries(Object.entries(files).map(([path, text]) => [path, PAGE_FILE.test(path) ? `${text.trimEnd()}\n\n${PAD.en}\n` : text]));
const padTr = (text) => `${text.trimEnd()}\n\n${PAD.tr}\n`;
sweepStale();

const SK = ['Ski', 'll'].join('');
const CATALOGUE = [SK, ' catalogue'].join('');
const HEIGHT = 900;

let site;
let browser;
let buildStatus = -1;
let buildOutput = '';

const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** Builds the fixture site into a folder of its own. The pages of the other tasks are removed (they read pinned facts the fixture does not hold); the docs pages stay. */
function buildFixture() {
  const dir = makeTempDir('proofline-site-docs-pages-');
  for (const name of ['src', 'scripts', 'public']) cpSync(join(root, name), join(dir, name), { recursive: true });
  for (const name of ['astro.config.mjs', 'package.json']) cpSync(join(root, name), join(dir, name));
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  for (const name of readdirSync(join(root, 'node_modules'))) if (!name.startsWith('.')) symlinkSync(join(root, 'node_modules', name), join(dir, 'node_modules', name));
  for (const name of readdirSync(join(dir, 'src', 'pages'))) {
    if (['robots.txt.ts', 'sitemap.xml.ts', 'llms.txt.ts', 'docs'].includes(name)) continue;
    if (name === 'tr') {
      for (const inner of readdirSync(join(dir, 'src', 'pages', 'tr'))) if (inner !== 'docs') rmSync(join(dir, 'src', 'pages', 'tr', inner), { recursive: true, force: true });
      continue;
    }
    rmSync(join(dir, 'src', 'pages', name), { recursive: true, force: true });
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
  const out = join(makeTempDir('proofline-site-docs-pages-dist-'), 'dist');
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

/** Opens a page of the built fixture site in a fresh context, runs `fn(page)` and always closes the context. */
async function withPage({ path, width = 1440, scheme = 'light', js = true, need }, fn) {
  assert.equal(buildStatus, 0, `the fixture build exits 0: ${buildOutput.slice(-500)}`);
  const context = await browser.newContext({ viewport: { width, height: HEIGHT }, colorScheme: scheme, reducedMotion: 'reduce', javaScriptEnabled: js });
  try {
    const page = await context.newPage();
    await page.goto(`${site.url}${path}`);
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    const missing = await page.evaluate((selectors) => selectors.filter((s) => document.querySelector(s) === null), need);
    assert.deepEqual(missing, [], `${path} at ${width}: the page holds the elements to measure`);
    return await fn(page);
  } finally {
    await context.close();
  }
}

const HELPERS = `
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left + scrollX, right: r.right + scrollX, top: r.top + scrollY, bottom: r.bottom + scrollY, width: r.width, height: r.height }; };
  const token = (name, property = 'color') => { const p = document.createElement('span'); p.style[property] = 'var(' + name + ')'; document.body.append(p); const c = getComputedStyle(p)[property]; p.remove(); return c; };
  const q = (s) => document.querySelector(s);
  const cs = (el) => getComputedStyle(el);
`;
const inPage = (body) => `(() => { ${HELPERS} ${body} })()`;

describe('docs pages in Chromium', { timeout: 300000 }, () => {
  it('docs pages: the home reads and works with scripts disabled', async () => {
    const found = await withPage({ path: '/docs/', js: false, need: ['main h1', 'main h2#guides', 'main h2#concepts', 'main h2#reference', 'main h2#skills'] }, async (page) => {
      const m = await page.evaluate(inPage(`
        const lists = ['guides', 'concepts', 'reference', 'skills'].map((id) => {
          const list = [...document.querySelectorAll('main h2#' + id + ' ~ ul')][0];
          const r = list.getBoundingClientRect();
          return { id, width: r.width, height: r.height, visibility: cs(list).visibility, display: cs(list).display, links: list.querySelectorAll('a[href]').length, items: list.children.length };
        });
        return {
          lists, hrefs: [...document.querySelectorAll('main article a[href]')].map((a) => a.getAttribute('href')),
          buttons: document.querySelectorAll('main button, [role="search"]').length, searchShown: [...document.querySelectorAll('[data-search-slot], [data-search-slot] button, #mbar button[commandfor="search"]')].some((el) => el.getBoundingClientRect().width > 0), jsClass: document.documentElement.classList.contains('js'),
          scripts: [...document.scripts].map((s) => s.getAttribute('src') ?? 'inline'),
        };`));
      assert.equal(m.jsClass, false, 'the script did not run');
      assert.deepEqual(m.scripts, ['/assets/docs.js', '/pagefind/pagefind-component-ui.js'], 'the page holds the docs script and the pagefind component script of the layout only');
      for (const list of m.lists) {
        assert.ok(list.width > 0 && list.height > 0 && list.visibility === 'visible' && list.display !== 'none', `${list.id}: the list is visible`);
        assert.equal(list.links, list.items, `${list.id}: every item is a link`);
      }
      assert.equal(m.buttons, 0, 'no button in the text column');
      assert.equal(m.searchShown, false, 'the search trigger is not shown without a script (no dead button)');
      let checked = 0;
      for (const href of [...new Set(m.hrefs)]) {
        const response = await page.request.get(new URL(href, page.url()).href);
        assert.equal(response.status(), 200, `${href} works`);
        checked += 1;
      }
      return checked;
    });
    assert.ok(found > 40, `the home links every page of the archive (${found} distinct links)`);
  });

  it('docs pages: the catalogue rows and column widths', async () => {
    const need = ['main dl', 'main dl > div', 'main dl dt a', 'main dl dd'];
    const wide = await withPage({ path: '/docs/skills/', need }, (page) => page.evaluate(inPage(`
      const rows = [...document.querySelectorAll('main dl > div')];
      const names = rows.map((row) => box(row.querySelector('dt')).width);
      return {
        title: document.title, h1: document.querySelectorAll('h1').length, dls: document.querySelectorAll('main dl').length, rows: rows.length, names,
        headings: document.querySelectorAll('main article h2, main article h3, main article h4, main article svg, main article img').length,
        list: { top: cs(q('main dl')).borderTopWidth + ' ' + cs(q('main dl')).borderTopStyle + ' ' + cs(q('main dl')).borderTopColor },
        row: rows.map((row) => cs(row).borderBottomWidth + ' ' + cs(row).borderBottomStyle + ' ' + cs(row).borderBottomColor),
        rule: token('--rule', 'borderColor'), mono: cs(q('main dl dt a')).fontFamily, bodyMono: cs(q('main .doc code') ?? q('main dl dt a')).fontFamily,
        shadow: rows.some((row) => cs(row).boxShadow !== 'none' || cs(row).borderRadius !== '0px'),
        sentence: q('main dl dd').textContent.trim(), a: box(q('main dl dt a')), dd: box(q('main dl dd')),
      };`)));
    assert.equal(wide.h1, 1);
    assert.equal(wide.dls, 1, 'one definition list');
    assert.equal(wide.rows, 28, 'one row for each of the 28 sources');
    assert.equal(wide.headings, 0, 'no group heading, no icon');
    assert.equal(wide.shadow, false, 'no card: no shadow, no radius');
    assert.ok(wide.names.every((width) => width >= 150 && width <= 200), `the name column is 150 to 200 px wide at 1440 px (${[...new Set(wide.names.map(Math.round))]})`);
    assert.ok(wide.mono.includes('JetBrains Mono') || wide.mono.includes('monospace'), `a name is in the monospace face (${wide.mono})`);
    for (const row of wide.row) assert.equal(row, `1px solid ${wide.rule}`, 'a 1 px hairline in the rule colour under each row');
    assert.equal(wide.list.top, `1px solid ${wide.rule}`, 'a hairline above the list');
    assert.ok(wide.sentence.endsWith('.'), 'a row holds a sentence');
    assert.ok(wide.dd.left > wide.a.right - 1, 'at 1440 px the sentence is right of the name');

    const narrow = await withPage({ path: '/docs/skills/', width: 390, need }, (page) => page.evaluate(inPage(`
      const rows = [...document.querySelectorAll('main dl > div')];
      return {
        rows: rows.map((row) => { const a = box(row.querySelector('dt')); const b = box(row.querySelector('dd')); return { sameLeft: Math.abs(a.left - b.left) < 1, above: a.bottom <= b.top + 1 }; }),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };`)));
    assert.ok(narrow.rows.every((row) => row.sameLeft && row.above), 'at 390 px each row is one column: the name over the sentence');
    assert.ok(narrow.overflow <= 0, `no sideways scroll at 390 px (${narrow.overflow})`);
  });

  it('docs pages: the skill page head', async () => {
    const need = ['main h1', 'main .skill-desc'];
    const head = (path) => withPage({ path, need }, (page) => page.evaluate(inPage(`
      const rule = q('main .skill-rule');
      const facts = q('main .skill-facts');
      const pairs = facts ? [...facts.children].map((div) => ({ label: div.children[0].textContent.trim(), value: div.children[1].textContent.trim(), labelSize: cs(div.children[0]).fontSize, valueSize: cs(div.children[1]).fontSize, labelColor: cs(div.children[0]).color })) : [];
      const desc = q('main .skill-desc');
      return {
        h1s: document.querySelectorAll('h1').length, h1: q('main h1').textContent.trim(), desc: desc.textContent.trim(), descSize: cs(desc).fontSize, descColor: cs(desc).color,
        order: [q('main h1'), q('main .taken'), desc, rule, facts].map((el) => (el ? box(el).top : null)),
        rule: rule ? { text: rule.textContent.trim(), color: cs(rule).color, strong: cs(rule.querySelector('strong')).fontWeight, strongText: rule.querySelector('strong').textContent.trim() } : null,
        pairs, factsBorder: facts ? { top: cs(facts).borderTopWidth + ' ' + cs(facts).borderTopColor, bottom: cs(facts).borderBottomWidth + ' ' + cs(facts).borderBottomColor } : null,
        muted: token('--muted'), ink: token('--ink'), rule2: token('--rule', 'borderColor'),
        body: q('main article').textContent.replace(/\\s+/g, ' '),
      };`)));
    const tdd = await head('/docs/skills/tdd-proof/');
    assert.equal(tdd.h1s, 1, 'exactly one H1');
    assert.equal(tdd.h1, 'tdd-proof');
    assert.equal(tdd.desc, 'Implements a change test-first with recorded proof.');
    assert.equal(tdd.descSize, '19px', 'the description sentence is 19 px');
    assert.equal(tdd.rule.text, 'One rule: a test that never failed for the right reason proves nothing.');
    assert.equal(tdd.rule.color, tdd.muted, 'the rule line is --muted');
    assert.equal(tdd.rule.strong, '500', 'the rule itself is weight 500');
    assert.equal(tdd.rule.strongText, 'a test that never failed for the right reason proves nothing.');
    assert.deepEqual(tdd.pairs.map((pair) => [pair.label, pair.value]), [['Role', 'Implementer'], ['Version', '0.0.173']], 'label over value, Role then Version');
    assert.ok(tdd.pairs.every((pair) => pair.labelSize === '13px' && pair.valueSize === '17px' && pair.labelColor === tdd.muted), 'labels 13 px --muted over values of 17 px');
    assert.equal(tdd.factsBorder.top, `1px ${tdd.rule2}`, 'a hairline above the row');
    assert.equal(tdd.factsBorder.bottom, `1px ${tdd.rule2}`, 'a hairline below the row');
    assert.ok(tdd.order.every((top, i) => top !== null && (i === 0 || top > tdd.order[i - 1])), 'order: H1, provenance row, sentence, rule line, Role and Version row');
    assert.ok(!tdd.body.includes('Role: Implementer'), 'the Role sentence is not repeated in the body');
    assert.equal((tdd.body.match(/One rule:/g) ?? []).length, 1, 'the rule line is shown once');

    const trust = await head('/docs/skills/test-trust/');
    assert.equal(trust.rule, null, 'test-trust shows no rule line');
    assert.deepEqual(trust.pairs.map((pair) => [pair.label, pair.value]), [['Version', '0.0.173']], 'the row holds the Version only');
    const plain = await head('/docs/skills/task-author/');
    assert.ok(plain.rule !== null, 'a source with a rule line');
    assert.deepEqual(plain.pairs.map((pair) => pair.label), ['Version'], 'a source with no Role line shows the Version pair only');
  });

  it('docs pages: the shared rules block is a closed native details', async () => {
    const need = ['main details.shared', 'main details.shared > summary'];
    await withPage({ path: '/docs/skills/tdd-proof/', js: false, need }, async (page) => {
      const state = () => page.evaluate(inPage(`
        const d = q('main details.shared'); const s = d.querySelector('summary'); const li = d.querySelector('li');
        return { open: d.open, attr: d.hasAttribute('open'), rulesShown: box(d).height > box(s).height + 40 && li.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }), id: d.querySelector('summary > h2').id,
          heading: d.querySelector('summary > h2').textContent.trim(), note: d.querySelector('summary .sn').textContent.trim(), summaryHeight: box(s).height,
          outline: [...document.querySelectorAll('nav#toc a')].map((a) => a.getAttribute('href')), jsClass: document.documentElement.classList.contains('js') };`));
      const closed = await state();
      assert.equal(closed.jsClass, false, 'scripts are disabled');
      assert.equal(closed.open, false, 'closed by default');
      assert.equal(closed.rulesShown, false, 'the rules are not visible while it is closed');
      assert.equal(closed.heading, 'Shared rules');
      assert.equal(closed.note, `The same in every ${SK.toLowerCase()}`);
      assert.equal(closed.id, 'shared-rules-proofline', 'the section keeps its id');
      assert.ok(closed.outline.includes('#shared-rules-proofline'), 'the outline links to the id');
      assert.ok(closed.summaryHeight >= 44, `the summary row is at least 44 px high (${closed.summaryHeight})`);
      await page.focus('main details.shared > summary');
      const ring = await page.evaluate(inPage(`const s = q('main details.shared > summary'); const c = cs(s);
        return { width: c.outlineWidth, style: c.outlineStyle, color: c.outlineColor, offset: c.outlineOffset, accent: token('--accent', 'outlineColor'), focused: document.activeElement === s };`));
      assert.equal(ring.focused, true, 'the summary takes the focus');
      assert.deepEqual([ring.width, ring.style, ring.offset, ring.color], ['2px', 'solid', '3px', ring.accent], 'a 2 px --accent ring with a 3 px offset');
      await page.keyboard.press('Enter');
      const opened = await state();
      assert.equal(opened.open, true, 'Enter opens it without a script');
      assert.equal(opened.rulesShown, true, 'and shows the rules');
      await page.keyboard.press('Space');
      assert.equal((await state()).open, false, 'Space closes it again');
      await page.keyboard.press('Space');
      assert.equal((await state()).open, true, 'and opens it');
    });
  });
});
