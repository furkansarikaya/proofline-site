// Node tests for the synced pages (TASK-052, AC-1 to AC-3): the route list of the lock, the skills index, the built pages and their head, provenance and safety.
// The unit tests read the fixture archive tests/fixtures/synced/archive.json; the integration tests build the real site from the committed lock and pin
// (after `node scripts/sync.mjs fetch`) and one fixture site, each into a folder of its own.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import YAML from 'yaml';
import { ENV_KEYS } from '../src/lib/indexing.ts';
import { loadSyncedSite, skillsIndex, syncedRoutes } from '../src/lib/synced.ts';
import { blobId, buildLock, listing, serializeLock, treeText } from '../scripts/lib/lock.mjs';
import { loadLinkMap, siteAddress } from '../scripts/lib/linkmap.mjs';
import { roleWords, ruleLine } from '../src/lib/skill-meta.ts';
import { transformDocument } from '../scripts/lib/transform.mjs';
import { makeTempDir } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const archive = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'synced', 'archive.json'), 'utf8'));
// The fixture pages are a few words long, and the meta description of a page is derived from its text (ADR 0014: 120 to 160 characters, a page with too little text fails the build), so each
// page of the fixture gets one more paragraph here, before the lock is built; the Turkish guides get a Turkish one after their blob ids are filled in.
const PAD = { en: 'This fixture page has one more paragraph, so that the description of the page can be derived from whole sentences of its own text.', tr: 'Bu örnek sayfada bir paragraf daha var; sayfanın açıklaması kendi cümlelerinden çıkarılabilsin diye eklendi ve yeterince uzundur.' };
const PAGE_FILE = /^(docs\/.*|skills\/[^/]+\/SKILL)\.md$/;
const padded = (files) => Object.fromEntries(Object.entries(files).map(([path, text]) => [path, PAGE_FILE.test(path) ? `${text.trimEnd()}\n\n${PAD.en}\n` : text]));
const padTr = (text) => `${text.trimEnd()}\n\n${PAD.tr}\n`;

const lock = JSON.parse(readFileSync(join(root, 'sync', 'lock.json'), 'utf8'));
const pin = JSON.parse(readFileSync(join(root, 'sync', 'pin.json'), 'utf8'));
const BRAND = 'proofline: a deterministic engineering team for Claude Code and Codex';
const ASTRO = join(root, 'node_modules', 'astro', 'bin', 'astro.mjs');

// ---- helpers: a project folder from the fixture archive, a build, the real cache -----------------------------------------------------------------------

const pagePaths = lock.files.filter((file) => file.role === 'page').map((file) => file.path);
const englishPages = pagePaths.filter((path) => !path.startsWith('docs/guides/tr/'));
const sourceOf = (path) => readFileSync(join(root, '.cache', 'sync', pin.commit, ...path.split('/')), 'utf8');
const walk = (dir, prefix = '') => readdirSync(join(dir, prefix), { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? walk(dir, prefix === '' ? entry.name : `${prefix}/${entry.name}`) : [prefix === '' ? entry.name : `${prefix}/${entry.name}`]))
  .sort();
const htmlOf = (dist, address) => {
  const file = join(dist, ...address.split('/').filter(Boolean), 'index.html');
  assert.ok(existsSync(file), `${address} is built`);
  return load(readFileSync(file, 'utf8'));
};

/** The files of the fixture archive with the Turkish guides filled in (the blob placeholders become the blob ids of the English files). */
function fixtureFiles({ daily = 'fresh', extra = {} } = {}) {
  const files = padded({ ...archive.files, ...extra });
  const fill = (text) => text.replace(/\{\{blob:([^}]+)\}\}/g, (_, path) => blobId(Buffer.from(files[path])));
  files['docs/guides/tr/gunluk-kullanim.md'] = padTr(fill(archive.turkish.daily[daily]));
  files['docs/guides/tr/prompt-katalogu.md'] = padTr(fill(archive.turkish.prompt));
  return files;
}

/** A node_modules folder of the project that links each package of the repository's one but holds its own `.astro` cache folder, so two builds never write the same cache. */
function linkModules(dir) {
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  for (const name of readdirSync(join(root, 'node_modules'))) {
    if (!name.startsWith('.')) symlinkSync(join(root, 'node_modules', name), join(dir, 'node_modules', name));
  }
}

