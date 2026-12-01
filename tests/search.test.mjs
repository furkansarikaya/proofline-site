// Node tests for the build side of the docs search (TASK-057, GH-48): the pagefind dependency and the build script, the language indexes and the determinism of the
// Pagefind output on a small fixture site (tests/fixtures/search/), and the link check that must not count the files of /pagefind/ as pages. The widget in a browser
// under the real headers is tests/search.mjs (`npm run test:search`, ADR 0009); the built site is asserted by tests/site.test.mjs.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { checkLinks, hashTree, listFiles } from '../scripts/check-dist.mjs';
import { makeTempDir, removeTempDirs, sweepStale } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(root, 'tests', 'fixtures', 'search');
const BIN = join(root, 'node_modules', '.bin', 'pagefind');
const BUILD = 'node scripts/sync.mjs fetch && astro build && pagefind --site dist && node scripts/check-dist.mjs guards dist';
sweepStale();
after(removeTempDirs);

const packageJson = () => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

/** A fresh copy of the fixture site in a temp folder. */
function fixtureSite() {
  const dir = makeTempDir('proofline-site-search-');
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

/**
 * Runs the installed Pagefind over a site folder after removing its `pagefind/` folder. The binary used is the version package.json declares, so a test that runs
 * it proves the declared dependency and not whatever happens to be installed.
 */
function pagefind(dir) {
  assert.equal(packageJson().dependencies?.pagefind, '1.6.0', 'package.json declares pagefind 1.6.0');
  assert.equal(JSON.parse(readFileSync(join(root, 'node_modules', 'pagefind', 'package.json'), 'utf8')).version, '1.6.0', 'the installed pagefind is the declared version');
  rmSync(join(dir, 'pagefind'), { recursive: true, force: true });
  const run = spawnSync(BIN, ['--site', dir, '--quiet'], { cwd: root, encoding: 'utf8', timeout: 60000 });
  assert.equal(run.status, 0, `pagefind exits 0: ${run.stderr}`);
  return join(dir, 'pagefind');
}

/** The pages of one language index: the decoded fragments `fragment/<lang>_*.pf_fragment` as { url, content }. */
function indexed(bundle, lang) {
  const folder = join(bundle, 'fragment');
  return readdirSync(folder).filter((name) => name.startsWith(`${lang}_`)).map((name) => {
    const text = gunzipSync(readFileSync(join(folder, name))).toString('utf8');
    assert.ok(text.startsWith('pagefind_dcd'), `${name} is a pagefind fragment`);
    return JSON.parse(text.slice('pagefind_dcd'.length));
  });
}

describe('pagefind in the build', () => {
  it('package declares pagefind exactly and builds it between astro and guards', () => {
    const pkg = packageJson();
    assert.equal(pkg.dependencies?.pagefind, '1.6.0', 'dependencies.pagefind is the exact version 1.6.0');
    assert.match(pkg.dependencies?.pagefind ?? '', /^\d+\.\d+\.\d+$/, 'no range prefix');
    assert.equal(pkg.scripts.build, BUILD, 'the build runs pagefind after astro and before the guards');
    assert.equal(pkg.scripts['test:search'], 'node --test tests/search.mjs', 'the browser check has its own script');
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages?.['node_modules/pagefind']?.version, '1.6.0', 'the lock resolves pagefind to 1.6.0');
    assert.equal(lock.packages?.['']?.dependencies?.pagefind, '1.6.0', 'the lock root declares the same version');
  });

  it('pagefind indexes only marked fixture pages in their language', () => {
    const bundle = pagefind(fixtureSite());
    const entry = JSON.parse(readFileSync(join(bundle, 'pagefind-entry.json'), 'utf8'));
    assert.deepEqual(Object.keys(entry.languages).sort(), ['en', 'tr'], 'one index for en and one for tr');
    assert.ok(existsSync(join(bundle, 'pagefind.js')), 'pagefind.js is in the bundle');
    const en = indexed(bundle, 'en');
    const tr = indexed(bundle, 'tr');
    assert.deepEqual(en.map((page) => page.url), ['/en/page/'], 'the en index holds the English page only');
    assert.deepEqual(tr.map((page) => page.url), ['/tr/sayfa/'], 'the tr index holds the Turkish page only');
    assert.equal(entry.languages.en.page_count, 1);
    assert.equal(entry.languages.tr.page_count, 1);
    const words = [...en, ...tr].map((page) => page.content).join(' ');
    for (const outside of ['headerword', 'footerword', 'walrus', 'başlıksözcüğü', 'altbilgisözcüğü']) assert.ok(!words.includes(outside), `${outside} is outside the marked region, so it is not indexed`);
    assert.ok(en[0].content.includes('zebra') && tr[0].content.includes('günlük'), 'the marked text is indexed');
  });

  it('two pagefind runs on the same site give the same hash', () => {
    const dir = fixtureSite();
    const first = hashTree(pagefind(dir));
    const second = hashTree(pagefind(dir));
    assert.ok(first.files.length > 10, `the bundle holds files (${first.files.length})`);
    assert.deepEqual(second.files, first.files, 'the same paths with the same file hashes');
    assert.equal(second.digest, first.digest, 'the same sha256 over the sorted paths and contents');
  });

  it('link check count is the same with and without the pagefind files', () => {
    const dir = fixtureSite();
    const bundle = pagefind(dir);
    assert.deepEqual(listFiles(bundle).filter((file) => file.endsWith('.html')), [], 'pagefind writes no html file');
    const withBundle = checkLinks(dir);
    assert.deepEqual(withBundle.broken, [], 'every address of the fixture resolves with the bundle');
    assert.ok(withBundle.checked >= 3, `the check read the addresses of the fixture (${withBundle.checked})`);
    const bare = makeTempDir('proofline-site-search-');
    cpSync(dir, bare, { recursive: true, filter: (source) => !source.startsWith(join(dir, 'pagefind')) });
    assert.ok(!existsSync(join(bare, 'pagefind')) && statSync(bare).isDirectory(), 'the copy has no pagefind folder');
    const without = checkLinks(bare);
    assert.equal(without.checked, withBundle.checked, 'the count of checked addresses does not depend on the pagefind files');
    assert.ok(without.broken.every((line) => line.endsWith('/pagefind/pagefind.js')), 'without the bundle only the /pagefind/ reference is broken');
    assert.equal(without.broken.length, 1);
  });
});
