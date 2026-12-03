// Browser check of the docs search (TASK-057, GH-48, AC-3 to AC-5): run only by `npm run test:search`, never by `node --test` discovery (ADR 0009). It serves the dist/ of
// `npm run build` (which ran Pagefind) with scripts/serve-dist.mjs under the real headers of vercel.json and drives the Chromium of the Playwright library through the flows
// of the docs search: open with the key, type, read the results, close. A `securitypolicyviolation` listener is installed by an init script (it is not subject to the page CSP) and
// every request is logged, so the flows prove "no CSP violation and no request to another host". The two "if and only if" tests run the same flow against a temporary copy of
// vercel.json that differs by one decision (no 'wasm-unsafe-eval', no docs-only style-src rule) and compare the outcome with the committed file. No sleep: every wait is a condition.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { chromium } from 'playwright';
import { startServer } from '../scripts/serve-dist.mjs';
import { makeTempDir, removeTempDirs, sweepStale } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const COMMITTED = join(root, 'vercel.json');
const EN = '/docs/guides/daily-use/';
const TR = '/tr/docs/guides/gunluk-kullanim/';
const DOCS_RULES = ['/docs/(.*)', '/tr/docs/(.*)'];
const RESULT = '#search a.pf-result-link';
const TRIGGER_NAME = { en: 'Search the docs. Shortcut: slash, or Control K' };
sweepStale();

let browser;
let site;

before(async () => {
  assert.ok(existsSync(dist), 'dist/ exists: run `npm run build` first');
  site = await startServer({ root: dist });
  browser = await chromium.launch();
}, { timeout: 60000 });

after(async () => {
  try {
    await browser?.close();
    await site?.close();
  } finally {
    removeTempDirs();
  }
});

/**
 * Opens a docs page in a fresh context with the listeners of the check: the CSP violations of the document (init script), the requests and their answers, the page errors.
 * `log.violations` holds `<directive> <blocked address>`; `log.foreign` the requests whose host is not the one of the server; `log.pagefind` the status of every /pagefind/ answer.
 */
async function openPage(server, path, { width = 1280, scheme = 'light', blockComponent = false, blockIndex = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, reducedMotion: 'reduce' });
  if (blockComponent) await context.route('**/pagefind/pagefind-component-ui.js', (route) => route.abort());
  // The index cannot be loaded: every /pagefind/ request except the script of the component is aborted (QA-23).
  if (blockIndex) await context.route('**/pagefind/**', (route) => (new URL(route.request().url()).pathname === '/pagefind/pagefind-component-ui.js' ? route.continue() : route.abort()));
  await context.addInitScript(() => {
    window.__violations = [];
    document.addEventListener('securitypolicyviolation', (event) => window.__violations.push(`${event.violatedDirective} ${event.blockedURI}`));
    // The search failed when the page raised an error or an unhandled rejection (the component reports a refused WebAssembly module that way): the waits below end on it.
    window.__failed = false;
    addEventListener('error', () => { window.__failed = true; });
    addEventListener('unhandledrejection', () => { window.__failed = true; });
  });
  const page = await context.newPage();
  const log = { foreign: [], pagefind: [], errors: [], async violations() { return page.evaluate(() => window.__violations); } };
  const host = new URL(server.url).host;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.host !== host) log.foreign.push(request.url());
  });
  page.on('response', (response) => { if (new URL(response.url()).pathname.startsWith('/pagefind/')) log.pagefind.push([new URL(response.url()).pathname, response.status()]); });
  page.on('pageerror', (error) => log.errors.push(error.message));
  await page.goto(`${server.url}${path}`);
  return { context, page, log };
}

const isOpen = (page) => page.evaluate(() => document.getElementById('search')?.open === true);
const waitOpen = (page, open) => page.waitForFunction((want) => (document.getElementById('search')?.open === true) === want, open, { timeout: 15000 });
const results = (page) => page.evaluate((selector) => [...document.querySelectorAll(selector)].map((a) => a.getAttribute('href')), RESULT);

/**
 * Presses `/` with the focus on the page, waits for the panel and for the focus in its field, types the query and waits until the search has answered: the summary line of the
 * component counts the results (or says there are none) and, when it counts some, their links are in the list; or the page reported an error. No timer decides the answer.
 */
async function searchFor(page, query, { timeout = 15000 } = {}) {
  assert.equal(await page.locator('#b-search').count(), 1, 'the page holds the search trigger #b-search that the key presses');
  assert.equal(await page.locator('dialog#search').count(), 1, 'the page holds the search panel #search');
  await page.keyboard.press('/');
  await waitOpen(page, true);
  await page.waitForFunction(() => { const a = document.activeElement; return a !== null && a.tagName === 'INPUT' && a.closest('#search') !== null; }, null, { timeout });
  await page.keyboard.type(query);
  await page.waitForFunction((selector) => {
    if (window.__failed) return true;
    const text = document.querySelector('#search .pf-summary')?.textContent ?? '';
    if (!/(results? for|No results|sonuç bulundu|sonuç yok|No page matches\.|Eşleşen sayfa yok\.)/.test(text)) return false;
    const count = /\d+/.test(text) ? Number(/\d+/.exec(text)[0]) : 0;
    return count === 0 || document.querySelectorAll(selector).length > 0;
  }, RESULT, { timeout });
  return results(page);
}

