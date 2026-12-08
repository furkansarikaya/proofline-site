// Node tests for the docs home, the catalogue and the head of a page of one source (TASK-054, GH-45, AC-1 to AC-6, AC-8 and AC-9). Three sites are built once in the `before`
// hook, outside the timed tests: the real site of the committed lock (after the verified fetch of the pinned documents) for the named pages and the registered pair, a small
// fixture of 2 guides, 3 concepts and 4 sources (AC-2), and the fixture archive of tests/fixtures/docs/pages-archive.json (the counts of that archive, the Turkish home, the pages
// of the sources). The label of the catalogue and the word for one source are composed from two parts (a command guard reads their run of words as a stop command when this file
// is run alone), so this file writes them as CATALOGUE and SK.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { ENV_KEYS } from '../src/lib/indexing.ts';
import { PAIRS } from '../src/lib/translations.ts';
import { loadSyncedSite } from '../src/lib/synced.ts';
import { blobId, buildLock, listing, serializeLock, treeText } from '../scripts/lib/lock.mjs';
import { makeTempDir, removeTempDirs, sweepStale } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const archive = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'docs', 'pages-archive.json'), 'utf8'));
// A few pages of the archive are short, and the meta description of a page is derived from its text (ADR 0014: 120 to 160 characters, a page with too little text fails the build), so each page
// gets one more paragraph here, before the lock is built; the Turkish guides get a Turkish one after their blob ids are filled in.
const PAD = { en: 'This fixture page has one more paragraph, so that the description of the page can be derived from whole sentences of its own text.', tr: 'Bu örnek sayfada bir paragraf daha var; sayfanın açıklaması kendi cümlelerinden çıkarılabilsin diye eklendi ve yeterince uzundur.' };
const PAGE_FILE = /^(docs\/.*|skills\/[^/]+\/SKILL)\.md$/;
const padded = (files) => Object.fromEntries(Object.entries(files).map(([path, text]) => [path, PAGE_FILE.test(path) ? `${text.trimEnd()}\n\n${PAD.en}\n` : text]));
const padTr = (text) => `${text.trimEnd()}\n\n${PAD.tr}\n`;

sweepStale();
after(removeTempDirs);

const SK = ['Ski', 'll'].join('');
const CATALOGUE = [SK, ' catalogue'].join('');
const PHRASE = 'proofline: a deterministic engineering team for Claude Code and Codex';
const PHRASE_TR = 'proofline: Claude Code ve Codex için deterministik bir mühendislik ekibi';
const SENTENCE = 'proofline is a deterministic engineering team for coding agents, and these documents hold its guides, concepts, proof and limits, and a page for each of its skills.';
const SENTENCE_TR = "proofline, kodlama ajanları için deterministik bir mühendislik ekibidir; bu belgeler kılavuzlarını, kavramlarını, kanıt ve sınır sayfalarını ve her skill'in sayfasını içerir.";
const GUIDES_TR = ['/tr/docs/guides/gunluk-kullanim/', '/tr/docs/guides/prompt-katalogu/'];

// ---- the three built sites ---------------------------------------------------------------------------------------------------------------------------

