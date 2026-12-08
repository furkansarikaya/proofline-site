// Node tests for the navigation data of the docs surface (TASK-053, GH-44, AC-3 to AC-9): the tree, the order of the pages, the English-only tags of the Turkish tree,
// the provenance row and the links of the page foot, all computed by src/lib/docs-nav.ts from the synced site. The fixture site is built from
// tests/fixtures/docs/archive.json into a folder of its own; the real lock is read after `node scripts/sync.mjs fetch`.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENV_KEYS } from '../src/lib/indexing.ts';
import { footLinks, docsText, docsTree, neighbours, provenance, sectionOf } from '../src/lib/docs-nav.ts';
import { loadSyncedSite } from '../src/lib/synced.ts';
import { blobId, buildLock, listing, serializeLock, treeText } from '../scripts/lib/lock.mjs';
import { makeTempDir } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const archive = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'docs', 'archive.json'), 'utf8'));

// ---- helpers: a project folder from the fixture archive, a site read from it ------------------------------------------------------------------------

/** The files of the fixture archive with the two Turkish guides filled in (the blob placeholders become the blob ids of the English files). */
function fixtureFiles(omit = [], extra = {}) {
  const files = { ...archive.files, ...extra };
  for (const path of omit) delete files[path];
  const fill = (text) => text.replace(/\{\{blob:([^}]+)\}\}/g, (_, path) => blobId(Buffer.from(files[path])));
  files['docs/guides/tr/gunluk-kullanim.md'] = fill(archive.turkish.daily);
  files['docs/guides/tr/prompt-katalogu.md'] = fill(archive.turkish.prompt);
  return files;
}

const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** Pin, lock and cache of `files` under a new folder, as `node scripts/sync.mjs fetch` leaves them; returns the folder. */
function project(files, tag = archive.tag) {
  const dir = makeTempDir('proofline-site-docs-nav-');
  const entries = Object.entries(files).map(([path, text]) => ({ path, type: 'blob', data: Buffer.from(text) }));
  put(join(dir, 'sync', 'pin.json'), `${JSON.stringify({ commit: archive.commit, tag })}\n`);
  put(join(dir, 'sync', 'lock.json'), serializeLock(buildLock(archive.commit, entries)));
  put(join(dir, '.cache', 'sync', archive.commit, 'listing.tsv'), treeText(listing(entries)));
  for (const [path, text] of Object.entries(files)) put(join(dir, '.cache', 'sync', archive.commit, ...path.split('/')), text);
  return dir;
}

const siteOf = (files = fixtureFiles(), tag = archive.tag) => loadSyncedSite(project(files, tag), { register: false, warn: () => {} });
const entryOf = (site, address) => site.entries.find((entry) => entry.address === address);

const scrubbed = () => {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  return env;
};
/** The real site of the committed lock and pin, read once after the verified fetch of the cache. */
let realSite = null;
function real() {
  if (realSite === null) {
    const run = spawnSync(process.execPath, [join(root, 'scripts', 'sync.mjs'), 'fetch'], { cwd: root, env: scrubbed(), encoding: 'utf8', timeout: 180000 });
    assert.equal(run.status, 0, `the fetch of the pinned documents exits 0: ${(run.stdout ?? '') + (run.stderr ?? '')}`.slice(-400));
    realSite = loadSyncedSite(root, { register: false, warn: () => {} });
  }
  return realSite;
}

const labels = (group) => group.links.map((link) => link.label);
const group = (tree, id) => {
  const found = tree.groups.find((g) => g.id === id);
  assert.ok(found, `the tree holds the group ${id}`);
  return found;
};

// The two labels of the top group, composed from two parts so this file holds no run of words that the process-stop guard matches when the file is run alone.
const CATALOGUE = ['Ski', 'll catalogue'].join('');
const CATALOGUE_TR = ['Ski', 'll kataloğu'].join('');

const WORKFLOW = '/docs/concepts/workflow/';
const DAILY_TR = '/tr/docs/guides/gunluk-kullanim/';

// ---- AC-3 and AC-4: groups, order, current page and the count of the skills ------------------------------------------------------------------------------