describe('docs search in Chromium', { timeout: 300000 }, () => {
  it('slash opens the search panel and a title word finds a docs page', async () => {
    assert.ok(existsSync(join(dist, 'pagefind', 'pagefind.js')), 'dist/pagefind/pagefind.js exists: the build ran pagefind');
    const { context, page } = await openPage(site, EN);
    try {
      assert.equal(await page.locator('#b-search').count(), 1, 'one search trigger with the id b-search');
      assert.equal(await page.locator('dialog#search').count(), 1, 'one panel with the id search');
      // The header does not move when the search script runs: the trigger is static markup, so the boxes are the same as on a page whose component script never loads.
      const header = (target) => target.evaluate(() => ['header .brand', 'header nav', '[data-search-slot]', '#b-search', 'header .tools'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [s, r.left, r.top, r.width, r.height]; }));
      await page.waitForFunction(() => customElements.get('pagefind-input') !== undefined, null, { timeout: 15000 });
      const plain = await openPage(site, EN, { blockComponent: true });
      try {
        assert.equal(await plain.page.evaluate(() => customElements.get('pagefind-input') === undefined), true, 'the second page never defined the component');
        assert.deepEqual(await header(page), await header(plain.page), 'the header boxes do not move when the component is defined');
      } finally {
        await plain.context.close();
      }

      assert.equal(await isOpen(page), false, 'the panel starts closed');
      const hrefs = await searchFor(page, 'daily');
      assert.equal(await isOpen(page), true, 'the panel is open');
      assert.equal(await page.evaluate(() => document.getElementById('search').matches(':modal')), true, 'the panel is a modal');
      assert.ok(hrefs.length >= 1, `a word of the page title finds at least 1 page (${hrefs.length})`);
      assert.ok(hrefs.every((href) => href.startsWith('/docs/')), `every address starts with /docs/ (${hrefs.join(' ')})`);
      assert.ok(hrefs.includes(EN), 'the page itself is a result');
      assert.ok(hrefs.every((href) => !href.includes('#')), 'the results are pages, not headings');
      // `hide-sub-results` on <pagefind-results> keeps the headings of a page out of the list: no link of the list has an anchor in its address (the link of the note to /docs/#search is not in the list).
      assert.equal(await page.locator('#search .pf-results a[href*="#"]').count(), 0, 'no result link of the list points to a heading of a page');
      assert.equal(await page.locator('#search').getByRole('button', { name: 'Esc, close search', exact: true }).count(), 1, 'the close button has the English name Esc, close search (its name contains the visible text Esc, WCAG 2.5.3)');
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('placeholder')), 'Search the docs', 'the focus stays in the field, which has its placeholder');

      // A second press of the shortcut while the panel is open leaves it open: docs.js clicks #b-search for `/` outside a field and for Control or Command with K anywhere.
      await page.evaluate(() => document.getElementById('b-search').click());
      await page.keyboard.press('Control+K');
      await page.keyboard.press('Meta+K');
      assert.equal(await isOpen(page), true, 'the panel stays open after the keys press the trigger again');
      assert.equal(await page.locator('#b-search').count() + await page.locator('#search').count(), 2, 'still one trigger and one panel');

      await page.keyboard.press('Escape');
      await waitOpen(page, false);
      assert.equal(await isOpen(page), false, 'Esc closes the panel');
      await page.keyboard.press('/');
      await waitOpen(page, true);
      assert.equal(await isOpen(page), true, 'the panel opens again');
    } finally {
      await context.close();
    }
  });

  it('the trigger opens the panel and Esc returns the focus to it', async () => {
    for (const [width, selector] of [[1280, '#b-search'], [375, '#mbar button[commandfor="search"]']]) {
      const { context, page } = await openPage(site, EN, { width });
      try {
        assert.equal(await page.locator(selector).count(), 1, `${width}: the visible trigger exists`);
        // PLAN UI S2: the icon-only trigger of the phone has the same name as the trigger of the header, and exactly one search control is exposed per width.
        const exposed = page.getByRole('button', { name: TRIGGER_NAME.en, exact: true });
        assert.equal(await exposed.count(), 1, `${width}: exactly one control is exposed with the name ${TRIGGER_NAME.en}`);
        assert.equal(await exposed.evaluate((el, s) => el === document.querySelector(s), selector), true, `${width}: that control is the visible trigger ${selector}`);
        await page.click(selector);
        await waitOpen(page, true);
        assert.equal(await page.evaluate(() => document.activeElement.tagName === 'INPUT' && document.activeElement.closest('#search') !== null), true, `${width}: the focus is in the field`);
        await page.keyboard.press('Escape');
        await waitOpen(page, false);
        assert.equal(await page.evaluate((s) => document.activeElement === document.querySelector(s), selector), true, `${width}: the focus is back on the trigger that opened the panel`);
        await page.click(selector);
        await waitOpen(page, true);
        await page.click('#search .sb-close');
        await waitOpen(page, false);
        assert.equal(await page.evaluate((s) => document.activeElement === document.querySelector(s), selector), true, `${width}: the close button returns the focus to the trigger`);
        // The keys work below 820 px as well, where the trigger with the id is not shown.
        await page.keyboard.press('/');
        await waitOpen(page, true);
        assert.equal(await isOpen(page), true, `${width}: the key opens the panel`);
      } finally {
        await context.close();
      }
    }
  });

  it('Turkish panel links to the English search and returns only tr results', async () => {
    const { context, page } = await openPage(site, TR);
    try {
      assert.equal(await page.locator('html').getAttribute('lang'), 'tr', 'the page is Turkish');
      assert.equal(await page.locator('#b-search').count(), 1, 'one search trigger');
      const first = await searchFor(page, 'günlük');
      assert.ok(first.length >= 1, `a Turkish title word finds a page (${first.length})`);
      const note = await page.evaluate(() => document.querySelector('#search .sb-note').textContent.replace(/\s+/g, ' ').trim());
      assert.equal(note, 'Türkçe belgelerde aramak için yaz. Search the English docs', 'the panel shows the Turkish line and the label of the English link');
      const link = await page.evaluate(() => { const a = document.querySelector('#search a[lang="en"]'); return a && { href: a.getAttribute('href'), hreflang: a.getAttribute('hreflang'), text: a.textContent.trim() }; });
      assert.deepEqual(link, { href: '/docs/#search', hreflang: 'en', text: 'Search the English docs' }, 'a link with lang en to the English search');
      assert.equal(await page.evaluate(() => document.querySelector('#search input').getAttribute('placeholder')), 'Belgelerde ara', 'the field has the Turkish placeholder');
      assert.equal(await page.evaluate(() => document.querySelector('#search .sb-close').getAttribute('aria-label')), 'Esc, aramayı kapat', 'the close button has the Turkish name Esc, aramayı kapat (it contains the visible text Esc)');
      assert.ok(first.includes(TR), 'the Turkish guide is a result of its own title word');
    } finally {
      await context.close();
    }
    // Every query on a Turkish page, whatever its language, is answered from the Turkish index: every result address starts with /tr/.
    for (const query of ['günlük', 'kullanım', 'prompt', 'daily']) {
      const again = await openPage(site, TR);
      try {
        const hrefs = await searchFor(again.page, query);
        assert.ok(hrefs.every((href) => href.startsWith('/tr/')), `${query}: every result address starts with /tr/ (${hrefs.join(' ')})`);
      } finally {
        await again.context.close();
      }
    }
    // And on an English page every result starts with /docs/, none with /tr/.
    const english = await openPage(site, EN);
    try {
      const hrefs = await searchFor(english.page, 'günlük');
      assert.ok(hrefs.every((href) => href.startsWith('/docs/')), `English page: every result address starts with /docs/ (${hrefs.join(' ')})`);
    } finally {
      await english.context.close();
    }
  });

  it('search runs with no csp violation and no foreign request', async () => {
    for (const [path, query, prefix] of [[EN, 'daily', '/docs/'], [TR, 'günlük', '/tr/']]) {
      const { context, page, log } = await openPage(site, path);
      try {
        const hrefs = await searchFor(page, query);
        assert.ok(hrefs.length >= 1 && hrefs.every((href) => href.startsWith(prefix)), `${path}: results start with ${prefix}`);
        await page.keyboard.press('Escape');
        await waitOpen(page, false);
        assert.deepEqual(await log.violations(), [], `${path}: 0 securitypolicyviolation events`);
        assert.deepEqual(log.foreign, [], `${path}: 0 requests to another host`);
        assert.deepEqual(log.errors, [], `${path}: no page error`);
        assert.ok(log.pagefind.length > 5 && log.pagefind.every(([, status]) => status === 200), `${path}: every /pagefind/ request answers 200 (${JSON.stringify(log.pagefind.filter(([, status]) => status !== 200))})`);
        assert.deepEqual(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage), document.cookie]), [[], [], ''], `${path}: the search stores nothing`);
      } finally {
        await context.close();
      }
    }
  });
});