const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** Writes pin, lock and cache of `files` under `dir`, as `node scripts/sync.mjs fetch` leaves them. */
function writeArchive(dir, files, tag = archive.tag) {
  const entries = Object.entries(files).map(([path, text]) => ({ path, type: 'blob', data: Buffer.from(text) }));
  put(join(dir, 'sync', 'pin.json'), `${JSON.stringify({ commit: archive.commit, tag })}\n`);
  put(join(dir, 'sync', 'lock.json'), serializeLock(buildLock(archive.commit, entries)));
  put(join(dir, '.cache', 'sync', archive.commit, 'listing.tsv'), treeText(listing(entries)));
  for (const [path, text] of Object.entries(files)) put(join(dir, '.cache', 'sync', archive.commit, ...path.split('/')), text);
}

/** A project folder that builds only the synced pages and the endpoints: the source of the site without its own pages, the scripts, the config and the archive. */
function fixtureProject(files) {
  const dir = makeTempDir('proofline-site-synced-');
  cpSync(join(root, 'src'), join(dir, 'src'), { recursive: true });
  cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
  cpSync(join(root, 'public'), join(dir, 'public'), { recursive: true }); // the preview images read their fonts from public/fonts (T-1)
  for (const name of ['astro.config.mjs', 'package.json']) cpSync(join(root, name), join(dir, name));
  linkModules(dir);
  for (const name of readdirSync(join(dir, 'src', 'pages'))) {
    if (!['robots.txt.ts', 'sitemap.xml.ts', 'llms.txt.ts'].includes(name)) rmSync(join(dir, 'src', 'pages', name), { recursive: true, force: true });
  }
  writeArchive(dir, files);
  return dir;
}

const scrubbed = () => {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  return env;
};

/** `astro build` in `cwd` into a new output folder. */
function build(cwd) {
  const out = join(makeTempDir('proofline-site-'), 'dist');
  const run = spawnSync(process.execPath, [ASTRO, 'build', '--outDir', out], { cwd, env: scrubbed(), encoding: 'utf8', timeout: 600000 });
  return { status: run.status, output: `${run.stdout ?? ''}\n${run.stderr ?? ''}`, out };
}

const fetched = () => {
  const run = spawnSync(process.execPath, [join(root, 'scripts', 'sync.mjs'), 'fetch'], { cwd: root, env: scrubbed(), encoding: 'utf8', timeout: 180000 });
  assert.equal(run.status, 0, `the fetch of the pinned documents exits 0: ${(run.stdout ?? '') + (run.stderr ?? '')}`.slice(-400));
};

/** A project folder of the real site: the source, the committed pin and lock and the primed cache. It gets its own `.astro` folder, so a build here never races with a build of another test file. */
function realProject() {
  const dir = makeTempDir('proofline-site-synced-');
  for (const name of ['src', 'scripts', 'sync', 'public']) cpSync(join(root, name), join(dir, name), { recursive: true });
  for (const name of ['astro.config.mjs', 'package.json']) cpSync(join(root, name), join(dir, name));
  linkModules(dir);
  symlinkSync(join(root, '.cache'), join(dir, '.cache'));
  return dir;
}

let realBuild = null;
/** The real site from the committed lock and pin, built once. */
function real() {
  if (realBuild === null) {
    fetched();
    realBuild = build(realProject());
  }
  assert.equal(realBuild.status, 0, `the real build exits 0: ${realBuild.output.slice(-600)}`);
  return realBuild;
}

// ---- AC-1: routes and the skills index --------------------------------------------------------------------------------------------------------------

/** A lock object of the fixture: only the paths matter to the route list; the roles follow the synced set (outside files are listed as inputs). */
const lockOf = (paths) => ({ commit: archive.commit, files: paths.map((path) => ({ path, role: siteAddress(path) === null ? 'input' : 'page', blob: '0'.repeat(40), sha256: '0'.repeat(64) })), tree_sha256: '0'.repeat(64) });

