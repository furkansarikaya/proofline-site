// Browser checks of the site header and of the get-started and contact pages (GH-52, TASK-061): run only by `npm run test:browser`, never by `node --test` discovery (ADR 0009).
// The `before` hook fetches the pinned documents, builds the real site into a folder of its own under .cache (not dist/, not the shared .tmp folder) and serves it; Chromium of the
// Playwright library measures the pages with the web fonts loaded. The built site registers all six menu pairs, so its pages are the six-entry pages. No sleep: every value is read
// from layout and computed styles.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import YAML from 'yaml';
import { startServer } from '../../scripts/serve-dist.mjs';
import { EMAIL_ADDRESS } from '../../src/lib/contact.ts';
import { ENV_KEYS } from '../../src/lib/indexing.ts';
import { MENU } from '../../src/lib/nav.ts';
import { removeTempDirs, sweepStale } from '../temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
sweepStale();

const HEIGHT = 900;
const HEADER_PAGES = [['en', '/'], ['tr', '/tr/'], ['en', '/contact/'], ['tr', '/tr/iletisim/']];
const HEADER_WIDTHS = [821, 900, 1000, 1100];
const GET_STARTED = [['en', '/get-started/'], ['tr', '/tr/baslarken/']];
const CONTACT = [['en', '/contact/', 'src/content/pages/en/contact.md'], ['tr', '/tr/iletisim/', 'src/content/pages/tr/iletisim.md']];

let parent = '';
let outDir = '';
let buildStatus = -1;
let buildOutput = '';
let site;
let browser;