// ---- the panel of PLAN UI S3: group names, no-result line, dismissal, focus return, focus ring, icons (fix round 1 of GH-48) ----------------------------------

/** The text a pseudo-element draws (`content` of its computed style, without the quotes), or '' when it draws nothing. */
const drawnBefore = (locator) => locator.evaluate((el) => { const c = getComputedStyle(el, '::before').content; return c === 'none' || c === 'normal' ? '' : c.replace(/^"|"$/g, ''); });

/** The group name of the result row whose link goes to `href`: the small text over the title. */
const groupOf = (page, href) => drawnBefore(page.locator(`#search .pf-result-title:has(> a[href="${href}"])`));

const NO_RESULT = { en: 'No page matches.', tr: 'Eşleşen sayfa yok.' };

describe('the search panel of the frozen UI S3', { timeout: 300000 }, () => {
  it('a result row shows the group name over its title, in the language of the page', async () => {
    for (const [path, query, href, group] of [[EN, 'daily', EN, 'Guides'], [TR, 'günlük', TR, 'Kılavuzlar']]) {
      const { context, page } = await openPage(site, path);
      try {
        const found = await searchFor(page, query);
        assert.ok(found.includes(href), `${path}: the page itself is a result (${found.join(' ')})`);
        assert.equal(await groupOf(page, href), group, `${path}: the group name of ${href}`);
        // The name is drawn above the title, in smaller type.
        const box = await page.evaluate((h) => { const title = document.querySelector(`#search .pf-result-title:has(> a[href="${h}"])`); const s = getComputedStyle(title, '::before'); return { display: s.display, size: parseFloat(s.fontSize), title: parseFloat(getComputedStyle(title).fontSize) }; }, href);
        assert.equal(box.display, 'block', `${path}: the group name is on a line of its own over the title`);
        assert.ok(box.size < box.title, `${path}: the group name is smaller than the title (${box.size} < ${box.title})`);
      } finally {
        await context.close();
      }
    }
  });

  it('a click on the backdrop closes the panel and the focus returns to the trigger', async () => {
    for (const [width, selector] of [[1280, '#b-search'], [375, '#mbar button[commandfor="search"]']]) {
      const { context, page } = await openPage(site, EN, { width });
      try {
        await page.click(selector);
        await waitOpen(page, true);
        await page.mouse.click(4, 4);
        // The light dismissal of `closedby="any"` runs inside the click: the panel is closed when the click has returned, no wait is needed.
        assert.equal(await isOpen(page), false, `${width}: a click on the backdrop closes the panel`);
        assert.equal(await page.evaluate((s) => document.activeElement === document.querySelector(s), selector), true, `${width}: after the backdrop click the focus is on the trigger that opened the panel`);
        // A click inside the panel leaves it open.
        await page.click(selector);
        await waitOpen(page, true);
        await page.click('#search .sb-note');
        assert.equal(await isOpen(page), true, `${width}: a click inside the panel does not close it`);
      } finally {
        await context.close();
      }
    }
  });

  it('the focus ring of the field and of a result link keeps the 3px offset of DESIGN-docs', async () => {
    const { context, page } = await openPage(site, EN);
    try {
      await searchFor(page, 'daily');
      const ring = (selector) => page.evaluate((s) => { const el = document.querySelector(s); const c = getComputedStyle(el); return { focus: el.matches(':focus-visible'), offset: c.outlineOffset, width: c.outlineWidth, style: c.outlineStyle }; }, selector);
      assert.deepEqual(await ring('#search input'), { focus: true, offset: '3px', width: '2px', style: 'solid' }, 'the field: 2px solid ring, offset 3px');
      await page.evaluate((s) => document.querySelector(s).focus(), RESULT);
      assert.deepEqual(await ring(RESULT), { focus: true, offset: '3px', width: '2px', style: 'solid' }, 'the result link: 2px solid ring, offset 3px');
      // The ring of the field (3px offset and 2px line) has room inside the panel: the field does not touch the edges that clip it.
      await page.evaluate(() => document.querySelector('#search input').focus());
      const room = await page.evaluate(() => { const i = document.querySelector('#search input').getBoundingClientRect(); const d = document.getElementById('search'); const b = d.getBoundingClientRect(); return [i.left - b.left - d.clientLeft, i.top - b.top - d.clientTop, b.right - i.right - d.clientLeft]; });
      assert.ok(room.every((px) => px >= 5), `the field keeps 5px free on its left, top and right (${room.join(' ')})`);
    } finally {
      await context.close();
    }
  });

  it('the search icons are files of src/assets/icons, not inline drawings', async () => {
    const icon = join(root, 'src', 'assets', 'icons', 'search.svg');
    assert.ok(existsSync(icon), 'src/assets/icons/search.svg exists (DESIGN.md header rule 4)');
    const text = readFileSync(icon, 'utf8');
    assert.ok(text.includes('currentColor') && !/#[0-9a-f]{3,8}\b|<style|\sstyle\s*=/i.test(text), 'the icon draws with currentColor and holds no colour literal or style');
    const source = readFileSync(join(root, 'src', 'components', 'docs', 'DocsSearch.astro'), 'utf8');
    assert.doesNotMatch(source.replace(/^---[\s\S]*?\n---/, ''), /<svg/i, 'DocsSearch.astro draws no svg of its own: both triggers use the icon file');
    const { context, page } = await openPage(site, EN, { width: 1280 });
    try {
      assert.equal(await page.locator('#b-search svg').count(), 1, 'the header trigger holds one icon');
      assert.equal(await page.evaluate(() => document.querySelector('#b-search svg').getAttribute('aria-hidden')), 'true', 'the icon is hidden from the accessibility tree');
      const size = await page.evaluate(() => { const r = document.querySelector('#b-search svg').getBoundingClientRect(); return `${r.width}x${r.height}`; });
      assert.equal(size, '20x20', 'the icon is 20 by 20');
    } finally {
      await context.close();
    }
  });

  it('an index that cannot be loaded shows no result and no error text', async () => {
    for (const path of [EN, TR]) {
      const { context, page } = await openPage(site, path, { blockIndex: true });
      try {
        await page.waitForFunction(() => customElements.get('pagefind-input') !== undefined, null, { timeout: 15000 });
        await page.click('#b-search');
        await waitOpen(page, true);
        await page.waitForFunction(() => document.activeElement?.tagName === 'INPUT' && document.activeElement.closest('#search') !== null, null, { timeout: 15000 });
        await page.keyboard.type('daily');
        // The component reports the failure: it puts its own error copy in the summary and error boxes in the DOM. Wait for that, so the assertions below see the failed state.
        await page.waitForFunction(() => /^Error/.test(document.querySelector('#search .pf-summary')?.textContent ?? '') && document.querySelector('#search .pf-error') !== null, null, { timeout: 15000 });
        const shown = await page.evaluate(() => ({ text: document.getElementById('search').innerText.replace(/\s+/g, ' ').trim(), results: document.querySelectorAll('#search .pf-result').length }));
        assert.doesNotMatch(shown.text, /error|fail|could not|bundle/i, `${path}: the panel shows no error text (${shown.text})`);
        assert.equal(shown.results, 0, `${path}: no result is shown`);
        assert.ok(await page.locator('#search .sb-note').isVisible(), `${path}: the note of the panel stays`);
        // The page stays usable: Esc closes the panel and the focus returns to the trigger that opened it.
        await page.keyboard.press('Escape');
        await waitOpen(page, false);
        assert.equal(await page.evaluate(() => document.activeElement === document.getElementById('b-search')), true, `${path}: the focus is back on the trigger`);
      } finally {
        await context.close();
      }
    }
  });

  // The two tests below are the UI S3 rules of the docs search that GH-48 left open and GH-62 closed: docs.js focuses the visible trigger before it presses it, and sets the no-result line and its
  // polite announcement on the component instance.
  it('the key opens the panel and Esc returns the focus to the visible trigger', async () => {
    for (const path of [EN, TR]) {
      for (const [width, selector] of [[1280, '#b-search'], [375, '#mbar button[commandfor="search"]']]) {
        const { context, page } = await openPage(site, path, { width });
        try {
          await page.waitForSelector('#search input', { state: 'attached', timeout: 15000 });
          await page.focus('header .brand');
          assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('header .brand')), true, `${path} ${width}: the focus starts on the brand link`);
          await page.keyboard.press('/');
          await waitOpen(page, true);
          await page.keyboard.press('Escape');
          await waitOpen(page, false);
          assert.equal(await page.evaluate((s) => document.activeElement === document.querySelector(s), selector), true, `${path} ${width}: after the key and Esc the focus is on the visible trigger`);
        } finally {
          await context.close();
        }
      }
    }
  });

  it('no result shows the planned line and announces it politely, in each language', async () => {
    for (const [path, lang] of [[EN, 'en'], [TR, 'tr']]) {
      const { context, page } = await openPage(site, path);
      try {
        await page.waitForSelector('#search input', { state: 'attached', timeout: 15000 });
        await page.keyboard.press('/');
        await waitOpen(page, true);
        await page.waitForFunction(() => document.activeElement?.tagName === 'INPUT' && document.activeElement.closest('#search') !== null, null, { timeout: 15000 });
        // The announcer of the component writes its line into a hidden live region (the elements with `aria-live`; the label and the hint hold fixed text) 100 ms after the summary and clears it 350 ms later, so one read of the regions would see nothing: record every
        // write from here on (the observer exists before the first key is typed).
        await page.evaluate(() => {
          window.__writes = { polite: [], assertive: [] };
          const last = new Map();
          new MutationObserver(() => {
            for (const region of document.querySelectorAll('[data-pf-sr-hidden][aria-live]')) {
              const text = region.textContent.trim();
              if (text !== '' && text !== last.get(region)) window.__writes[region.getAttribute('aria-live') === 'assertive' ? 'assertive' : 'polite'].push(text);
              last.set(region, text);
            }
          }).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
        });
        await page.keyboard.type('日本語');
        await page.waitForFunction(() => { const t = (document.querySelector('#search .pf-summary')?.textContent ?? '').trim(); return t !== '' && !/(\.\.\.|…)$/.test(t) && document.querySelector('#search .pf-result') === null; }, null, { timeout: 15000 });
        assert.equal((await page.locator('#search .pf-summary').textContent()).trim(), NO_RESULT[lang], `${lang}: the summary line is the planned no-result line`);
        // Something was announced, and the announcer has cleared its regions again: the record is complete.
        await page.waitForFunction(() => (window.__writes.polite.length + window.__writes.assertive.length) > 0 && [...document.querySelectorAll('[data-pf-sr-hidden][aria-live]')].every((r) => r.textContent.trim() === ''), null, { timeout: 15000 });
        const writes = await page.evaluate(() => window.__writes);
        assert.deepEqual(writes.polite, [NO_RESULT[lang]], `${lang}: the polite region is written with the planned line, once`);
        assert.deepEqual(writes.assertive, [], `${lang}: the assertive region is not written`);
        assert.equal(await page.evaluate(() => document.querySelector('#search .pf-summary').closest('[aria-live="assertive"]') === null), true, `${lang}: the visible line is not inside an assertive region`);
      } finally {
        await context.close();
      }
    }
  });

  it('a search with a result shows neither planned line', async () => {
    for (const [path, lang] of [[EN, 'en'], [TR, 'tr']]) {
      const { context, page } = await openPage(site, path);
      try {
        const hrefs = await searchFor(page, lang === 'en' ? 'daily' : 'günlük');
        assert.ok(hrefs.length >= 1, `${lang}: the query finds a page`);
        assert.doesNotMatch((await page.locator('#search .pf-summary').textContent()).trim(), /No page matches|Eşleşen sayfa yok/, `${lang}: the summary is not the no-result line`);
      } finally {
        await context.close();
      }
    }
  });

  it('the fragment search opens the panel with the focus in the field', async () => {
    // The page has fired `load` when the navigation resolves (goto and waitForURL wait for it), and docs.js opens the panel in its `load` handler: the state is read, not waited for.
    const state = (page) => page.evaluate(() => ({ open: document.getElementById('search')?.open === true, field: document.activeElement?.tagName === 'INPUT' && document.activeElement.closest('#search') !== null }));
    // The link of the Turkish panel, followed.
    const link = await openPage(site, TR);
    try {
      await link.page.waitForSelector('#search input', { state: 'attached', timeout: 15000 });
      await link.page.keyboard.press('/');
      await waitOpen(link.page, true);
      await Promise.all([link.page.waitForURL((url) => url.pathname === '/docs/' && url.hash === '#search', { waitUntil: 'load', timeout: 15000 }), link.page.click('#search .sb-note a')]);
      assert.deepEqual(await state(link.page), { open: true, field: true }, 'the link: /docs/ loads with the panel open and the focus in the field');
      assert.equal(await link.page.evaluate(() => document.getElementById('search').matches(':modal')), true, 'the link: the panel of /docs/ is open as a modal');
    } finally {
      await link.context.close();
    }
    // The address opened directly, then Esc: the focus returns to the trigger.
    const direct = await openPage(site, '/docs/#search');
    try {
      assert.deepEqual(await state(direct.page), { open: true, field: true }, 'direct: /docs/#search loads with the panel open and the focus in the field');
      await direct.page.keyboard.press('Escape');
      await waitOpen(direct.page, false);
      assert.equal(await direct.page.evaluate(() => document.activeElement === document.getElementById('b-search')), true, 'direct: after Esc the focus is on the visible trigger');
    } finally {
      await direct.context.close();
    }
    // Without the fragment the panel stays closed.
    const plain = await openPage(site, '/docs/');
    try {
      await plain.page.waitForFunction(() => customElements.get('pagefind-input') !== undefined, null, { timeout: 15000 });
      assert.deepEqual(await state(plain.page), { open: false, field: false }, 'plain: /docs/ loads with the panel closed');
    } finally {
      await plain.context.close();
    }
  });
});