describe('synced routes', () => {
  it('routes follow the address table and the lock', () => {
    assert.deepEqual(syncedRoutes(lockOf(archive.routeLocks.first)), [
      '/docs/concepts/gates/',
      '/docs/concepts/workflow/',
      '/docs/guides/daily-use/',
      '/docs/guides/prompt-catalogue/',
      '/docs/limits/',
      '/docs/proof/',
      '/docs/skills/api-design/',
      '/docs/skills/qa-plan/',
      '/docs/skills/tdd-proof/',
      '/tr/docs/guides/gunluk-kullanim/',
    ], 'two guides, one Turkish guide, two concepts, proof, limits and three skills; nothing for the files outside the six globs');

    const second = syncedRoutes(lockOf(archive.routeLocks.second));
    assert.equal(second.filter((route) => route.startsWith('/docs/concepts/')).length, 4, 'four concept routes');
    assert.equal(second.filter((route) => route.startsWith('/docs/skills/')).length, 1, 'one skill route');
    assert.equal(second.length, 5, 'and nothing else: the count follows the lock');

    const reversed = lockOf([...archive.routeLocks.first].reverse());
    assert.deepEqual(syncedRoutes(reversed), syncedRoutes(lockOf(archive.routeLocks.first)), 'the routes are sorted, whatever the order of the lock');
    assert.deepEqual(syncedRoutes(lockOf(['README.md', 'docs/decisions.md'])), [], 'a lock without a synced document has no route');
  });

  it('skills index lists every skill sorted by name', () => {
    const dir = makeTempDir('proofline-site-synced-');
    writeArchive(dir, fixtureFiles());
    const site = loadSyncedSite(dir, { register: false, warn: () => {} });
    assert.deepEqual(skillsIndex(site), [
      { name: 'api-design', description: 'Designs the contract of an interface before anyone implements it.', address: '/docs/skills/api-design/' },
      { name: 'qa-plan', description: 'Writes the QA plan of a task before the code, one scenario for each criterion.', address: '/docs/skills/qa-plan/' },
      { name: 'tdd-proof', description: 'Implements a change test-first with recorded proof of the red and the green run.', address: '/docs/skills/tdd-proof/' },
    ]);

    // the committed lock: one entry for each skill, sorted by name, with the frontmatter description
    fetched();
    const skills = pagePaths.filter((path) => /^skills\/[^/]+\/SKILL\.md$/.test(path)).map((path) => path.split('/')[1]).sort();
    const index = skillsIndex();
    assert.deepEqual(index.map((entry) => entry.name), skills);
    for (const entry of index) {
      const text = sourceOf(`skills/${entry.name}/SKILL.md`);
      const frontmatter = YAML.parse(text.slice(4, text.indexOf('\n---', 4)));
      assert.equal(entry.description, frontmatter.description, `${entry.name}: the description is the frontmatter description`);
      assert.equal(entry.address, `/docs/skills/${entry.name}/`);
      assert.deepEqual(Object.keys(entry), ['name', 'description', 'address']);
    }
  });

  it('the built site holds as many pages as the lock', { timeout: 900000 }, () => {
    const { out } = real();
    const names = (dir) => (existsSync(join(out, dir)) ? readdirSync(join(out, dir), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort() : []);
    const fromLock = (pattern, pick) => pagePaths.filter((path) => pattern.test(path)).map(pick).sort();
    assert.deepEqual(names('docs/skills'), fromLock(/^skills\/[^/]+\/SKILL\.md$/, (path) => path.split('/')[1]), 'one page for each skill of the lock');
    assert.deepEqual(names('docs/concepts'), fromLock(/^docs\/concepts\/[^/]+\.md$/, (path) => path.split('/')[2].slice(0, -3)), 'one page for each concept of the lock');
    assert.deepEqual(names('docs/guides'), fromLock(/^docs\/guides\/[^/]+\.md$/, (path) => path.split('/')[2].slice(0, -3)), 'one page for each English guide of the lock');
    for (const dir of ['docs/skills', 'docs/concepts', 'docs/guides']) assert.ok(names(dir).length > 0, `${dir} holds pages`);
    for (const page of ['docs/proof/index.html', 'docs/limits/index.html']) assert.ok(existsSync(join(out, page)), `${page} is built`);
    assert.deepEqual(names('docs'), ['concepts', 'guides', 'limits', 'proof', 'skills'], 'no other folder under docs: no decisions, no adr, no index');
    assert.ok(existsSync(join(out, 'docs', 'index.html')) && !existsSync(join(out, 'docs', 'guides', 'index.html')) && !existsSync(join(out, 'docs', 'concepts', 'index.html')), 'the docs home (TASK-054) is the one index page; no guides index and no concepts index');
    for (const name of names('docs/skills')) {
      assert.deepEqual(readdirSync(join(out, 'docs', 'skills', name)), ['index.html'], `${name}: the page folder holds only its page, no references or assets`);
      assert.ok(!name.endsWith('-decisions'), `${name} is not a decisions page`);
    }

    // no source file of the task types the numbers of the candidate pin as counts
    const sources = ['src/lib/synced.ts', 'scripts/lib/markdown-copy.mjs', 'src/routes/synced-page.astro', 'src/routes/guide-page.astro', 'src/routes/markdown-copy.ts', 'src/pages/llms.txt.ts',
      'src/components/SyncedPage.astro', 'src/components/StaleNotice.astro', 'src/styles/docs-synced.css'];
    for (const file of sources) {
      const text = readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      assert.doesNotMatch(text, /(?<![\w.#-])(?:28|13|5)(?![\w.-])/, `${file} types none of the numbers 28, 13 and 5`);
    }
  });
});

// ---- AC-2: head and provenance --------------------------------------------------------------------------------------------------------------------------

/** The page of the tdd-proof skill of a build. */
const $tdd = (out) => htmlOf(out, '/docs/skills/tdd-proof/');

/** The first paragraph of a Markdown source as plain text, found without a Markdown parser (a routine independent of the transform): the first block of lines after the
 *  frontmatter and the comments that is no heading, list, table, quote, rule, html, definition, indented code or fence; links, images and the marks of emphasis and code removed. */
function firstParagraphText(text) {
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replace(/<!--[\s\S]*?-->/g, '');
  for (const block of body.split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const first = lines[0];
    if (lines.some((line) => /^\s*(```|~~~)/.test(line)) || first.trim() === '') continue;
    if (/^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||<|\[[^\]]+\]:|\s{4})/.test(first) || /^[-*_]{3,}\s*$/.test(first)) continue;
    return block.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim();
  }
  return null;
}

/** The text of the first heading of a source document. */
const h1Of = (path) => transformDocument(path, sourceOf(path)).headings.find((heading) => heading.depth === 1).text;

describe('synced pages', () => {
  it('synced pages carry the H1, title, description and provenance', { timeout: 900000 }, () => {
    const { out } = real();
    const guidePairs = new Set(englishPages.filter((path) => /^docs\/guides\/[^/]+\.md$/.test(path)).filter((path) => pagePaths.some((tr) => tr.startsWith('docs/guides/tr/') && sourceOf(tr).includes(`translated-from: ${path};`))));
    assert.equal(guidePairs.size, 2, 'both Turkish headers name an English guide');
    assert.ok(englishPages.length > 0);
    for (const path of englishPages) {
      const address = siteAddress(path);
      const $ = htmlOf(out, address);
      const h1 = h1Of(path);
      assert.equal($('h1').length, 1, `${address}: one h1`);
      assert.equal($('h1').text(), h1, `${address}: the h1 is the document H1`);
      assert.equal($('title').text(), `${h1} | ${BRAND}`, `${address}: the title`);
      assert.equal($('meta[property="og:title"]').attr('content'), `${h1} · proofline`, `${address}: og:title is the title and the name`);
      const description = $('meta[name="description"]').attr('content');
      assert.ok(Array.from(description).length >= 120 && Array.from(description).length <= 160, `${address}: the description is ${Array.from(description).length} characters`);
      assert.ok(!description.endsWith(` ${BRAND}.`) && /[.!?]$/.test(description) && !description.includes('…'), `${address}: the description has no brand suffix, ends in a full stop and holds no ellipsis`);
      assert.equal($('meta[property="og:description"]').attr('content'), description, `${address}: og:description equals the description`);
      assert.equal($('meta[name="twitter:description"]').attr('content'), description, `${address}: twitter:description equals the description`);
      if (path.startsWith('skills/')) {
        const text = sourceOf(path);
        const lead = YAML.parse(text.slice(4, text.indexOf('\n---', 4))).description.replace(/\s+/g, ' ').trim();
        assert.ok(description.startsWith(lead.slice(0, 40)), `${address}: a skill page leads with its frontmatter description`);
      } else {
        // Any other page leads with the first paragraph of its own source as plain text, read here without the transform.
        const expected = firstParagraphText(sourceOf(path));
        assert.ok(expected !== null && expected.length >= 40, `${address}: the source has a first paragraph of at least 40 characters`);
        assert.ok(description.startsWith(expected.slice(0, 40)), `${address}: the description leads with "${expected.slice(0, 40)}", it reads "${description.slice(0, 60)}"`);
      }
      assert.equal($('html').attr('lang'), 'en', `${address}: lang en`);
      assert.equal($('link[hreflang]').length, guidePairs.has(path) ? 3 : 0, `${address}: hreflang only on the guide pages that have a pair`);
      assert.equal($('h1').next().text(), `Taken from proofline ${pin.tag}`, `${address}: the provenance sentence sits under the h1`);
      const html = $.html();
      for (const file of lock.files) assert.ok(!html.includes(file.blob), `${address}: no blob id`);
    }
    assert.equal($tdd(out)('h1').text(), 'tdd-proof', 'the H1 of the tdd-proof skill is its name');
    assert.equal($tdd(out)('title').text(), `tdd-proof | ${BRAND}`);

    // a pin without a tag names the first 7 characters of the commit (TASK-053, AC-7)
    const dir = realProject();
    put(join(dir, 'sync', 'pin.json'), `${JSON.stringify({ commit: pin.commit, tag: null })}\n`);
    assert.ok(pin.commit.startsWith('b6d7f0f'), 'the candidate pin starts with b6d7f0f');
    const untagged = build(dir);
    assert.equal(untagged.status, 0, `the build with a null tag exits 0: ${untagged.output.slice(-600)}`);
    for (const path of englishPages) {
      assert.equal(htmlOf(untagged.out, siteAddress(path))('h1').next().text(), 'Taken from proofline b6d7f0f',`${siteAddress(path)}: the short commit stands in for the tag`);
    }
  });

  it('synced pages hold no active content and links go through the link map', { timeout: 900000 }, () => {
    const { out } = real();
    const map = loadLinkMap(join(root, 'sync', 'pin.json'), join(root, 'sync', 'lock.json'), join(root, '.cache', 'sync'), { warn: () => {} });
    let placeholders = 0;
    for (const path of pagePaths) {
      const address = siteAddress(path);
      const $ = htmlOf(out, address);
      assert.equal($('main script, main iframe, main object, main embed, main style').length, 0, `${address}: no active element in the text`);
      const attributes = $('main *').toArray().flatMap((el) => Object.keys(el.attribs));
      assert.deepEqual(attributes.filter((name) => name.toLowerCase().startsWith('on')), [], `${address}: no on* attribute`);
      for (const value of $('[href], [src]').toArray().flatMap((el) => [el.attribs.href, el.attribs.src]).filter((v) => v !== undefined)) {
        assert.doesNotMatch(value.replace(/[\u0000- ]/g, ''), /^javascript:/i, `${address}: no javascript: address`);
      }
      // every placeholder written as a word in angle brackets outside code shows as text
      const source = sourceOf(path).replace(/^---[\s\S]*?\n---\n/, '').replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '').replace(/`[^`\n]*`/g, '').replace(/<!--[\s\S]*?-->/g, '');
      const text = $('main').text();
      for (const match of source.matchAll(/<([A-Za-z][A-Za-z0-9_-]*)>/g)) {
        placeholders++;
        assert.ok(text.includes(match[0]), `${address}: the placeholder ${match[0]} is visible text`);
      }
      // the links of the text are the addresses the link map returns
      // a skill page (TASK-054) shows its rule line and its Role sentence in the head, so their links are not links of the text
      const transformed = transformDocument(path, sourceOf(path), { rewrite: map.rewrite }).html;
      const expected = load(/^skills\/[^/]+\/SKILL\.md$/.test(path) ? roleWords(ruleLine(transformed).html).html : transformed)('a').toArray().map((a) => a.attribs.href);
      // the heading anchors of the docs layout (a.h-a, TASK-053) are links to the page itself and not links of the document
      assert.deepEqual($('article.synced a').toArray().filter((a) => !$(a).closest('[role="note"]').length && !$(a).hasClass('h-a')).map((a) => a.attribs.href), expected, `${address}: the links come from the link map`);
    }
    assert.ok(placeholders > 0, 'the pinned documents hold at least one placeholder, so the check ran');
    assert.equal(map.finish(), undefined);

    // a fixture document with raw script, iframe, event attribute and javascript: link shows all of it as text
    const dir = fixtureProject(fixtureFiles());
    const fixture = build(dir);
    assert.equal(fixture.status, 0, `the fixture build exits 0: ${fixture.output.slice(-600)}`);
    const $ = htmlOf(fixture.out, '/docs/guides/hostile/');
    assert.equal($('main script, main iframe, main object, main embed, main style, main img').length, 0, 'no active element from the hostile source');
    assert.equal($('main *').toArray().flatMap((el) => Object.keys(el.attribs)).filter((name) => name.startsWith('on')).length, 0, 'no on* attribute');
    assert.equal($('main a[href^="javascript:"]').length, 0, 'no javascript: link');
    const text = $('main').text();
    for (const shown of ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<placeholder>', '<iframe src="x"></iframe>']) assert.ok(text.includes(shown), `${shown} is visible text`);
    assert.deepEqual($('article.synced a').toArray().map((a) => a.attribs.href), ['/docs/guides/daily-use/'], 'the one safe link of the hostile document goes through the link map');
  });
});