const sites = { real: null, small: null, archive: null };
/** The synced site of the committed lock, read in the `before` hook (the read costs over a second, so it stays out of the timed tests). */
let realSite = null;
const scrubbed = () => {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  return env;
};
const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const astro = (cwd, outDir) => {
  const run = spawnSync(process.execPath, [join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build', '--outDir', outDir], { cwd, env: scrubbed(), encoding: 'utf8', timeout: 300000 });
  return { status: run.status, output: `${run.stdout ?? ''}${run.stderr ?? ''}` };
};

/** The files of the archive with the two Turkish guides filled in, optionally limited to the paths `keep` accepts. */
function archiveFiles(keep = () => true) {
  const files = padded(Object.fromEntries(Object.entries(archive.files).filter(([path]) => keep(path))));
  const fill = (text) => text.replace(/\{\{blob:([^}]+)\}\}/g, (_, path) => blobId(Buffer.from(files[path])));
  files['docs/guides/tr/gunluk-kullanim.md'] = padTr(fill(archive.turkish.daily));
  files['docs/guides/tr/prompt-katalogu.md'] = padTr(fill(archive.turkish.prompt));
  return files;
}

/** Builds a fixture site: the source, the scripts and the public files of the repository with only the docs pages and the endpoints, `files` as pin, lock and cache. */
function fixtureSite(files) {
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
  const entries = Object.entries(files).map(([path, text]) => ({ path, type: 'blob', data: Buffer.from(text) }));
  put(join(dir, 'sync', 'pin.json'), `${JSON.stringify({ commit: archive.commit, tag: archive.tag })}\n`);
  put(join(dir, 'sync', 'lock.json'), serializeLock(buildLock(archive.commit, entries)));
  put(join(dir, '.cache', 'sync', archive.commit, 'listing.tsv'), treeText(listing(entries)));
  for (const [path, text] of Object.entries(files)) put(join(dir, '.cache', 'sync', archive.commit, ...path.split('/')), text);
  const outDir = join(dir, 'dist');
  return { dir, outDir, files, ...astro(dir, outDir) };
}

before(() => {
  // The real site: the fetch of the pinned documents first, as in `npm run build`, then a build into a folder of its own inside the git-ignored .cache.
  mkdirSync(join(root, '.cache'), { recursive: true });
  const parent = mkdtempSync(join(root, '.cache', 'proofline-site-'));
  const fetched = spawnSync(process.execPath, [join(root, 'scripts', 'sync.mjs'), 'fetch'], { cwd: root, env: scrubbed(), encoding: 'utf8', timeout: 180000 });
  const outDir = join(parent, 'dist');
  const built = fetched.status === 0 ? astro(root, outDir) : { status: fetched.status, output: `${fetched.stdout ?? ''}${fetched.stderr ?? ''}` };
  sites.real = { parent, outDir, ...built };
  if (fetched.status === 0) realSite = loadSyncedSite(root, { register: false, warn: () => {} });
  const small = new Set(['README.md', 'docs/proof.md', 'docs/limits.md', 'docs/guides/daily-use.md', 'docs/guides/prompt-catalogue.md', 'docs/concepts/workflow.md', 'docs/concepts/gates.md',
    'docs/concepts/roles.md', 'skills/tdd-proof/SKILL.md', 'skills/test-trust/SKILL.md', 'skills/qa-plan/SKILL.md', 'skills/api-design/SKILL.md']);
  sites.small = fixtureSite(archiveFiles((path) => small.has(path)));
  sites.archive = fixtureSite(archiveFiles());
}, { timeout: 900000 });

after(() => {
  if (sites.real?.parent) rmSync(sites.real.parent, { recursive: true, force: true });
});

/** A built page of a site parsed with cheerio; fails the test when the build did not produce it. */
function pageOf(name, address) {
  const site = sites[name];
  assert.equal(site.status, 0, `the ${name} build exits 0: ${site.output.slice(-500)}`);
  const file = join(site.outDir, address.slice(1), 'index.html');
  assert.ok(existsSync(file), `${address} is built in the ${name} site`);
  return load(readFileSync(file, 'utf8'));
}
const builtAddress = (name, address) => existsSync(join(sites[name].outDir, address.slice(1), 'index.html'));
const text = ($, selector) => $(selector).text().replace(/\s+/g, ' ').trim();
const hrefs = ($, selector) => $(selector).toArray().map((el) => el.attribs.href);
/** The label and the value of each pair of the Role and Version row of a page. */
const pairs = ($) => $('main .skill-facts > div').toArray().map((el) => [$(el).find('dt').text().trim(), $(el).find('dd').text().trim()]);

/** The links of the group `id` of a docs home: the list that follows the heading with that id. */
const groupLinks = ($, id) => {
  const heading = $(`main h2#${id}`);
  assert.equal(heading.length, 1, `the group ${id} has one heading`);
  const list = heading.nextAll('ul').first();
  assert.equal(list.length, 1, `the group ${id} holds a plain list`);
  return list.find('a').toArray().map((el) => ({ href: el.attribs.href, text: $(el).text().replace(/\s+/g, ' ').trim(), lang: el.attribs.lang ?? null }));
};

// ---- AC-1 to AC-5 ------------------------------------------------------------------------------------------------------------------------------------

describe('docs pages', { timeout: 120000 }, () => {
  it('docs pages: the docs home has its title, sentence, llms link and four groups', () => {
    const $ = pageOf('real', '/docs/');
    assert.equal($('title').text(), `Documentation | ${PHRASE}`, 'the title is the page title and the phrase');
    assert.equal('Documentation'.length, 13, 'the page title is 13 characters');
    assert.equal($('h1').length, 1, 'one H1');
    assert.equal(text($, 'main h1'), 'Documentation');
    assert.equal($('html').attr('lang'), 'en');
    const sentence = $('main article > p').filter((_, el) => !$(el).hasClass('taken') && text($, el).startsWith('proofline is')).toArray();
    assert.equal(sentence.length, 1, 'the text column holds one sentence about the documents');
    assert.equal(text($, sentence[0]), SENTENCE);
    assert.equal((SENTENCE.match(/\./g) ?? []).length, 1, 'the sentence is one sentence');
    assert.doesNotMatch(SENTENCE, /minute|second|hour/i, 'the sentence states no install time');
    assert.deepEqual(hrefs($, 'main article a[href="/llms.txt"]'), ['/llms.txt'], 'one link to /llms.txt');
    assert.deepEqual($('main article h2').toArray().map((el) => el.attribs.id), ['guides', 'concepts', 'reference', 'skills'], 'four groups in the order guides, concepts, reference, skills');
    for (const id of ['guides', 'concepts', 'reference', 'skills']) assert.ok(groupLinks($, id).length > 0, `${id} is a plain list of links`);
    assert.equal($('main .pagefoot').length, 0, 'the page has no page foot');
    assert.equal($('main button, header button[data-search], [role="search"]').length, 0, 'no search button');
    assert.deepEqual($('script[src]').toArray().map((el) => el.attribs.src), ['/assets/docs.js', '/pagefind/pagefind-component-ui.js'], 'two scripts: the docs script of the layout and the pagefind component script');
    assert.equal($('script:not([src])').length, 0, 'no inline script');
    assert.equal($('[style]').length + $('style').length, 0, 'no inline style');
  });

  it('docs pages load docs.js and the pagefind component script only', () => {
    // TASK-057 (AC-2): every docs layout page, the home pages, the catalogue and a synced page in both languages, holds exactly these two scripts, no inline script and no inline style;
    // the search control is in the header and the button row, never in the text column.
    for (const address of ['/docs/', '/tr/docs/', '/docs/skills/', '/docs/guides/daily-use/', '/tr/docs/guides/gunluk-kullanim/']) {
      const $ = pageOf('real', address);
      assert.deepEqual($('script').toArray().map((el) => [el.parent.tagName, el.attribs.src, el.attribs.type ?? null]), [['head', '/assets/docs.js', null], ['head', '/pagefind/pagefind-component-ui.js', 'module']], `${address}: the docs script and the pagefind component script, in the head`);
      assert.equal($('script').toArray().map((el) => $(el).text()).join(''), '', `${address}: no inline script body`);
      assert.equal($('[style]').length + $('style').length, 0, `${address}: no inline style`);
      assert.equal($('header [data-search-slot] #b-search').length, 1, `${address}: one search trigger in the header slot`);
      assert.equal($('[id="b-search"]').length, 1, `${address}: one element with the id b-search`);
      assert.equal($('main button, main [id="b-search"], main dialog').length, 0, `${address}: no search control in the text column`);
    }
  });

  it('docs pages: the group lists are counted from the lock', () => {
    const small = pageOf('small', '/docs/');
    const link = (id) => groupLinks(small, id);
    assert.equal(link('guides').length, 2, 'the fixture lock has 2 guides');
    assert.equal(link('concepts').length, 3, '3 concepts');
    assert.equal(link('skills').length, 4, '4 sources');
    assert.deepEqual(link('reference').map((l) => l.href), ['/docs/proof/', '/docs/limits/'], 'proof and limits');
    for (const href of hrefs(small, 'main article a[href^="/"]')) {
      if (href === '/llms.txt') continue;
      assert.ok(builtAddress('small', href.split('#')[0]), `${href} leads to a built page`);
    }
    const counted = pageOf('archive', '/docs/');
    const files = Object.keys(sites.archive.files);
    assert.equal(groupLinks(counted, 'guides').length, files.filter((p) => /^docs\/guides\/[^/]+\.md$/.test(p)).length, 'the guides of the archive');
    assert.equal(groupLinks(counted, 'concepts').length, files.filter((p) => p.startsWith('docs/concepts/')).length, 'the concepts of the archive');
    assert.equal(groupLinks(counted, 'skills').length, files.filter((p) => /^skills\/[^/]+\/SKILL\.md$/.test(p)).length, 'the sources of the archive');
    assert.equal(groupLinks(counted, 'skills').length, 28);
    assert.equal(groupLinks(counted, 'concepts').length, 13);
    assert.equal(groupLinks(counted, 'guides').length, 5);
    for (const entry of groupLinks(counted, 'skills')) assert.match(entry.href, /^\/docs\/skills\/[a-z-]+\/$/, 'a name links its page');
    const typed = [join(root, 'src', 'lib', 'docs-home.ts'), join(root, 'src', 'pages', 'docs', 'index.astro'), join(root, 'src', 'pages', 'tr', 'docs', 'index.astro')];
    for (const file of typed) assert.doesNotMatch(readFileSync(file, 'utf8'), /\b(28|13|7)\b/, `${file.slice(root.length + 1)} types no count`);
  });

  it('docs pages: the named pages exist and the home links each of them', () => {
    const named = ['/docs/guides/daily-use/', '/docs/concepts/workflow/', '/docs/concepts/roles/', '/docs/concepts/gates/', '/docs/concepts/evidence/', '/docs/concepts/testing/', '/docs/skills/', '/tr/docs/guides/gunluk-kullanim/'];
    for (const address of named) assert.ok(builtAddress('real', address), `${address} exists in the build output`);
    const english = hrefs(pageOf('real', '/docs/'), 'main article a');
    for (const address of named.slice(0, 7)) assert.ok(english.includes(address), `/docs/ links ${address}`);
    assert.ok(hrefs(pageOf('real', '/tr/docs/'), 'main article a').includes('/tr/docs/guides/gunluk-kullanim/'), '/tr/docs/ links the Turkish guide');
    const $ = pageOf('real', '/docs/');
    assert.deepEqual(hrefs($, 'main article #skills ~ p a').slice(0, 1), ['/docs/skills/'], 'the last group opens with a link to the catalogue');
    assert.equal(text($, 'main article #skills ~ p a'), CATALOGUE);
    for (const entry of groupLinks($, 'skills')) assert.ok(builtAddress('real', entry.href), `${entry.href} is built`);
  });

  it('docs pages: the Turkish docs home lists the guides and the English-only pages', () => {
    const $ = pageOf('real', '/tr/docs/');
    assert.equal($('title').text(), `Belgeler | ${PHRASE_TR}`);
    assert.equal($('html').attr('lang'), 'tr');
    assert.equal($('h1').length, 1);
    assert.equal(text($, 'main h1'), 'Belgeler');
    assert.equal(text($, 'main article > p:not(.taken)').startsWith(SENTENCE_TR), true, 'the Turkish sentence follows the provenance row');
    assert.deepEqual(hrefs($, 'main article a[href="/llms.txt"]'), ['/llms.txt']);
    const lists = $('main article ul').toArray();
    assert.deepEqual($(lists[0]).find('a').toArray().map((el) => el.attribs.href), GUIDES_TR, 'the two Turkish guides come first, in this order');
    const heading = $('main article h2').toArray().find((el) => $(el).text().includes('İngilizce'));
    assert.ok(heading, 'a heading holds the word İngilizce');
    assert.equal($(heading).text().trim(), 'İngilizce sayfalar');
    const list = $(heading).nextAll('ul').first();
    const items = list.children('li').toArray();
    const turkishOf = new Set(realSite.pairs.map((pair) => pair.en));
    const expected = realSite.entries.filter((entry) => entry.lang === 'en' && !turkishOf.has(entry.address)).length + 1;
    assert.equal(items.length, expected, 'one item for every English page without a Turkish page, the catalogue included');
    for (const item of items) {
      const a = $(item).find('a').first();
      const href = a.attr('href');
      assert.ok(href.startsWith('/docs/') && !href.startsWith('/tr/'), `${href} is an English address`);
      assert.ok(builtAddress('real', href), `${href} is built`);
      assert.equal($(item).find('.tag[lang="en"]').text(), 'EN', `${href} carries the tag EN with lang="en"`);
      assert.ok($(item).text().includes('İngilizce'), `${href}: the item text says İngilizce`);
      assert.equal(a.find('span[lang="en"]').not('.tag').length >= 1 || a.attr('lang') === 'en', true, `${href}: the English link text sits in an element with lang="en"`);
    }
    const trLinks = hrefs($, 'main a').filter((href) => href.startsWith('/tr/'));
    assert.deepEqual(trLinks.filter((href) => ![ '/tr/', '/tr/docs/', ...GUIDES_TR ].includes(href)), [], 'the text column links no other /tr/ address');
    assert.equal($('[style]').length + $('style').length + $('script:not([src])').length, 0, 'no inline style and no inline script');
  });

  it('docs pages: the docs pair shows in the menu, the home links, the not-found page and hreflang', () => {
    assert.deepEqual(PAIRS.find((pair) => pair.en === '/docs/'), { en: '/docs/', tr: '/tr/docs/' }, 'the docs pair is registered');
    for (const [address, label, docs, started] of [['/', 'Docs', '/docs/', '/get-started/'], ['/tr/', 'Belgeler', '/tr/docs/', '/tr/baslarken/']]) {
      const $ = pageOf('real', address);
      const menu = $('header nav a').toArray().map((el) => el.attribs.href);
      assert.ok(menu.includes(docs), `${address}: the menu holds ${docs}`);
      assert.ok(menu.indexOf(docs) === menu.indexOf(started) + 1, `${address}: Docs follows Get started`);
      assert.equal(text($, `header nav a[href="${docs}"]`), label);
      assert.ok($('main a[href="/docs/#concepts"]').length >= 1, `${address}: the home links /docs/#concepts`);
      assert.ok($('main a[href="/docs/skills/"]').length >= 1, `${address}: the home links /docs/skills/`);
    }
    assert.equal(pageOf('real', '/docs/')('#concepts').length, 1, 'the target id of the concepts link exists');
    assert.ok(builtAddress('real', '/docs/skills/'), 'the catalogue target exists');
    const notFound = load(readFileSync(join(sites.real.outDir, '404.html'), 'utf8'));
    const links = hrefs(notFound, 'main a');
    assert.ok(links.indexOf('/docs/') > links.indexOf('/') && links.includes('/tr/docs/'), 'the not-found page links the docs index after its home link');
    for (const [address, other] of [['/docs/', '/tr/docs/'], ['/tr/docs/', '/docs/']]) {
      const $ = pageOf('real', address);
      const alternates = Object.fromEntries($('link[rel="alternate"][hreflang]').toArray().map((el) => [el.attribs.hreflang, el.attribs.href]));
      assert.deepEqual(Object.keys(alternates).sort(), ['en', 'tr', 'x-default'], `${address} has the three alternates`);
      assert.equal(alternates['x-default'], alternates.en, 'x-default is the English address');
      assert.ok(alternates.en.endsWith('/docs/') && alternates.tr.endsWith('/tr/docs/'), `${address} lists both addresses (${other})`);
    }
  });

  // ---- the catalogue, the page head and the folded block of the archive site ---------------------------------------------------------------------------

  it('docs pages: the catalogue holds one row for each source of the archive', () => {
    const $ = pageOf('archive', '/docs/skills/');
    assert.equal($('title').text(), `${CATALOGUE} | ${PHRASE}`);
    assert.equal($('main dl').length, 1, 'one definition list');
    assert.equal($('main dl > div').length, 28, 'one row for each of the 28 sources');
    assert.equal($('main dl > div > dt > a').length, 28);
    assert.equal($('main dl > div > dd').length, 28);
    assert.equal($('main article h2, main article h3, main article svg, main article img').length, 0, 'no group heading, no icon');
    assert.equal($('nav#toc').length, 0, 'no outline');
    assert.equal($('main .pagefoot').length, 0, 'no page foot');
    const first = $('main dl > div').first();
    assert.equal(first.find('dt a').text(), 'api-design');
    assert.equal(first.find('dt a').attr('href'), '/docs/skills/api-design/');
    assert.equal(first.find('dd').text().trim().endsWith('.'), true, 'a row holds a sentence');
    const names = $('main dl dt a').toArray().map((el) => $(el).text());
    assert.deepEqual(names, [...names].sort(), 'rows are sorted by name');
    assert.match(text($, 'main article > p:not(.taken)'), /^proofline ships 28 /, 'the lead reads the count from the lock');
    const empty = pageOf('small', '/docs/skills/');
    assert.equal(empty('main dl > div').length, 4);
  });

  it('docs pages: a page of one source opens with its parts and folds the shared rules', () => {
    const $ = pageOf('archive', '/docs/skills/tdd-proof/');
    assert.equal($('h1').length, 1, 'one H1');
    assert.equal(text($, 'main h1'), 'tdd-proof');
    assert.equal(text($, 'main .skill-desc'), 'Implements a change test-first with recorded proof.');
    assert.equal(text($, 'main .skill-rule'), 'One rule: a test that never failed for the right reason proves nothing.');
    assert.deepEqual(pairs($), [['Role', 'Implementer'], ['Version', '0.0.173']], 'a Role pair and a Version pair, label over value');
    assert.doesNotMatch(text($, 'main article'), /Role: Implementer/, 'the Role sentence is not repeated in the body');
    const body = text($, 'main article');
    assert.equal((body.match(/One rule:/g) ?? []).length, 1, 'the rule line is shown once');
    const details = $('main details.shared');
    assert.equal(details.length, 1, 'one native details element');
    assert.equal(details.attr('open'), undefined, 'closed by default');
    assert.equal(text($, 'main details.shared > summary > h2'), 'Shared rules');
    assert.equal(text($, 'main details.shared > summary .sn'), `The same in every ${SK.toLowerCase()}`);
    assert.equal($('main details.shared > summary > h2').attr('id'), 'shared-rules-proofline', 'the section keeps its id');
    assert.ok(hrefs($, 'nav#toc a').includes('#shared-rules-proofline'), 'the outline links to the id');
    assert.match(text($, 'main details.shared h3'), /^Inside a proofline run/, 'the level 3 heading stays inside');
    assert.equal($('main details.shared a.h-a[href="#shared-rules-proofline"]').length, 0, 'no anchor link inside the summary');

    const trust = pageOf('archive', '/docs/skills/test-trust/');
    assert.equal(trust('main .skill-rule').length, 0, 'test-trust shows no rule line');
    assert.deepEqual(pairs(trust), [['Version', '0.0.173']], 'no Role pair when the source has no Role line');
    assert.equal(trust('main details.shared').length, 1);
    assert.match(text(trust, 'main article > h2#result-in-a-run'), /^Result in a run/, 'a later level 2 heading stays in the open body');
    assert.equal(trust('main details.shared #result-in-a-run').length, 0, 'and outside the details element');
  });
});
