// Node tests for the Turkish guides (TASK-052, AC-5 and AC-6): the title and provenance of the real pages, the stale note and its warning, the two errors that stop
// the build, the guide pairs read from the headers and the stable output. The fixture sites are built from tests/fixtures/synced/archive.json.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { ENV_KEYS } from '../src/lib/indexing.ts';
import { ORIGIN } from '../src/lib/meta.ts';
import { PAIRS, alternates, index, registerGuidePairs, switcherTarget } from '../src/lib/translations.ts';
import { loadSyncedSite, syncedSite } from '../src/lib/synced.ts';
import { hashTree } from '../scripts/check-dist.mjs';
import { blobId, buildLock, listing, serializeLock, treeText } from '../scripts/lib/lock.mjs';
import { siteAddress } from '../scripts/lib/linkmap.mjs';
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
const ASTRO = join(root, 'node_modules', 'astro', 'bin', 'astro.mjs');
const BRAND_TR = 'proofline: Claude Code ve Codex için deterministik bir mühendislik ekibi';
const NOTE = 'Bu çeviriden sonra İngilizce sayfa değişti, bu yüzden bu sayfa güncel olmayabilir. İngilizce metin esastır: Daily use.';

const sourceOf = (path) => readFileSync(join(root, '.cache', 'sync', pin.commit, ...path.split('/')), 'utf8');
const turkishPaths = lock.files.map((file) => file.path).filter((path) => /^docs\/guides\/tr\/[^/]+\.md$/.test(path));
const htmlOf = (dist, address) => {
  const file = join(dist, ...address.split('/').filter(Boolean), 'index.html');
  assert.ok(existsSync(file), `${address} is built`);
  return load(readFileSync(file, 'utf8'));
};
const walk = (dir, prefix = '') => (existsSync(join(dir, prefix))
  ? readdirSync(join(dir, prefix), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? walk(dir, prefix === '' ? entry.name : `${prefix}/${entry.name}`) : [prefix === '' ? entry.name : `${prefix}/${entry.name}`]))
    .sort()
  : []);
const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const collapse = (text) => text.replace(/\s+/g, ' ').trim();

/** A node_modules folder of the project that links each package of the repository's one but holds its own `.astro` cache folder, so two builds never write the same cache. */
function linkModules(dir) {
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  for (const name of readdirSync(join(root, 'node_modules'))) {
    if (!name.startsWith('.')) symlinkSync(join(root, 'node_modules', name), join(dir, 'node_modules', name));
  }
}

/** The pair of a real Turkish guide, read from its header. */
function pairOf(path) {
  const { translatedFrom } = transformDocument(path, sourceOf(path));
  return { en: siteAddress(translatedFrom.source), tr: siteAddress(path), source: translatedFrom.source };
}

// ---- helpers: fixture archives, builds ----------------------------------------------------------------------------------------------------------------

function fixtureFiles(daily) {
  const files = padded({ ...archive.files });
  const fill = (text) => text.replace(/\{\{blob:([^}]+)\}\}/g, (_, path) => blobId(Buffer.from(files[path])));
  files['docs/guides/tr/gunluk-kullanim.md'] = padTr(fill(archive.turkish.daily[daily]));
  files['docs/guides/tr/prompt-katalogu.md'] = padTr(fill(archive.turkish.prompt));
  return files;
}

/** A project folder that builds the synced pages and the endpoints of `files` only. */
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
  const entries = Object.entries(files).map(([path, text]) => ({ path, type: 'blob', data: Buffer.from(text) }));
  put(join(dir, 'sync', 'pin.json'), `${JSON.stringify({ commit: archive.commit, tag: archive.tag })}\n`);
  put(join(dir, 'sync', 'lock.json'), serializeLock(buildLock(archive.commit, entries)));
  put(join(dir, '.cache', 'sync', archive.commit, 'listing.tsv'), treeText(listing(entries)));
  for (const [path, text] of Object.entries(files)) put(join(dir, '.cache', 'sync', archive.commit, ...path.split('/')), text);
  return dir;
}

const scrubbed = () => {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  return env;
};