// ---- fix round 2 of GH-48: the close button name, the header at 820 to 1100 px with the web font loaded, the width of the panel at 375 px ------------------------------

/** Waits until the fonts of the page are loaded (never a timer): the header is measured with the web font, not with the fallback of the first frame. */
async function fontsLoaded(page) {
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => [...document.fonts].some((face) => face.status === 'loaded')), true, 'a web font of the page is loaded');
}

describe('the search after the web font has loaded (fix round 2)', { timeout: 300000 }, () => {
  it('QA-8: the close button has no label-content-name-mismatch and keeps its name', async () => {
    for (const [path, name] of [[EN, 'Esc, close search'], [TR, 'Esc, aramayı kapat']]) {
      for (const scheme of ['light', 'dark']) {
        for (const width of [1280, 375]) {
          const { context, page } = await openPage(site, path, { width, scheme });
          try {
            await page.keyboard.press('/');
            await waitOpen(page, true);
            const { violations } = await new AxeBuilder({ page }).include('#search').withRules(['label-content-name-mismatch']).analyze();
            assert.deepEqual(violations.map((v) => v.nodes.map((n) => n.target.join(' '))), [], `${path} ${scheme} ${width}: axe label-content-name-mismatch finds nothing in the panel`);
            assert.equal(await page.locator('#search').getByRole('button', { name, exact: true }).count(), 1, `${path} ${scheme} ${width}: the close button is named ${name}`);
            assert.equal(await page.locator('#search .sb-close').isVisible(), true, `${path} ${scheme} ${width}: the close button is visible`);
          } finally {
            await context.close();
          }
        }
      }
    }
  });

  it('QA-9: no horizontal overflow from 320 to 1100 px, and the trigger keeps its box from 820 px', async () => {
    for (const path of [EN, TR]) {
      const { context, page } = await openPage(site, path, { width: 1280 });
      try {
        await page.waitForFunction(() => customElements.get('pagefind-input') !== undefined, null, { timeout: 15000 });
        await fontsLoaded(page);
        const bad = [];
        for (let width = 320; width <= 1100; width += 1) {
          await page.setViewportSize({ width, height: 900 });
          const measured = await page.evaluate(() => {
            const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return [r.width, r.height]; };
            const edge = (selector, side) => document.querySelector(selector).getBoundingClientRect()[side];
            return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth, slot: box('[data-search-slot]'), trigger: box('#b-search'), compact: box('#mbar button[commandfor="search"]'),
              // The trigger stays inside its slot and the slot ends before the tools (nothing is painted over a neighbour).
              spill: edge('#b-search', 'right') - edge('[data-search-slot]', 'right'), meeting: edge('[data-search-slot]', 'right') - edge('header .tools', 'left') };
          });
          if (measured.over > 0) bad.push(`${width}:${measured.over}`);
          if (width >= 820 && (measured.spill > 0.5 || measured.meeting > 0.5)) bad.push(`${width}: the trigger spills ${measured.spill} out of its slot or the slot meets the tools by ${measured.meeting}`);
          if (width >= 820 && !(measured.slot[0] >= 44 && measured.slot[1] >= 44 && measured.trigger[0] >= 44 && measured.trigger[1] >= 44 && measured.compact[0] === 0)) bad.push(`${width}: slot ${measured.slot} trigger ${measured.trigger} compact ${measured.compact}`);
          if (width < 820 && !(measured.slot[0] === 0 && measured.compact[0] > 0 && measured.compact[1] >= 44)) bad.push(`${width}: slot ${measured.slot} compact ${measured.compact}`);
        }
        assert.deepEqual(bad, [], `${path}: overflow (width:px) or a wrong trigger box at these widths`);
      } finally {
        await context.close();
      }
    }
  });

  it('QA-10: the panel is the viewport width less 24 px at 375 px and 640 px wide at 1280 px', async () => {
    for (const [width, want] of [[375, 351], [320, 296], [1280, 640]]) {
      const { context, page } = await openPage(site, EN, { width });
      try {
        await page.keyboard.press('/');
        await waitOpen(page, true);
        await fontsLoaded(page);
        const box = await page.evaluate(() => { const r = document.getElementById('search').getBoundingClientRect(); return { width: r.width, left: r.left, right: innerWidth - r.right }; });
        assert.equal(box.width, want, `${width}: the panel is ${want} px wide`);
        assert.ok(Math.abs(box.left - box.right) <= 0.5, `${width}: the panel is centred (${box.left} ${box.right})`);
      } finally {
        await context.close();
      }
    }
  });
});

