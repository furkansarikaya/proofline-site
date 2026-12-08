// Browser checks of the docs script (TASK-053, GH-44, AC-22 to AC-28): run only by `npm run test:browser`, never by `node --test` discovery (ADR 0009). The `before` hook
// builds the fixture site of tests/fixtures/docs/archive.json into a folder of its own and serves it; Chromium of the Playwright library presses the real buttons of the built
// pages. The 1.8 seconds of the copy button run on Playwright's fake clock (`page.clock`), so no test waits for real time.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, errors as playwrightErrors } from 'playwright';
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
const BARE = '/docs/limits/';
// the longest a test waits for the outline to mark a heading: the mark follows a scroll within a few frames, so a wait that runs out is a failed check, not a slow page
const OUTLINE_WAIT_MS = 5000;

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
  const dir = makeTempDir('proofline-site-docs-js-browser-');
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

/**
 * Opens a page of the built fixture site in a fresh context and runs `fn(page, context, errors)`; the context is always closed. `init` is a function run in the page before
 * any script of it; `clock` installs the fake clock; `permissions` are granted to the origin of the site; `script`, when set, is served in place of /assets/docs.js (a mutant of it);
 * `errors` collects every page error and console error.
 */
async function withPage({ path = WORKFLOW, width = 1440, scheme = 'light', init = null, initArg = null, clock = false, permissions = [], script = null }, fn) {
  assert.equal(buildStatus, 0, `the fixture build exits 0: ${buildOutput.slice(-500)}`);
  const context = await browser.newContext({ viewport: { width, height: HEIGHT }, colorScheme: scheme, reducedMotion: 'reduce' });
  try {
    if (permissions.length > 0) await context.grantPermissions(permissions, { origin: site.url });
    if (script !== null) await context.route('**/assets/docs.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: script }));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    if (init !== null) await page.addInitScript(init, initArg);
    if (clock) await page.clock.install({ time: 0 });
    await page.goto(`${site.url}${path}`);
    // docs.js runs in the head and adds the js class to the root element: without it none of the buttons of these tests is shown.
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('js')), true, `${path}: docs.js ran (the html element carries the js class)`);
    // The fake clock stands still from here on: only `runFor` moves it, so the 1.8 seconds of the copy button are counted exactly.
    if (clock) await page.clock.pauseAt(1000);
    return await fn(page, context, errors);
  } finally {
    await context.close();
  }
}

/** Resolves when the live region holds text (any text, or `text`) by watching it for changes: no timer runs, so it works while the fake clock stands still. */
const said = (page, text = null) => page.evaluate((want) => new Promise((resolve) => {
  const live = document.querySelector('#live');
  const ready = () => (want === null ? live.textContent !== '' : live.textContent === want);
  if (ready()) return resolve(true);
  new MutationObserver((_records, observer) => { if (ready()) { observer.disconnect(); resolve(true); } }).observe(live, { childList: true, characterData: true, subtree: true });
  return undefined;
}), text);

/** The four outline headings the outline tests scroll to: two second level headings, a third level and a fourth level one. */
const OUTLINE_IDS = ['classes', 'commands', 'deep-command', 'real-output'];

/**
 * Scrolls to each outline heading and waits at most OUTLINE_WAIT_MS for exactly its link to carry aria-current; returns `[id, marked links]` pairs. A wait that runs out is turned
 * into an assertion that names aria-current, the heading and the links that are marked, so a stale mark fails at once and says what it saw.
 */
async function walkOutline(page) {
  const marked = () => page.evaluate(() => [...document.querySelectorAll('nav#toc a[aria-current]')].map((a) => [a.getAttribute('href'), a.getAttribute('aria-current')]));
  const out = [];
  for (const id of OUTLINE_IDS) {
    await page.evaluate((target) => window.scrollTo(0, document.getElementById(target).getBoundingClientRect().top + scrollY - 100), id);
    try {
      await page.waitForFunction((target) => { const links = document.querySelectorAll('nav#toc a[aria-current]'); return links.length === 1 && links[0].getAttribute('href') === `#${target}`; }, id, { timeout: OUTLINE_WAIT_MS });
    } catch (error) {
      if (!(error instanceof playwrightErrors.TimeoutError)) throw error;
      assert.fail(`outline: after scrolling to #${id}, exactly the link #${id} carries aria-current="true"; aria-current is on ${JSON.stringify(await marked())}`);
    }
    out.push([id, await marked()]);
  }
  return out;
}