function build(cwd) {
  const out = join(makeTempDir('proofline-site-'), 'dist');
  const run = spawnSync(process.execPath, [ASTRO, 'build', '--outDir', out], { cwd, env: scrubbed(), encoding: 'utf8', timeout: 600000 });
  return { status: run.status, output: `${run.stdout ?? ''}\n${run.stderr ?? ''}`, out };
}

const fixtureBuilds = new Map();
/** One fixture site for each variant of the first Turkish guide, built once. */
function fixture(variant) {
  if (!fixtureBuilds.has(variant)) fixtureBuilds.set(variant, build(fixtureProject(fixtureFiles(variant))));
  return fixtureBuilds.get(variant);
}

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
const fetched = () => {
  const run = spawnSync(process.execPath, [join(root, 'scripts', 'sync.mjs'), 'fetch'], { cwd: root, env: scrubbed(), encoding: 'utf8', timeout: 180000 });
  assert.equal(run.status, 0, `the fetch of the pinned documents exits 0: ${(run.stdout ?? '') + (run.stderr ?? '')}`.slice(-400));
};
/** The real site from the committed lock and pin, built once. */
function real() {
  if (realBuild === null) {
    fetched();
    realBuild = build(realProject());
  }
  assert.equal(realBuild.status, 0, `the real build exits 0: ${realBuild.output.slice(-600)}`);
  return realBuild;
}

const warningLines = (result) => result.output.split('\n').filter((line) => line.includes('[proofline] warning:'));

// ---- AC-5 -----------------------------------------------------------------------------------------------------------------------------------------------