// ---- fix round 3 of GH-48: the focus ring of the close button inside the panel, the compact trigger at 320 px ------------------------------------------------------------

describe('the search after the web font has loaded (fix round 3)', { timeout: 300000 }, () => {
  it('QA-11: the focus ring of every control of the open panel lies inside the visible panel box', async () => {
    for (const [path, width] of [[EN, 1280], [EN, 375], [TR, 1280]]) {
      const { context, page } = await openPage(site, path, { width });
      try {
        await page.keyboard.press('/');
        await waitOpen(page, true);
        await fontsLoaded(page);
        const seen = [];
        for (let step = 0; step < 6; step += 1) {
          await page.keyboard.press('Tab');
          const ring = await page.evaluate(() => {
            const el = document.activeElement;
            const dialog = document.getElementById('search');
            if (!el || !dialog.contains(el)) return null;
            const style = getComputedStyle(el);
            const grow = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
            const r = el.getBoundingClientRect();
            const d = dialog.getBoundingClientRect();
            // The visible panel box: the padding box of the dialog (its border is 1px), the part that does not clip the ring.
            const panel = { left: d.left + dialog.clientLeft, top: d.top + dialog.clientTop, right: d.left + dialog.clientLeft + dialog.clientWidth, bottom: d.top + dialog.clientTop + dialog.clientHeight };
            return { name: el.classList.contains('sb-close') ? 'close' : el.tagName.toLowerCase(), outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineOffset}`,
              outside: { left: panel.left - (r.left - grow), top: panel.top - (r.top - grow), right: (r.right + grow) - panel.right, bottom: (r.bottom + grow) - panel.bottom } };
          });
          if (ring === null) continue;
          seen.push(ring.name);
          assert.equal(ring.outline, 'solid 2px 3px', `${path} ${width}: the ring of ${ring.name} is 2px solid with a 3px offset`);
          for (const side of ['left', 'top', 'right', 'bottom']) assert.ok(ring.outside[side] <= 0.5, `${path} ${width}: the ring of ${ring.name} is cut by ${ring.outside[side]} px on its ${side} side`);
        }
        assert.ok(seen.includes('close'), `${path} ${width}: Tab reaches the close button (saw ${seen})`);
      } finally {
        await context.close();
      }
    }
  });

  it('QA-12: the compact search trigger is at least 44 by 44 at 320 and 324 px and nothing overflows', async () => {
    for (const path of [EN, TR]) {
      const { context, page } = await openPage(site, path, { width: 324 });
      try {
        await fontsLoaded(page);
        for (const width of [324, 320]) {
          await page.setViewportSize({ width, height: 900 });
          const m = await page.evaluate(() => {
            const row = document.getElementById('mbar');
            return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth, rowOver: row.scrollWidth - row.clientWidth, rowRight: row.getBoundingClientRect().right,
              buttons: [...row.querySelectorAll('button')].filter((b) => b.offsetParent !== null).map((b) => { const r = b.getBoundingClientRect(); return [b.getAttribute('commandfor') ?? b.dataset.menu, r.width, r.height, r.right]; }) };
          });
          assert.ok(m.buttons.some(([name]) => name === 'search'), `${path} ${width}: the compact trigger is shown`);
          for (const [name, w, h, right] of m.buttons) {
            assert.ok(w >= 44 && h >= 44, `${path} ${width}: ${name} is ${w} by ${h}, at least 44 by 44`);
            assert.ok(right <= m.rowRight + 0.5, `${path} ${width}: ${name} ends inside the row`);
          }
          assert.ok(m.over <= 0 && m.rowOver <= 0, `${path} ${width}: no horizontal overflow (page ${m.over}, row ${m.rowOver})`);
        }
      } finally {
        await context.close();
      }
    }
  });
});

// ---- the two "if and only if" decisions of the file ----------------------------------------------------------------------------------------------

const committed = () => JSON.parse(readFileSync(COMMITTED, 'utf8'));
const cspValues = (config) => config.headers.flatMap((rule) => rule.headers.filter((header) => header.key.toLowerCase() === 'content-security-policy').map((header) => header.value));

/** A temp copy of vercel.json after `change(config)`; returns the file path. */
function variant(change) {
  const config = committed();
  change(config);
  const file = join(makeTempDir('proofline-site-search-'), 'vercel.json');
  writeFileSync(file, JSON.stringify(config));
  return file;
}

/** The flow of AC-3 against a server that sends the headers of `file`: whether the search found a page, and what the browser reported. */
async function outcome(file) {
  const server = await startServer({ root: dist, config: file });
  try {
    const { context, page, log } = await openPage(server, EN);
    try {
      const hrefs = await searchFor(page, 'daily');
      return { found: hrefs.length > 0, violations: await log.violations(), errors: log.errors };
    } finally {
      await context.close();
    }
  } finally {
    await server.close();
  }
}
const scriptFailure = (run) => !run.found || run.violations.some((line) => line.startsWith('script-src')) || run.errors.length > 0;

describe('the CSP of vercel.json decided by the search', { timeout: 300000 }, () => {
  it("vercel.json holds wasm-unsafe-eval if and only if the search fails without it", async () => {
    const config = committed();
    const without = variant((c) => { for (const rule of c.headers) for (const header of rule.headers) header.value = header.value.replace(" 'wasm-unsafe-eval'", ''); });
    const withFile = await outcome(COMMITTED);
    assert.equal(scriptFailure(withFile), false, `the committed file: the search works (${JSON.stringify(withFile)})`);
    const withoutRun = await outcome(without);
    const holds = cspValues(config).some((value) => value.includes("'wasm-unsafe-eval'"));
    assert.equal(holds, scriptFailure(withoutRun), `the file holds 'wasm-unsafe-eval' exactly when the run without it fails (run without: ${JSON.stringify(withoutRun)})`);
    if (holds) assert.ok(cspValues(config).every((value) => value.includes("script-src 'self' 'wasm-unsafe-eval';")), "every CSP value of the file holds it");
    else assert.ok(!readFileSync(COMMITTED, 'utf8').includes('wasm-unsafe-eval'), 'no CSP value of the file holds it');
  });

  it('docs-only style-src rule exists if and only if the component violates style-src', async () => {
    const config = committed();
    const rules = config.headers.filter((rule) => DOCS_RULES.includes(rule.source));
    const styleViolations = (run) => run.violations.filter((line) => line.startsWith('style-src'));
    const withFile = await outcome(COMMITTED);
    assert.equal(withFile.found, true, 'the committed file: the search finds a page');
    if (rules.length === 0) {
      assert.deepEqual(styleViolations(withFile), [], 'no docs-only rule exists and the component raises no style-src violation');
      assert.ok(cspValues(config).every((value) => value.includes("style-src 'self';")), "every CSP value keeps style-src 'self'");
      return;
    }
    assert.deepEqual(rules.map((rule) => rule.source), DOCS_RULES, 'both docs rules exist, after the all-paths rule');
    assert.ok(config.headers.findIndex((rule) => rule.source === '/(.*)') < config.headers.findIndex((rule) => rule.source === DOCS_RULES[0]), 'the docs rules come after the all-paths rule');
    for (const rule of rules) assert.ok(rule.headers.some((header) => header.key === 'Content-Security-Policy' && header.value.includes("style-src 'self' 'unsafe-inline';")), `${rule.source} relaxes style-src`);
    const bare = variant((c) => { c.headers = c.headers.filter((rule) => !DOCS_RULES.includes(rule.source)); });
    assert.ok(styleViolations(await outcome(bare)).length >= 1, 'without the docs rules the component violates style-src');
    assert.deepEqual(styleViolations(withFile), [], 'with the docs rules there is no style-src violation');
  });
});