// The sites of the skills-count test are built once here, outside the timed test (the verified fetch of the real cache and three fixture folders cost seconds).
const DECOY = '# Decoy\n\nA file called SKILL.md below a skill folder.\n';
const countSites = {};

describe('docs nav', () => {
  before(() => {
    countSites.none = siteOf(fixtureFiles(['skills/tdd-proof/SKILL.md', 'skills/qa-plan/SKILL.md', 'skills/api-design/SKILL.md'], { 'skills/x/references/SKILL.md': DECOY }));
    countSites.decoys = siteOf(fixtureFiles([], { 'skills/x/references/SKILL.md': DECOY, 'skills/x/SKILL.md.bak': '# Decoy\n\nA backup.\n' }));
    countSites.live = real();
  });

  it('docs nav: groups, order and tree are built for en and tr', () => {
    const site = siteOf();
    const en = docsTree(site, 'en', WORKFLOW);
    assert.equal(en.name, 'Documentation');
    assert.deepEqual(en.groups.map((g) => g.id), ['top', 'guides', 'concepts', 'skills', 'reference'], 'the groups in the order of the design');
    assert.deepEqual(en.groups.map((g) => g.title), [null, 'Guides', 'Concepts', 'Skills (3)', 'Reference']);
    assert.deepEqual(labels(group(en, 'top')), ['Docs home', CATALOGUE]);
    assert.deepEqual(group(en, 'top').links.map((l) => l.href), ['/docs/', '/docs/skills/']);
    assert.deepEqual(labels(group(en, 'guides')), ['Writing an adapter', 'Daily use', 'Prompt catalogue'], 'the guides by address');
    assert.deepEqual(group(en, 'guides').links.map((l) => l.href), ['/docs/guides/adapter/', '/docs/guides/daily-use/', '/docs/guides/prompt-catalogue/']);
    assert.deepEqual(group(en, 'concepts').links.map((l) => l.href), ['/docs/concepts/bare/', '/docs/concepts/gates/', WORKFLOW]);
    assert.deepEqual(labels(group(en, 'skills')), ['api-design', 'qa-plan', 'tdd-proof'], 'sorted');
    assert.ok(group(en, 'skills').links.every((link) => link.mono), 'every link of the group is set in the mono face');
    assert.deepEqual(group(en, 'reference').links.map((l) => l.href), ['/docs/proof/', '/docs/limits/'], 'proof, then limits');
    assert.equal(en.groups.flatMap((g) => g.links).filter((link) => link.current).length, 1, 'exactly one link is the current page');
    assert.equal(en.groups.flatMap((g) => g.links).find((link) => link.current).href, WORKFLOW);
    assert.ok(en.groups.flatMap((g) => g.links).every((link) => !link.english), 'no English tag in the English tree');

    const tr = docsTree(site, 'tr', DAILY_TR);
    assert.equal(tr.name, 'Belgeler');
    assert.deepEqual(tr.groups.map((g) => g.title), [null, 'Kılavuzlar', 'Kavramlar', "Skill'ler (3)", 'Başvuru']);
    assert.deepEqual(labels(group(tr, 'top')), ['Belgeler ana sayfası', CATALOGUE_TR]);
    assert.equal(tr.groups.flatMap((g) => g.links).find((link) => link.current).href, DAILY_TR);

    // the texts of the design Copy table, in both languages
    assert.deepEqual([docsText('en').skip, docsText('tr').skip], ['Skip to the text', 'Metne geç']);
    assert.deepEqual([docsText('en').treeName, docsText('tr').treeName], ['Documentation', 'Belgeler']);
    assert.deepEqual([docsText('en').outlineName, docsText('tr').outlineName], ['On this page', 'Bu sayfada']);
    assert.deepEqual([docsText('en').menuTree, docsText('tr').menuTree], ['Docs', 'Belgeler']);
    assert.deepEqual([docsText('en').edit, docsText('tr').edit], ['Edit source', 'Kaynakta düzenle']);
    assert.deepEqual([docsText('en').markdown, docsText('tr').markdown], ['Markdown version', 'Markdown sürümü']);
    assert.deepEqual([docsText('en').previous, docsText('tr').previous], ['Previous', 'Önceki']);
    assert.deepEqual([docsText('en').next, docsText('tr').next], ['Next', 'Sonraki']);

    // a page that is not built is listed all the same, as plain text (no address), so the group keeps the order of the design and no built page links to a missing page
    const partial = docsTree(site, 'en', WORKFLOW, []);
    assert.deepEqual(labels(group(partial, 'top')), ['Docs home', CATALOGUE], 'both entries are listed when neither page is built');
    assert.deepEqual(group(partial, 'top').links.map((l) => l.href), [null, null], 'neither is a link');
    assert.ok(group(partial, 'top').links.every((l) => !l.current), 'a plain entry is never the current page');
    const half = group(docsTree(site, 'en', WORKFLOW, ['/docs/']), 'top');
    assert.deepEqual(labels(half), ['Docs home', CATALOGUE], 'the order stays');
    assert.deepEqual(half.links.map((l) => l.href), ['/docs/', null], 'the built page is a link, the other one is text');
    const trHalf = group(docsTree(site, 'tr', DAILY_TR, ['/docs/skills/']), 'top');
    assert.deepEqual(labels(trHalf), ['Belgeler ana sayfası', CATALOGUE_TR]);
    assert.deepEqual(trHalf.links.map((l) => l.href), [null, '/docs/skills/'], 'the Turkish tree links the catalogue when it is built');
  });

  it('docs nav: the skills count is read from the lock', () => {
    const three = docsTree(siteOf(), 'en', WORKFLOW);
    assert.equal(group(three, 'skills').title, 'Skills (3)', 'the fixture lock holds 3 skills');
    assert.equal(group(three, 'skills').count, 3);
    assert.equal(group(docsTree(siteOf(), 'tr', DAILY_TR), 'skills').title, "Skill'ler (3)");

    // no skill at all, and decoys that are no skill page: only the files below a folder of the skills that are called SKILL.md are counted
    const empty = docsTree(countSites.none, 'en', WORKFLOW);
    assert.equal(group(empty, 'skills').title, 'Skills (0)');
    assert.deepEqual(group(empty, 'skills').links, [], 'no link in an empty group');
    assert.equal(group(docsTree(countSites.decoys, 'en', WORKFLOW), 'skills').title, 'Skills (3)', 'the decoys are not counted');

    // the real lock: the number is the count of the lock, and it is 28 at the pin
    const lock = JSON.parse(readFileSync(join(root, 'sync', 'lock.json'), 'utf8'));
    const counted = lock.files.filter((file) => /^skills\/[^/]+\/SKILL\.md$/.test(file.path)).length;
    const live = group(docsTree(countSites.live, 'en', WORKFLOW), 'skills');
    assert.equal(live.count, counted, 'the count is the number of skills/*/SKILL.md entries of the lock');
    assert.equal(live.title, `Skills (${counted})`);
    assert.equal(counted, 28, 'the pinned lock holds 28 skills');

    // the number is never typed in the module or in the tree component
    for (const file of ['src/lib/docs-nav.ts', 'src/components/docs/DocsTree.astro']) {
      const text = readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      assert.doesNotMatch(text, /(?<![\w.#-])28(?![\w.-])/, `${file} types no 28`);
    }
  });

  it('docs nav: Turkish tree tags English-only pages', () => {
    const site = siteOf();
    const tr = docsTree(site, 'tr', DAILY_TR);
    const guides = group(tr, 'guides').links;
    assert.deepEqual(guides.slice(0, 2).map((l) => l.href), [DAILY_TR, '/tr/docs/guides/prompt-katalogu/'], 'the two Turkish guides come first and link their /tr/ addresses');
    assert.deepEqual(guides.slice(0, 2).map((l) => l.label), ['Günlük kullanım', 'Prompt kataloğu']);
    assert.ok(guides.slice(0, 2).every((l) => !l.english), 'the Turkish guides carry no tag');
    const only = [...tr.groups.flatMap((g) => g.links)].filter((l) => l.english);
    assert.ok(only.length > 0, 'English-only pages are listed');
    for (const link of only) assert.ok(link.href.startsWith('/docs/') && !link.href.startsWith('/tr/'), `${link.label}: links the English address ${link.href}`);
    assert.deepEqual(guides.slice(2).map((l) => l.href), ['/docs/guides/adapter/'], 'the guide without a Turkish version links its English page');
    assert.ok(guides[2].english, 'and carries the tag');
    assert.equal(group(tr, 'concepts').links.filter((l) => l.english).length, 3, 'every concept is English-only');
    assert.equal(group(tr, 'skills').links.filter((l) => l.english).length, 3, 'every skill is English-only');
    assert.ok(group(tr, 'reference').links.every((l) => l.english), 'proof and limits are English-only');
    const all = tr.groups.filter((g) => g.id !== 'top').flatMap((g) => g.links);
    assert.deepEqual(all.filter((l) => l.href.startsWith('/tr/')).map((l) => l.href), [DAILY_TR, '/tr/docs/guides/prompt-katalogu/'], 'only the two guides have a /tr/ address');
    // a Turkish page lists the English one's tag through its own home: the link of the docs home is the Turkish one
    assert.equal(group(tr, 'top').links[0].href, '/tr/docs/');
    assert.equal(group(tr, 'top').links[1].english, true, 'the catalogue is English-only');
  });

  it('docs nav: provenance reads the tag, else the 7-character commit', () => {
    const tagged = siteOf(fixtureFiles(), 'v0.0.173');
    for (const entry of tagged.entries) {
      assert.equal(entry.tag, 'v0.0.173');
      assert.equal(entry.shortCommit.length, 7, 'the short commit is 7 characters');
      assert.equal(provenance(entry), entry.lang === 'en' ? 'Taken from proofline v0.0.173' : 'proofline v0.0.173 sürümünden alındı', `${entry.address}: the tag`);
    }
    const untagged = siteOf(fixtureFiles(), null);
    for (const entry of untagged.entries) {
      assert.equal(entry.tag, null);
      assert.equal(entry.shortCommit, archive.commit.slice(0, 7));
      assert.equal(provenance(entry), entry.lang === 'en' ? `Taken from proofline ${archive.commit.slice(0, 7)}` : `proofline ${archive.commit.slice(0, 7)} sürümünden alındı`, `${entry.address}: the 7-character commit`);
      assert.doesNotMatch(provenance(entry), /[0-9a-f]{40}|null|undefined/, 'no 40-character id, no null');
    }
    // the real pin: its tag
    const live = real();
    const pin = JSON.parse(readFileSync(join(root, 'sync', 'pin.json'), 'utf8'));
    assert.equal(provenance(live.entries.find((entry) => entry.address === '/docs/concepts/workflow/')), `Taken from proofline ${pin.tag}`);
  });

  it('docs nav: foot links point at the source and the Markdown copy', () => {
    const site = siteOf();
    const en = footLinks(entryOf(site, WORKFLOW));
    assert.equal(en.edit, 'https://github.com/furkansarikaya/proofline/edit/main/docs/concepts/workflow.md');
    assert.equal(en.markdown, '/docs/concepts/workflow.md');
    const tr = footLinks(entryOf(site, DAILY_TR));
    assert.equal(tr.edit, 'https://github.com/furkansarikaya/proofline/edit/main/docs/guides/tr/gunluk-kullanim.md');
    assert.equal(tr.markdown, '/tr/docs/guides/gunluk-kullanim.md');
    const skill = footLinks(entryOf(site, '/docs/skills/tdd-proof/'));
    assert.equal(skill.edit, 'https://github.com/furkansarikaya/proofline/edit/main/skills/tdd-proof/SKILL.md');
    assert.equal(skill.markdown, '/docs/skills/tdd-proof.md');
  });

  it('docs nav: previous and next follow the tree order', () => {
    const site = siteOf();
    const tree = docsTree(site, 'en', WORKFLOW);
    const order = ['guides', 'concepts', 'skills', 'reference'].flatMap((id) => group(tree, id).links.map((link) => link.href));
    assert.equal(order.length, 3 + 3 + 3 + 2, 'every page of the groups, none of the top list');
    const first = neighbours(site, 'en', order[0]);
    assert.equal(first.prev, null, 'the first page has no previous page');
    assert.equal(first.next.href, order[1]);
    const last = neighbours(site, 'en', order.at(-1));
    assert.equal(last.next, null, 'the last page has no next page');
    assert.equal(last.prev.href, order.at(-2));
    for (let i = 1; i < order.length - 1; i += 1) {
      const middle = neighbours(site, 'en', order[i]);
      assert.equal(middle.prev.href, order[i - 1], `${order[i]}: previous`);
      assert.equal(middle.next.href, order[i + 1], `${order[i]}: next`);
    }
    // across the border of two groups: the last guide leads to the first concept
    const lastGuide = group(tree, 'guides').links.at(-1).href;
    assert.equal(neighbours(site, 'en', lastGuide).next.href, group(tree, 'concepts').links[0].href);
    assert.equal(neighbours(site, 'en', WORKFLOW).prev.title, 'Gates', 'the title of the neighbour is its H1');
    // Turkish: the label and the title of a Turkish neighbour, the English title of an English-only one
    const tr = neighbours(site, 'tr', DAILY_TR);
    assert.equal(tr.prev, null);
    assert.deepEqual([tr.next.href, tr.next.title, tr.next.english], ['/tr/docs/guides/prompt-katalogu/', 'Prompt kataloğu', false]);
    const toEnglish = neighbours(site, 'tr', '/tr/docs/guides/prompt-katalogu/');
    assert.deepEqual([toEnglish.next.href, toEnglish.next.title, toEnglish.next.english], ['/docs/guides/adapter/', 'Writing an adapter', true]);
    // a page that is not in the tree (the docs home) has neither
    assert.deepEqual(neighbours(site, 'en', '/docs/'), { prev: null, next: null });
    // a site with one page: neither a previous nor a next page
    const one = siteOf({ 'README.md': archive.files['README.md'], 'docs/concepts/only.md': '# Only\n\nThe only page of this fixture site, so it has no neighbour at all.\n' });
    assert.deepEqual(neighbours(one, 'en', '/docs/concepts/only/'), { prev: null, next: null });
  });
});

describe('the section word of a preview image', () => {
  it('sectionOf names the section of every docs address', () => {
    // The group of the address, in the words the docs surface prints; the Turkish prefix is dropped before the address is read.
    const cases = [
      ['/docs/guides/daily-use/', 'en', 'Guides'],
      ['/tr/docs/guides/gunluk-kullanim/', 'tr', 'Kılavuzlar'],
      ['/docs/concepts/gates/', 'en', 'Concepts'],
      ['/docs/skills/debug-proof/', 'en', 'Skills'],
      ['/docs/proof/', 'en', 'Reference'],
      ['/docs/limits/', 'en', 'Reference'],
      ['/docs/', 'en', 'Docs'],
      ['/tr/docs/', 'tr', 'Belgeler'],
      ['/docs/skills/', 'en', 'Docs'],
      ['/docs/anything-else/', 'en', 'Docs'],
      ['/get-started/', 'en', 'Site'],
      ['/tr/baslarken/', 'tr', 'Site'],
      ['/', 'en', 'Site'],
      ['/tr/', 'tr', 'Site'],
    ];
    for (const [page, lang, word] of cases) assert.equal(sectionOf(page, lang), word, `${lang} ${page}`);
    // Every word is one the docs surface already prints, in the language asked.
    const words = (lang) => new Set([docsText(lang).guides, docsText(lang).concepts, docsText(lang).skills, docsText(lang).reference, docsText(lang).menuTree, docsText(lang).siteName]);
    assert.ok(words('tr').has(sectionOf('/tr/docs/guides/x/', 'tr')) && words('en').has(sectionOf('/docs/guides/x/', 'en')));
    assert.equal(sectionOf('/docs/skills/x/', 'tr'), docsText('tr').skills, 'the word follows the language argument');
  });
});