describe('Turkish guides', () => {
  it('Turkish guide pages carry the Turkish title, provenance and no header line', { timeout: 900000 }, () => {
    const { out } = real();
    assert.equal(turkishPaths.length, 2, 'the lock holds the two Turkish guides');
    for (const path of turkishPaths) {
      const address = siteAddress(path);
      const $ = htmlOf(out, address);
      const h1 = transformDocument(path, sourceOf(path)).headings.find((heading) => heading.depth === 1).text;
      assert.equal($('html').attr('lang'), 'tr', `${address}: lang tr`);
      assert.equal($('title').text(), `${h1} | ${BRAND_TR}`, `${address}: the Turkish title`);
      assert.equal($('h1').length, 1, `${address}: one h1`);
      assert.equal($('h1').next().text(), `proofline ${pin.tag} sürümünden alındı`, `${address}: the Turkish provenance sentence`);
      // The guide's own prose may name the header; the header line itself (the comment with the source and the blob id) is nowhere in the page.
      const { translatedFrom } = transformDocument(path, sourceOf(path));
      assert.ok(!/translated-from:\s*docs\//.test($.html()) && !$.html().includes(translatedFrom.blob) && !$.html().includes('<!--'), `${address}: the header line is nowhere in the page`);
      assert.equal($('[role="note"]').length, 0, `${address}: at the candidate pin the guide is fresh, so it has no note`);
      // The first paragraph of a Turkish guide is the notice that names its English source and the header line; the meta description is made from the text after it (ADR 0014 point 6).
      const description = $('meta[name="description"]').attr('content') ?? '';
      assert.ok(description.length > 0 && !description.includes('translated-from') && !description.includes('.md'), `${address}: the description is not the translation notice: ${description}`);
      assert.equal($('meta[property="og:description"]').attr('content'), description, `${address}: og:description equals the description`);
    }
    assert.equal(htmlOf(out, siteAddress('docs/guides/tr/gunluk-kullanim.md'))('title').text(), `Günlük kullanım | ${BRAND_TR}`, 'the first guide reads as the task writes it');
  });

  it('an equal blob gives no notice and a different blob gives one note and a warning', { timeout: 900000 }, () => {
    const equal = fixture('fresh');
    assert.equal(equal.status, 0, `the fresh build exits 0: ${equal.output.slice(-600)}`);
    const fresh = htmlOf(equal.out, '/tr/docs/guides/gunluk-kullanim/');
    assert.equal(fresh('[role="note"]').length, 0, 'an equal blob gives 0 notices');
    assert.deepEqual(warningLines(equal), [], 'and no warning');

    const stale = fixture('stale');
    assert.equal(stale.status, 0, `the stale build exits 0: ${stale.output.slice(-600)}`);
    const $ = htmlOf(stale.out, '/tr/docs/guides/gunluk-kullanim/');
    const notes = $('[role="note"]');
    assert.equal(notes.length, 1, 'one note');
    assert.equal(collapse(notes.text()), NOTE, 'the text of the task, then the English H1 as the link text and a full stop');
    assert.equal(notes.children().length, 1, 'the note holds text and one element');
    const link = notes.children('a');
    assert.equal(link.length, 1, 'the one element is a link');
    assert.equal(link.attr('lang'), 'en');
    assert.equal(link.attr('href'), '/docs/guides/daily-use/');
    assert.equal(link.text(), 'Daily use');
    assert.ok(notes.text().trimEnd().endsWith('.'), 'a full stop follows the link');
    const html = $.html();
    assert.ok(html.indexOf('role="note"') < html.indexOf('<h1'), 'the note sits above the H1');
    assert.equal($('h1').length, 1);
    assert.equal(notes.find('svg, img, button, i, picture').length, 0, 'no icon and no button');
    assert.equal($('[aria-live], [role="alert"]').length, 0, 'no live region and no alert');
    assert.equal($('main button').length, 0, 'no dismiss button');
    const blobs = [`${'a'.repeat(40)}`, blobId(Buffer.from(archive.files['docs/guides/daily-use.md']))];
    for (const blob of blobs) assert.ok(!html.includes(blob), 'the page holds neither the blob id of the header nor the one of the English file');
    assert.ok(!html.includes('translated-from'), 'and no header line');
    assert.equal(htmlOf(stale.out, '/tr/docs/guides/prompt-katalogu/')('[role="note"]').length, 0, 'the second guide is equal, so it has no note');
    assert.equal(htmlOf(stale.out, '/docs/guides/daily-use/')('[role="note"]').length, 0, 'the English guide has no note');
    const copy = readFileSync(join(stale.out, 'tr', 'docs', 'guides', 'gunluk-kullanim.md'), 'utf8');
    assert.equal(copy, fixtureFiles('stale')['docs/guides/tr/gunluk-kullanim.md'].replace('(../../concepts/workflow.md)', '(/docs/concepts/workflow/)'), 'the Markdown copy holds the upstream text, the header line and no note');

    const warnings = warningLines(stale);
    assert.equal(warnings.length, 1, `one build warning: ${warnings.join(' | ')}`);
    assert.ok(warnings[0].includes('/tr/docs/guides/gunluk-kullanim/'), 'the warning names the page');
    assert.ok(!warnings[0].includes('a'.repeat(40)), 'and holds no blob id');

    // the style rules of the note, read from the stylesheet the page links
    const hrefs = $('link[rel="stylesheet"]').toArray().map((el) => el.attribs.href);
    assert.equal(hrefs.length, 1, 'the page links one stylesheet');
    const css = collapse(readFileSync(join(stale.out, ...hrefs[0].split('/').filter(Boolean)), 'utf8')).replace(/\s*([{}:;,])\s*/g, '$1');
    const rule = /(?:^|[}])([^{}]*\.stale[^{},]*)\{([^}]*)\}/.exec(css);
    assert.ok(rule, 'the stylesheet holds the rule of the note');
    assert.ok(rule[2].includes('background:var(--surface)'), 'the ground is --surface');
    assert.ok(rule[2].includes('border-left:2px solid var(--muted)'), 'the left bar is 2px in --muted');
    assert.ok(/font-size:15px/.test(rule[2]), 'the text is 15px');
    assert.ok(!/--block|--accent/.test(rule[2]), 'the note uses neither --block nor --accent');
  });

  it('a missing header or a non-guide path stops the build naming the page', { timeout: 900000 }, () => {
    const missing = fixture('headerless');
    assert.notEqual(missing.status, 0, 'a Turkish guide without the header stops the build');
    assert.ok(missing.output.includes('/tr/docs/guides/gunluk-kullanim/'), `the message names the page: ${missing.output.slice(-600)}`);
    assert.ok(missing.output.includes('docs/guides/tr/gunluk-kullanim.md'), 'and its file');
    assert.match(missing.output, /no translated-from header/, 'and the problem');

    const wrong = fixture('wrongpath');
    assert.notEqual(wrong.status, 0, 'a header naming a path that is not an English guide stops the build');
    assert.ok(wrong.output.includes('/tr/docs/guides/gunluk-kullanim/'), `the message names the page: ${wrong.output.slice(-600)}`);
    assert.match(wrong.output, /translated-from names docs\/concepts\/workflow\.md, which is not an English guide of the lock/, 'and the problem');
    assert.equal(existsSync(join(wrong.out, 'tr', 'docs', 'guides', 'gunluk-kullanim', 'index.html')), false, 'no page is written for the broken guide');
  });
});