const THEME_BUTTON = '#b-theme';
const NAMES = {
  en: { light: 'Theme: light. Switch to dark', dark: 'Theme: dark. Switch to light' },
  tr: { light: 'Tema: açık. Koyu temaya geç', dark: 'Tema: koyu. Açık temaya geç' },
};

describe('docs.js in Chromium', { timeout: 300000 }, () => {
  it('docs.js: theme saved, system and button', async () => {
    // a saved dark theme wins over a light system and is on the root element when DOMContentLoaded fires
    const saved = await withPage({
      scheme: 'light',
      init: () => { localStorage.setItem('theme', 'dark'); document.addEventListener('DOMContentLoaded', () => { window.__atLoad = document.documentElement.getAttribute('data-theme'); }); },
    }, (page) => page.evaluate(() => ({ atLoad: window.__atLoad, now: document.documentElement.getAttribute('data-theme'), js: document.documentElement.classList.contains('js'), name: document.querySelector('#b-theme').getAttribute('aria-label') })));
    assert.equal(saved.atLoad, 'dark', 'the saved theme is on the root element at DOMContentLoaded');
    assert.equal(saved.js, true, 'docs.js adds the js class');
    assert.equal(saved.name, NAMES.en.dark, 'the button names the saved theme');

    // nothing saved: no attribute; the button names the system setting, and follows it
    const none = await withPage({
      scheme: 'light',
      init: () => { document.addEventListener('DOMContentLoaded', () => { window.__atLoad = document.documentElement.getAttribute('data-theme'); }); },
    }, async (page) => {
      const first = await page.evaluate(() => ({ atLoad: window.__atLoad, name: document.querySelector('#b-theme').getAttribute('aria-label'), keys: Object.keys(localStorage) }));
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForFunction((name) => document.querySelector('#b-theme').getAttribute('aria-label') === name, NAMES.en.dark);
      return { first, attribute: await page.evaluate(() => document.documentElement.getAttribute('data-theme')) };
    });
    assert.equal(none.first.atLoad, null, 'nothing saved: no data-theme attribute at DOMContentLoaded');
    assert.equal(none.first.name, NAMES.en.light);
    assert.deepEqual(none.first.keys, [], 'nothing is written by the page load');
    assert.equal(none.attribute, null, 'the system change sets no attribute');

    // the button on a light page, in both languages
    for (const [lang, path] of [['en', WORKFLOW], ['tr', DAILY_TR]]) {
      const pressed = await withPage({ path, scheme: 'light' }, async (page, context) => {
        await page.click(THEME_BUTTON);
        return {
          attribute: await page.evaluate(() => document.documentElement.getAttribute('data-theme')), stored: await page.evaluate(() => localStorage.getItem('theme')),
          keys: await page.evaluate(() => Object.keys(localStorage)), name: await page.evaluate(() => document.querySelector('#b-theme').getAttribute('aria-label')), cookies: await context.cookies(),
        };
      });
      assert.equal(pressed.attribute, 'dark', `${lang}: the button sets data-theme dark`);
      assert.equal(pressed.stored, 'dark', `${lang}: and saves it`);
      assert.deepEqual(pressed.keys, ['theme'], `${lang}: theme is the only key`);
      assert.equal(pressed.name, NAMES[lang].dark, `${lang}: the name of the button follows`);
      assert.deepEqual(pressed.cookies, [], `${lang}: no cookie`);
    }

    // a saved value that is no theme is ignored; a storage that throws breaks nothing
    const odd = await withPage({ init: () => localStorage.setItem('theme', 'purple') }, (page, _context, errors) => page.evaluate(() => document.documentElement.getAttribute('data-theme')).then((attribute) => ({ attribute, errors })));
    assert.equal(odd.attribute, null, 'purple is not a theme');
    assert.deepEqual(odd.errors, []);
    const blocked = await withPage({ init: () => { Storage.prototype.getItem = () => { throw new Error('blocked'); }; Storage.prototype.setItem = () => { throw new Error('blocked'); }; } }, async (page, _context, errors) => {
      await page.click(THEME_BUTTON);
      return { attribute: await page.evaluate(() => document.documentElement.getAttribute('data-theme')), errors };
    });
    assert.equal(blocked.attribute, 'dark', 'the button still switches the theme with a storage that throws');
    assert.deepEqual(blocked.errors, [], 'and no error reaches the page');
  });

  it('docs.js: copy with granted and refused clipboard', async () => {
    const CODE = '[...document.querySelectorAll("main div.code")][1].querySelector("code").textContent';
    const granted = await withPage({ clock: true, permissions: ['clipboard-read', 'clipboard-write'] }, async (page) => {
      const code = await page.evaluate(CODE);
      const button = page.locator('main div.code').nth(1).locator('button.copy');
      await button.click();
      await said(page, 'Copied');
      const read = () => page.evaluate(() => ({
        live: document.querySelector('#live').textContent, done: document.querySelectorAll('main .copy.done').length,
        check: getComputedStyle(document.querySelector('main .copy.done') ?? document.body, '::after').content,
      }));
      const shown = await read();
      const clip = await page.evaluate(() => navigator.clipboard.readText());
      const region = await page.evaluate(() => { const l = document.querySelector('#live'); return { role: l.getAttribute('role'), aria: l.getAttribute('aria-live'), count: document.querySelectorAll('[role="status"]:not([data-pf-sr-hidden])').length }; });
      await page.clock.runFor(1799);
      const early = await read();
      await page.clock.runFor(1);
      const late = await read();
      return { code, clip, shown, early, late, region };
    });
    assert.equal(granted.clip, granted.code, 'the clipboard holds the text of the code element');
    assert.equal(granted.shown.live, 'Copied', 'the live region says Copied');
    assert.equal(granted.shown.done, 1, 'the button shows the check mark state');
    assert.match(granted.shown.check, /✓/, 'a check mark follows');
    assert.deepEqual(granted.region, { role: 'status', aria: null, count: 1 }, 'one polite live region');
    assert.equal(granted.early.live, 'Copied', 'the message stays for 1.8 seconds (still there at 1799 ms)');
    assert.equal(granted.early.done, 1);
    assert.deepEqual([granted.late.live, granted.late.done], ['', 0], 'both are gone at 1800 ms');

    // refused: the text of the block is selected and the region says so, no check mark
    const refused = await withPage({
      clock: true,
      init: () => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true }); },
    }, async (page) => {
      const code = await page.evaluate(CODE);
      await page.locator('main div.code').nth(1).locator('button.copy').click();
      await said(page);
      return { code, live: await page.evaluate(() => document.querySelector('#live').textContent), selected: await page.evaluate(() => getSelection().toString()), done: await page.evaluate(() => document.querySelectorAll('main .copy.done').length) };
    });
    assert.equal(refused.live, 'Could not copy; the code is selected, copy it by hand');
    assert.equal(refused.selected.trim(), refused.code.trim(), 'the code is selected');
    assert.equal(refused.done, 0, 'no check mark');

    // no Clipboard API at all, in Turkish; a second press after a refusal works; two quick presses leave one check mark that goes 1.8 seconds after the last
    const missing = await withPage({
      path: DAILY_TR, clock: true,
      init: () => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); },
    }, async (page, _context, errors) => {
      const button = page.locator('main div.code').first().locator('button.copy');
      await button.click();
      await said(page);
      const first = await page.evaluate(() => document.querySelector('#live').textContent);
      await page.clock.runFor(1800);
      assert.equal(await page.evaluate(() => document.querySelector('#live').textContent), '', 'the message of a refusal goes after 1.8 seconds too');
      await button.click();
      await said(page);
      return { first, second: await page.evaluate(() => document.querySelector('#live').textContent), errors, button: await button.getAttribute('aria-label') };
    });
    assert.equal(missing.first, 'Kopyalanamadı; kod seçildi, elle kopyala');
    assert.equal(missing.second, missing.first, 'a second press after a refusal works');
    assert.equal(missing.button, 'Bu kodu kopyala');
    assert.deepEqual(missing.errors, [], 'no uncaught error without a clipboard');

    const quick = await withPage({ clock: true, permissions: ['clipboard-read', 'clipboard-write'] }, async (page) => {
      const button = page.locator('main div.code').nth(1).locator('button.copy');
      // each press is awaited through a change of the live region, even a rewrite of the same text (the second press says the same word again)
      const press = async () => {
        await page.evaluate(() => { window.__changed = new Promise((resolve) => new MutationObserver((_records, observer) => { observer.disconnect(); resolve(true); }).observe(document.querySelector('#live'), { childList: true, characterData: true, subtree: true })); });
        await button.click();
        await page.evaluate(() => window.__changed);
      };
      await press();
      await page.clock.runFor(1000);
      await press();
      await page.clock.runFor(1799);
      const early = await page.evaluate(() => document.querySelectorAll('main .copy.done').length);
      await page.clock.runFor(1);
      return { early, late: await page.evaluate(() => document.querySelectorAll('main .copy.done').length), live: await page.evaluate(() => document.querySelector('#live').textContent) };
    });
    assert.deepEqual(quick, { early: 1, late: 0, live: '' }, 'the mark returns 1.8 seconds after the last press');
  });

  it('docs.js: the two menu buttons toggle their panels', async () => {
    const m = await withPage({ width: 390 }, async (page) => {
      const state = (menu) => page.evaluate((name) => {
        const button = document.querySelector(`button[data-menu="${name}"]`);
        const panel = document.getElementById(button.getAttribute('aria-controls'));
        const rect = panel.getBoundingClientRect();
        return { expanded: button.getAttribute('aria-expanded'), shown: rect.height > 0 && getComputedStyle(panel).display !== 'none', height: rect.height, link: panel.querySelector('a') !== null };
      }, menu);
      const out = {};
      for (const menu of ['tree', 'toc']) {
        const button = page.locator(`button[data-menu="${menu}"]`);
        const seen = [await state(menu)];
        await button.click();
        seen.push(await state(menu));
        // the open panel keeps its place in the focus order: a few Tab presses from the button reach a link of the panel
        await button.focus();
        let reached = false;
        for (let i = 0; i < 80 && !reached; i += 1) {
          await page.keyboard.press('Tab');
          reached = await page.evaluate((name) => document.activeElement.closest(`nav#${name}`) !== null, menu);
        }
        await button.click();
        seen.push(await state(menu));
        await button.click();
        seen.push(await state(menu));
        out[menu] = { seen, reached };
      }
      return out;
    });
    for (const menu of ['tree', 'toc']) {
      const { seen, reached } = m[menu];
      assert.deepEqual(seen.map((s) => s.expanded), ['false', 'true', 'false', 'true'], `${menu}: aria-expanded toggles`);
      assert.deepEqual(seen.map((s) => s.shown), [false, true, false, true], `${menu}: the panel follows`);
      assert.ok(seen[1].height <= HEIGHT * 0.7 + 1, `${menu}: the open panel is at most 70vh (${seen[1].height})`);
      assert.ok(reached, `${menu}: the open panel is in the focus order`);
    }

    // a menu left open and a resize: the state and the panel agree at every width, the page never scrolls sideways
    const resized = await withPage({ width: 390 }, async (page) => {
      await page.click('button[data-menu="tree"]');
      const read = () => page.evaluate(() => { const tree = document.getElementById('tree'); return { expanded: document.querySelector('button[data-menu="tree"]').getAttribute('aria-expanded'), shown: tree.getBoundingClientRect().height > 0, scroll: document.documentElement.scrollWidth, width: innerWidth }; });
      const narrow = await read();
      await page.setViewportSize({ width: 1440, height: HEIGHT });
      const wide = await read();
      await page.setViewportSize({ width: 390, height: HEIGHT });
      return { narrow, wide, back: await read() };
    });
    assert.deepEqual([resized.narrow.expanded, resized.narrow.shown], ['true', true]);
    assert.equal(resized.wide.shown, true, 'at 1440 px the tree is shown whatever the button says');
    assert.deepEqual([resized.back.expanded, resized.back.shown], ['true', true], 'back at 390 px the state and the panel agree');
    assert.ok(resized.back.scroll <= 390, 'no sideways scroll');
  });

  it('docs.js: the outline marks the current heading', async () => {
    const m = await withPage({}, async (page) => ({
      // each heading is brought into the top quarter of the window (100 px from the top; the last ones sit near the end of the page)
      out: await walkOutline(page),
      tags: await page.evaluate(() => [...document.querySelectorAll('nav#toc li')].map((li) => [li.className, li.textContent.trim()])),
    }));
    for (const [id, marked] of m.out) assert.deepEqual(marked, [[`#${id}`, 'true']], `${id}: exactly its own link carries aria-current="true"`);
    assert.ok(m.tags.some(([cls]) => cls === 'l3') && m.tags.some(([cls]) => cls === 'l2'), 'the outline holds second and third level entries');
  });

  it('docs.js: the outline check fails fast, naming aria-current and the heading, when the old mark stays', { timeout: 10000 }, async () => {
    // the 10 s bound of "fails fast" is the timeout option of this test: a check that waits out its 5 s wait twice or hangs ends the test, and no clock is read here
    // the mutant of GH-44 REVIEW_TESTS-1: docs.js no longer removes the mark of the link that was current before
    const line = "hs.forEach(function (x) { x.link.removeAttribute('aria-current'); });";
    const original = readFileSync(join(root, 'public', 'assets', 'docs.js'), 'utf8');
    assert.equal(original.split(line).length - 1, 1, 'docs.js holds the removeAttribute line exactly once (a reworded docs.js must update this mutant)');
    const mutant = original.replace(line, '');
    let failure = null;
    try {
      await withPage({ script: mutant }, (page) => walkOutline(page));
    } catch (error) {
      failure = error;
    }
    assert.notEqual(failure, null, 'the outline check fails on the mutant docs.js');
    assert.equal(failure.name, 'AssertionError', `the failure is an assertion, not a timeout: ${failure.message.slice(0, 200)}`);
    assert.match(failure.message, /aria-current/, 'the message names aria-current');
    assert.ok(OUTLINE_IDS.some((id) => failure.message.includes(`#${id}`)), `the message names the expected heading: ${failure.message.slice(0, 200)}`);
  });

  it('docs.js: the outline marks only the heading inside the top quarter after a heading left it', async () => {
    const m = await withPage({}, async (page) => {
      // a window of 600 px: the top quarter is 150 px and the fixture page can scroll far enough to take its two close headings out of and into it
      await page.setViewportSize({ width: 1440, height: 600 });
      const frames = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const marked = () => page.evaluate(() => [...document.querySelectorAll('nav#toc a[aria-current]')].map((a) => a.getAttribute('href')));
      // the first two consecutive outline headings closer than the top quarter that the page can scroll to; y0 puts the first one 5 px above the window and the second one inside the top quarter
      const pair = await page.evaluate(() => {
        const heads = [...document.querySelectorAll('nav#toc a')].map((a) => document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1)))).filter(Boolean);
        const max = document.documentElement.scrollHeight - innerHeight;
        for (let i = 0; i + 1 < heads.length; i++) {
          const a = heads[i].getBoundingClientRect();
          const b = heads[i + 1].getBoundingClientRect();
          const y0 = a.bottom + scrollY + 5;
          if (b.top - a.bottom < innerHeight / 4 - 25 && y0 >= 20 && y0 <= max) return { first: heads[i].id, second: heads[i + 1].id, y0 };
        }
        return null;
      });
      assert.notEqual(pair, null, 'the fixture page holds two close headings');
      const at = async (y) => { await page.evaluate((to) => window.scrollTo(0, to), y); await frames(); return marked(); };
      const only = await at(pair.y0);
      const both = await at(pair.y0 - 20);
      const again = await at(pair.y0);
      return { pair, only, both, again };
    });
    assert.deepEqual(m.only, [`#${m.pair.second}`], 'only the second heading is inside the top quarter: its link alone is marked');
    assert.equal(m.both.length, 1, 'with both headings inside the top quarter exactly one link is marked');
    assert.ok(m.both[0] === `#${m.pair.first}` || m.both[0] === `#${m.pair.second}`, 'the marked link is one of the two headings inside the top quarter');
    assert.deepEqual(m.again, [`#${m.pair.second}`], 'after the first heading left the top quarter the second heading, still inside it, is the one marked');
  });

  it('docs.js: search shortcuts', async () => {
    const withButton = await withPage({}, async (page) => {
      await page.evaluate(() => {
        window.__clicks = 0;
        document.getElementById('b-search').remove(); // the layout's own trigger (TASK-057) gives way to the probe button, so the keys press the probe and open nothing
        const button = document.createElement('button');
        button.id = 'b-search';
        button.type = 'button';
        button.addEventListener('click', () => { window.__clicks += 1; });
        document.querySelector('[data-search-slot]').append(button);
        const field = document.createElement('input');
        field.id = 'probe-input';
        document.querySelector('main').append(field);
        const area = document.createElement('textarea');
        area.id = 'probe-area';
        document.querySelector('main').append(area);
      });
      const clicks = () => page.evaluate(() => window.__clicks);
      const seen = [];
      await page.keyboard.press('/');
      seen.push(await clicks());
      await page.keyboard.press('Control+K');
      seen.push(await clicks());
      await page.keyboard.press('Meta+K');
      seen.push(await clicks());
      await page.focus('#probe-input');
      await page.keyboard.type('/');
      seen.push(await clicks());
      await page.focus('#probe-area');
      await page.keyboard.type('/');
      seen.push(await clicks());
      const typed = await page.evaluate(() => [document.getElementById('probe-input').value, document.getElementById('probe-area').value]);
      return { seen, typed };
    });
    assert.deepEqual(withButton.seen, [1, 2, 3, 3, 3], 'the three keys press the button once each, a slash in a field does nothing');
    assert.deepEqual(withButton.typed, ['/', '/'], 'and the slash is typed in the fields');

    const without = await withPage({}, async (page, _context, errors) => {
      // only the keydown of the slash and of the K are recorded, not the one of the Control and Meta keys themselves
      await page.evaluate(() => { document.getElementById('b-search').remove(); window.__prevented = []; addEventListener('keydown', (event) => { if (event.key === '/' || event.key.toLowerCase() === 'k') window.__prevented.push(event.defaultPrevented); }); });
      await page.keyboard.press('/');
      await page.keyboard.press('Control+K');
      await page.keyboard.press('Meta+K');
      return { prevented: await page.evaluate(() => window.__prevented), errors };
    });
    assert.deepEqual(without.prevented, [false, false, false], 'with no search button the default is not prevented');
    assert.deepEqual(without.errors, []);
  });

  it('docs.js: the shortcut focuses the trigger before it clicks it', async () => {
    // GH-62 AC-1: the native dialog returns the focus to the element that had it when it opened, so the trigger must hold the focus at the moment of its click.
    const withButton = await withPage({}, async (page, _context, errors) => {
      await page.evaluate(() => {
        window.__at = [];
        document.getElementById('b-search').remove(); // the probe takes the place of the layout's trigger, so the keys press it and open nothing
        const button = document.createElement('button');
        button.id = 'b-search';
        button.type = 'button';
        button.addEventListener('click', () => { window.__at.push(document.activeElement === button); });
        document.querySelector('[data-search-slot]').append(button);
        document.querySelector('header .brand').focus();
      });
      await page.keyboard.press('/');
      await page.keyboard.press('Control+K');
      await page.keyboard.press('Meta+K');
      return { at: await page.evaluate(() => window.__at), active: await page.evaluate(() => document.activeElement?.id), errors };
    });
    assert.deepEqual(withButton.at, [true, true, true], 'the probe is the focused element at each of its three clicks, one click per key');
    assert.equal(withButton.active, 'b-search', 'after the keys the probe holds the focus');
    assert.deepEqual(withButton.errors, []);

    const without = await withPage({}, async (page, _context, errors) => {
      await page.evaluate(() => { document.getElementById('b-search').remove(); document.querySelector('header .brand').focus(); });
      await page.keyboard.press('/');
      await page.keyboard.press('Control+K');
      return { active: await page.evaluate(() => document.activeElement === document.querySelector('header .brand')), errors };
    });
    assert.equal(without.active, true, 'with no search button the focus does not move');
    assert.deepEqual(without.errors, []);
  });

  it('docs.js: no error on a bare page', async () => {
    const m = await withPage({ path: BARE }, async (page, context, errors) => {
      const facts = await page.evaluate(() => ({ outline: document.querySelectorAll('nav#toc').length, copy: document.querySelectorAll('button.copy').length, search: document.querySelectorAll('#b-search').length, js: document.documentElement.classList.contains('js'), h1: document.querySelectorAll('h1').length }));
      await page.evaluate(() => document.getElementById('b-search').remove()); // a page whose search trigger is gone (TASK-057): the keys do nothing and raise no error
      await page.keyboard.press('/');
      await page.keyboard.press('Control+K');
      await page.click('#b-theme');
      const requests = [];
      page.on('request', (request) => requests.push(new URL(request.url()).origin));
      await page.click('#b-theme');
      return { facts, errors, cookies: await context.cookies(), requests, keys: await page.evaluate(() => Object.keys(localStorage)) };
    });
    assert.deepEqual(m.facts, { outline: 0, copy: 0, search: 1, js: true, h1: 1 }, 'the page has no outline and no copy button, one search trigger of the layout, and docs.js ran');
    assert.deepEqual(m.errors, [], 'no page error and no console error');
    assert.deepEqual(m.cookies, [], 'no cookie');
    assert.deepEqual(m.requests, [], 'no request after the load');
    assert.deepEqual(m.keys, ['theme'], 'the only storage key is theme');
  });
});