before(async () => {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  const fetched = spawnSync(process.execPath, [join(root, 'scripts', 'sync.mjs'), 'fetch'], { cwd: root, encoding: 'utf8', env, timeout: 120000 });
  mkdirSync(join(root, '.cache'), { recursive: true });
  parent = mkdtempSync(join(root, '.cache', 'proofline-pages-browser-'));
  outDir = join(parent, 'dist');
  const built = fetched.status === 0
    ? spawnSync(process.execPath, [join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build', '--outDir', outDir], { cwd: root, encoding: 'utf8', env, timeout: 120000 })
    : fetched;
  buildStatus = built.status;
  buildOutput = `${fetched.stdout ?? ''}${fetched.stderr ?? ''}${built.stdout ?? ''}${built.stderr ?? ''}`;
  if (buildStatus === 0) site = await startServer({ root: outDir });
  browser = await chromium.launch();
}, { timeout: 240000 });

after(async () => {
  try {
    await browser?.close();
    await site?.close();
  } finally {
    if (parent !== '') rmSync(parent, { recursive: true, force: true });
    removeTempDirs();
  }
});

/** Open a built page in a fresh context with the web fonts loaded, run `fn(page)` and always close the context. */
async function withPage({ address, width }, fn) {
  assert.equal(buildStatus, 0, `the private build exits 0: ${buildOutput.slice(-400)}`);
  const context = await browser.newContext({ viewport: { width, height: HEIGHT }, colorScheme: 'light', reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    const response = await page.goto(`${site.url}${address}`);
    assert.equal(response?.status(), 200, `${address} answers 200`);
    await page.evaluate(() => document.fonts.ready);
    return await fn(page);
  } finally {
    await context.close();
  }
}

describe('site header, get-started and contact pages in Chromium', { timeout: 180000 }, () => {
  it('the site header with six menu entries fits at 821, 900, 1000 and 1100 pixels in English and Turkish', async () => {
    for (const [lang, address] of HEADER_PAGES) {
      for (const width of HEADER_WIDTHS) {
        const label = `${address} at ${width} px`;
        const m = await withPage({ address, width }, (page) => page.evaluate(() => {
          const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
          return {
            page: document.documentElement.scrollWidth,
            window: window.innerWidth,
            brand: rect(document.querySelector('header .brand')),
            links: [...document.querySelectorAll('header nav a')].map((a) => {
              // The lines a label is set on: the distinct tops of the rectangles of its text.
              const range = document.createRange();
              range.selectNodeContents(a);
              return { text: a.textContent.trim(), lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, ...rect(a) };
            }),
            controls: [...document.querySelectorAll('header .tools .tool')].map(rect),
          };
        }));
        assert.equal(m.links.length, 6, `${label}: six menu links`);
        assert.deepEqual(m.links.map((link) => link.text), MENU.map((entry) => entry.label[lang]), `${label}: the labels read as in src/lib/nav.ts`);
        assert.equal(m.controls.length, 3, `${label}: three header controls`);
        assert.ok(m.page <= m.window, `${label}: the page does not scroll sideways (${m.page} in ${m.window})`);
        for (const link of m.links) assert.equal(link.lines, 1, `${label}: the label "${link.text}" stays on one line`);
        for (const link of m.links) assert.ok(link.width >= 44 && link.height >= 44, `${label}: the link "${link.text}" is at least 44 by 44 px (${link.width} by ${link.height})`);
        const boxes = [{ name: 'brand', ...m.brand }, ...m.links.map((link) => ({ name: link.text, ...link })), ...m.controls.map((box, i) => ({ name: `control ${i + 1}`, ...box }))];
        for (let i = 0; i < boxes.length; i += 1) {
          for (let j = i + 1; j < boxes.length; j += 1) {
            const a = boxes[i];
            const b = boxes[j];
            const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            assert.ok(across <= 0.5 || down <= 0.5, `${label}: "${a.name}" and "${b.name}" do not overlap (${across.toFixed(1)} across, ${down.toFixed(1)} down)`);
          }
        }
      }
    }
  });

  it('get-started paragraphs measure 33 times their font size at 1440 pixels', async () => {
    for (const [lang, address] of GET_STARTED) {
      const found = await withPage({ address, width: 1440 }, (page) => page.evaluate(() => [...document.querySelectorAll('.gs-p, .gs-measured')].map((el) => {
        const style = getComputedStyle(el);
        return { cls: el.className, maxWidth: style.maxWidth, fontSize: parseFloat(style.fontSize) };
      })));
      assert.ok(found.length > 0, `${lang}: the page holds .gs-p or .gs-measured elements`);
      for (const el of found) {
        const maxWidth = parseFloat(el.maxWidth);
        assert.ok(Math.abs(maxWidth - 33 * el.fontSize) <= 1, `${lang} .${el.cls}: max-width ${el.maxWidth} is 33 times its font size ${el.fontSize}px`);
      }
    }
  });

  it('a ct-link with an inline child keeps the space and the contact links keep their texts at 1440 and 390 pixels', async () => {
    for (const [lang, address, file] of CONTACT) {
      const content = YAML.parse(/^---\n([\s\S]*?)\n---\n/.exec(readFileSync(join(root, file), 'utf8'))[1]);
      for (const width of [1440, 390]) {
        const label = `${address} at ${width} px`;
        const m = await withPage({ address, width }, (page) => page.evaluate(() => {
          const host = document.createElement('p');
          host.innerHTML = '<a class="ct-link" id="fixture-link" href="#"><em>Proof</em> sayfasında oku</a>';
          document.querySelector('main').append(host);
          const fixture = document.getElementById('fixture-link');
          const r = fixture.getBoundingClientRect();
          return {
            text: fixture.innerText,
            width: r.width,
            height: r.height,
            rows: [...document.querySelectorAll('main .ct-row')].map((row) => ({
              link: row.querySelector('.ct-link').textContent,
              label: row.querySelector('.ct-label')?.textContent ?? null,
              height: row.querySelector('.ct-link').getBoundingClientRect().height,
            })),
          };
        }));
        assert.equal(m.text, 'Proof sayfasında oku', `${label}: the space after the inline element stays`);
        assert.ok(m.width >= 44 && m.height >= 44, `${label}: the fixture link is at least 44 by 44 px (${m.width} by ${m.height})`);
        assert.equal(m.rows.length, 4, `${label}: four contact rows`);
        assert.deepEqual(m.rows.slice(0, 3).map((row) => row.link), [content.links.github, content.links.linkedin, content.links.medium], `${label}: the link texts are the ones of the content file`);
        assert.equal(m.rows[3].label, content.links.email, `${label}: the e-mail row word is the one of the content file`);
        assert.equal(m.rows[3].link, EMAIL_ADDRESS, `${label}: the e-mail link shows the address`);
        for (const row of m.rows) assert.ok(row.height >= 44, `${label}: the link "${row.link}" is at least 44 px high (${row.height})`);
      }
    }
  });
});