// ---- AC-6 -----------------------------------------------------------------------------------------------------------------------------------------------

describe('guide pairs', () => {
  it('guide pairs come from the headers and only four synced pages and the two docs indexes carry hreflang', { timeout: 900000 }, () => {
    const { out } = real();
    const pairs = turkishPaths.map(pairOf);
    assert.equal(pairs.length, 2);
    for (const pair of pairs) {
      const expected = [['en', `${ORIGIN}${pair.en}`], ['tr', `${ORIGIN}${pair.tr}`], ['x-default', `${ORIGIN}${pair.en}`]];
      for (const address of [pair.en, pair.tr]) {
        const tags = htmlOf(out, address)('link[rel="alternate"][hreflang]').toArray().map((el) => [el.attribs.hreflang, el.attribs.href]);
        assert.deepEqual(tags, expected, `${address}: the alternates are en, tr and x-default of the pair`);
      }
    }
    // only the guide pairs: Turkish synced addresses are the two guides
    const files = walk(out);
    const directories = (dir) => readdirSync(join(out, dir), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    assert.deepEqual(directories('tr/docs/guides'), pairs.map((pair) => pair.tr.split('/')[4]).sort(), 'dist/tr/docs/guides holds the two guide directories');
    assert.deepEqual(directories('tr/docs'), ['guides'], 'no other Turkish docs address');
    for (const name of ['concepts', 'skills', 'proof', 'limits']) assert.ok(!existsSync(join(out, 'tr', 'docs', name)), `no Turkish ${name} address`);
    const carrying = files.filter((file) => file.endsWith('.html') && /^(?:tr\/)?docs\//.test(file)
      && htmlOf(out, `/${file.slice(0, -'index.html'.length)}`)('link[rel="alternate"][hreflang]').length > 0).map((file) => `/${file.slice(0, -'index.html'.length)}`);
    // The two docs indexes (TASK-054) are paired by the typed docs pair, the four guide pages by the headers; no other page under the docs carries hreflang.
    assert.deepEqual([...carrying].sort(), [...pairs.flatMap((pair) => [pair.en, pair.tr]), '/docs/', '/tr/docs/'].sort(), 'the pages under the docs that carry hreflang are exactly the four guide pages and the two docs indexes');

    // the registered index: the pairs of the headers, the typed pairs untouched, an unpaired page leads to the Turkish docs home
    const site = syncedSite();
    assert.deepEqual(site.pairs, pairs.map(({ en, tr }) => ({ en, tr })).sort((a, b) => (a.en < b.en ? -1 : 1)), 'the site holds the pairs of the headers');
    for (const pair of pairs) {
      assert.deepEqual(alternates(pair.tr).map((a) => a.hreflang), ['en', 'tr', 'x-default']);
      assert.deepEqual(switcherTarget(pair.en), { href: pair.tr, lang: 'tr', translated: true });
      assert.deepEqual(switcherTarget(pair.tr), { href: pair.en, lang: 'en', translated: true });
    }
    assert.deepEqual(index.pairs, PAIRS, 'the exported index and the typed list are as they were');
    assert.deepEqual(switcherTarget('/docs/concepts/workflow/'), { href: '/tr/docs/', lang: 'tr', translated: false }, 'an English page without a pair leads to /tr/docs/');
    assert.deepEqual(alternates('/docs/concepts/workflow/'), []);

    // no pair is typed in the code
    const slugs = [...pairs.flatMap((pair) => [pair.en, pair.tr]).map((address) => address.split('/').filter(Boolean).pop())];
    assert.ok(slugs.length === 4 && slugs.every((slug) => slug.length > 3));
    const code = ['src/lib', 'src/routes', 'src/components', 'src/layouts', 'src/pages'].flatMap((dir) => walk(join(root, dir)).map((file) => join(root, dir, file)));
    for (const file of code) {
      const text = readFileSync(file, 'utf8');
      for (const slug of slugs) assert.ok(!text.includes(slug), `${file.slice(root.length + 1)} does not type the guide slug ${slug}`);
    }
  });

  it('no built page links to a missing /tr/docs/', { timeout: 900000 }, () => {
    const { out } = real();
    assert.ok(existsSync(join(out, 'tr', 'docs', 'index.html')), 'the Turkish docs home is built (TASK-054), so the links to it have a target');
    const pairs = new Set(turkishPaths.map(pairOf).flatMap((pair) => [pair.en, pair.tr]));
    const languageLink = (address) => htmlOf(out, address)('a#b-lang');
    for (const file of walk(out).filter((name) => name.endsWith('.html') && /^(?:tr\/)?docs\//.test(name))) {
      const address = `/${file.slice(0, -'index.html'.length)}`;
      const $ = htmlOf(out, address);
      const hrefs = $('[href]').toArray().map((el) => el.attribs.href);
      for (const href of hrefs.filter((value) => /^\/tr\/docs\/?$/.test(value))) assert.ok(existsSync(join(out, href.slice(1), 'index.html')), `${address}: the link to ${href} has a built target`);
      // Every docs page prints its language link now: a paired page leads to its pair, an unpaired English page to the Turkish docs home, which is built.
      assert.equal(languageLink(address).length, 1, `${address}: the language link is printed`);
      assert.ok(existsSync(join(out, languageLink(address).attr('href').slice(1), 'index.html')), `${address}: the language link leads to a built page`);
      if (!pairs.has(address) && address.startsWith('/docs/') && address !== '/docs/') assert.equal(languageLink(address).attr('href'), '/tr/docs/', `${address}: an unpaired English page leads to the Turkish docs home`);
    }
    const pair = turkishPaths.map(pairOf)[0];
    assert.equal(languageLink(pair.en).attr('href'), pair.tr, 'the English guide links to its Turkish pair');
    assert.equal(languageLink(pair.tr).attr('href'), pair.en, 'and back');
    assert.deepEqual(switcherTarget('/docs/concepts/workflow/'), { href: '/tr/docs/', lang: 'tr', translated: false }, 'switcherTarget is unchanged');

    // while the target is not built the link is left out: a fixture site with no page at /tr/docs/
    const bare = build(fixtureProject(fixtureFiles('fresh')));
    assert.equal(bare.status, 0, `the build exits 0: ${bare.output.slice(-600)}`);
    assert.equal(htmlOf(bare.out, '/docs/concepts/workflow/')('a#b-lang').length, 0, 'an unpaired page prints no language link while its target is missing');
    assert.ok(!htmlOf(bare.out, '/docs/concepts/workflow/')('[href]').toArray().some((el) => /^\/tr\/docs\/?$/.test(el.attribs.href)), 'and no page links to the missing /tr/docs/');
    // once the target is built the link is printed: a fixture site with a page at /tr/docs/
    const dir = fixtureProject(fixtureFiles('fresh'));
    put(join(dir, 'src', 'pages', 'tr', 'docs', 'index.astro'), "---\nimport Base from '../../../layouts/Base.astro';\n---\n<Base path=\"/tr/docs/\" title={{ kind: 'site', text: 'Belgeler' }} description=\"The Turkish docs home of the fixture, added only to prove the language link, with a description of the length that the build accepts for a page.\"><h1>Belgeler</h1></Base>\n");
    const withHome = build(dir);
    assert.equal(withHome.status, 0, `the build exits 0: ${withHome.output.slice(-600)}`);
    assert.equal(htmlOf(withHome.out, '/docs/concepts/workflow/')('a#b-lang').attr('href'), '/tr/docs/', 'an unpaired page links to /tr/docs/ once it is built');
    assert.equal(htmlOf(withHome.out, '/docs/guides/daily-use/')('a#b-lang').attr('href'), '/tr/docs/guides/gunluk-kullanim/', 'a paired page still links to its pair');
  });

  it('registerGuidePairs adds pairs to the lookups and leaves the index and the typed list as they are', () => {
    const before = JSON.stringify(PAIRS);
    try {
      registerGuidePairs([{ en: '/docs/guides/a/', tr: '/tr/docs/guides/b/' }]);
      assert.deepEqual(alternates('/docs/guides/a/').map((a) => `${a.hreflang} ${a.href}`), [`en ${ORIGIN}/docs/guides/a/`, `tr ${ORIGIN}/tr/docs/guides/b/`, `x-default ${ORIGIN}/docs/guides/a/`]);
      assert.deepEqual(switcherTarget('/tr/docs/guides/b/'), { href: '/docs/guides/a/', lang: 'en', translated: true });
      assert.deepEqual(alternates('/'), alternates('/'), 'the typed pairs still answer');
      assert.equal(alternates('/').length, 3);
      assert.equal(JSON.stringify(PAIRS), before, 'the typed list is as it was');
      assert.deepEqual(index.pairs, PAIRS, 'the exported index is as it was');
      assert.deepEqual(index.alternates('/docs/guides/a/'), [], 'the exported index does not hold the guide pair');
      assert.throws(() => registerGuidePairs([{ en: '/docs/guides/a/', tr: '/tr/docs/guides/b/' }, { en: '/docs/guides/a/', tr: '/tr/docs/guides/c/' }]), /appears in more than one pair/, 'a bad pair is refused with the index check');
      assert.equal(alternates('/docs/guides/a/').length, 3, 'a refused list leaves the registered pairs as they were');
    } finally {
      registerGuidePairs([]);
    }
    assert.deepEqual(alternates('/docs/guides/a/'), [], 'an empty list removes the guide pairs');
  });

  it('two builds give the same output hash', { timeout: 900000 }, () => {
    fetched();
    const first = build(realProject());
    const second = build(realProject());
    assert.equal(first.status, 0, `the first build exits 0: ${first.output.slice(-600)}`);
    assert.equal(second.status, 0, `the second build exits 0: ${second.output.slice(-600)}`);
    const a = hashTree(first.out);
    const b = hashTree(second.out);
    assert.ok(a.files.length > 100, `the build holds ${a.files.length} files`);
    assert.ok(a.files.some((file) => file.path === 'llms.txt') && a.files.some((file) => file.path === 'docs/proof.md'), 'the copies and llms.txt are part of the hash');
    assert.deepEqual(a.files, b.files, 'every file has the same hash');
    assert.equal(a.digest, b.digest, 'the output hash is the same');
  });
});

// the loader reads the same header as the pages
describe('loadSyncedSite', () => {
  it('reads the guide pairs from the headers and warns once for a stale guide', () => {
    const dir = makeTempDir('proofline-site-synced-');
    const entries = Object.entries(fixtureFiles('stale')).map(([path, text]) => ({ path, type: 'blob', data: Buffer.from(text) }));
    put(join(dir, 'sync', 'pin.json'), `${JSON.stringify({ commit: archive.commit, tag: null })}\n`);
    put(join(dir, 'sync', 'lock.json'), serializeLock(buildLock(archive.commit, entries)));
    put(join(dir, '.cache', 'sync', archive.commit, 'listing.tsv'), treeText(listing(entries)));
    for (const entry of entries) put(join(dir, '.cache', 'sync', archive.commit, ...entry.path.split('/')), entry.data);
    const warnings = [];
    const site = loadSyncedSite(dir, { register: false, warn: (message) => warnings.push(message) });
    assert.deepEqual(site.pairs, [
      { en: '/docs/guides/daily-use/', tr: '/tr/docs/guides/gunluk-kullanim/' },
      { en: '/docs/guides/prompt-catalogue/', tr: '/tr/docs/guides/prompt-katalogu/' },
    ]);
    assert.deepEqual(warnings, ['/tr/docs/guides/gunluk-kullanim/: the English source changed since this translation']);
    const tr = site.entries.find((entry) => entry.address === '/tr/docs/guides/gunluk-kullanim/');
    assert.equal(tr.provenance, `proofline ${archive.commit.slice(0, 8)} sürümünden alındı`, 'a null tag gives the first 8 characters of the commit');
    assert.deepEqual(tr.note, { href: '/docs/guides/daily-use/', h1: 'Daily use' });
  });
});
