// Node tests for the link map of the synced documents (TASK-051, C16 scripts/lib/linkmap.mjs): the address of every relative link and image of a synced
// document, and the one error that lists every broken link. The archive is a small fixture (tests/fixtures/linkmap/archive.json); the listing is built with
// the functions of lock.mjs, the documents are rendered with the transform and the output is read with cheerio.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { buildLock, listing, serializeLock, treeText } from '../scripts/lib/lock.mjs';
import { roleOf } from '../scripts/lib/sync-set.mjs';
import { transformDocument } from '../scripts/lib/transform.mjs';
import { REPOSITORY, createLinkMap, loadLinkMap, siteAddress } from '../scripts/lib/linkmap.mjs';
import { makeTempDir } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'linkmap', 'archive.json'), 'utf8'));
const COMMIT = fixture.commit;
const entries = Object.entries(fixture.files).map(([path, text]) => ({ path, type: 'blob', data: Buffer.from(text) }));
const LISTING = treeText(listing(entries));
const PAGES = entries.map((entry) => entry.path).filter((path) => roleOf(path) === 'page');
const BLOB = `${REPOSITORY}/blob/${COMMIT}`;
const TREE = `${REPOSITORY}/tree/${COMMIT}`;

/** A map over the fixture archive, with the warnings and the page reads it caused. */
function makeMap() {
  const warnings = [];
  const reads = [];
  const readPage = (path) => { reads.push(path); return fixture.files[path]; };
  const map = createLinkMap({ commit: COMMIT, pages: PAGES, listing: LISTING, readPage }, { warn: (message) => warnings.push(message) });
  return { map, warnings, reads };
}

/** The output of the transform for a fixture document, with the map's rewrite. */
const render = (map, path) => transformDocument(path, fixture.files[path], { rewrite: map.rewrite });
const hrefsOf = (html) => load(html)('a').map((_, a) => a.attribs.href).get();
const caught = (fn) => { try { fn(); } catch (error) { return error; } return assert.fail('expected the call to throw'); };

describe('link map', () => {
  it('maps links inside the synced set to site pages', () => {
    const { map } = makeMap();
    const guide = hrefsOf(render(map, 'docs/guides/daily-use.md').html);
    assert.deepEqual(guide.slice(0, 6), [
      '/docs/concepts/workflow/',
      '/docs/concepts/workflow/#real-output',
      '/docs/guides/existing-project/',
      '/docs/skills/tdd-proof/',
      '/docs/proof/',
      '/docs/limits/',
    ]);
    const turkish = hrefsOf(render(map, 'docs/guides/tr/gunluk-kullanim.md').html);
    assert.deepEqual(turkish, ['/docs/guides/daily-use/', '/tr/docs/guides/prompt-katalogu/']);
    const suffix = hrefsOf(render(map, 'docs/guides/suffix.md').html);
    assert.deepEqual(suffix.slice(0, 2), ['/docs/concepts/workflow/?x=1', '/docs/concepts/workflow/?x=1#real-output']);
    assert.equal(map.finish(), undefined);
  });

  it('maps targets outside the synced set to GitHub blob and tree addresses', () => {
    const { map } = makeMap();
    const { html } = render(map, 'docs/guides/daily-use.md');
    assert.equal(COMMIT.length, 40);
    assert.deepEqual(hrefsOf(html).slice(6), [
      `${BLOB}/references/x.md#part`,
      `${BLOB}/docs/decisions.md`,
      `${TREE}/assets`,
      `${BLOB}/README.md`,
      `${BLOB}/docs/assets/img.png`,
    ]);
    assert.equal(load(html)('img').length, 0);
    assert.deepEqual(hrefsOf(render(map, 'docs/guides/suffix.md').html).slice(2), [
      `${BLOB}/README.md?x=1`,
      `${BLOB}/README.md?x=1#frag`,
      `${TREE}/assets?x=1`,
      `${TREE}/assets?x=1#frag`,
    ]);
    assert.equal(map.finish(), undefined);
  });

  it('finish throws one error listing every broken link', () => {
    const { map } = makeMap();
    for (const path of ['docs/guides/broken-file.md', 'docs/guides/broken-dir.md', 'docs/guides/broken-image.md', 'docs/guides/clean.md']) render(map, path);
    render(map, 'docs/guides/broken-file.md');
    const error = caught(() => map.finish());
    assert.ok(error instanceof Error);
    const lines = error.message.split('\n');
    assert.equal(lines[0], `linkmap: 3 broken link(s) at commit ${COMMIT}: the target does not exist in the archive or leaves the repository root`);
    assert.deepEqual(lines.slice(1), [
      'docs/guides/broken-dir.md:3: ../../nothing/',
      'docs/guides/broken-file.md:3: missing.md',
      'docs/guides/broken-image.md:3: ../assets/gone.png',
    ]);
    assert.deepEqual(error.broken, [
      { file: 'docs/guides/broken-dir.md', line: 3, link: '../../nothing/' },
      { file: 'docs/guides/broken-file.md', line: 3, link: 'missing.md' },
      { file: 'docs/guides/broken-image.md', line: 3, link: '../assets/gone.png' },
    ]);
    assert.ok(!error.message.includes('clean.md'));
  });

  it('a path that leaves the repository root is a missing target', () => {
    const { map } = makeMap();
    for (const path of ['docs/guides/overflow.md', 'docs/guides/tr/overflow.md']) render(map, path);
    const root = hrefsOf(render(map, 'docs/guides/daily-use.md').html);
    assert.ok(root.includes(`${BLOB}/README.md`));
    const error = caught(() => map.finish());
    assert.deepEqual(error.broken, [
      { file: 'docs/guides/overflow.md', line: 3, link: '../../../outside.md' },
      { file: 'docs/guides/overflow.md', line: 5, link: '../../../docs/guides/daily-use.md' },
      { file: 'docs/guides/tr/overflow.md', line: 3, link: '../../../../outside.md' },
    ]);
    assert.equal(error.message.split('\n').length, 4);
  });

  it('leaves absolute targets alone and only warns for a missing fragment', () => {
    const { map, warnings, reads } = makeMap();
    const absolute = hrefsOf(render(map, 'docs/guides/absolute.md').html);
    assert.deepEqual(absolute, ['https://example.com/a', 'mailto:a@example.com', '#heading', '//host/x']);
    assert.deepEqual(reads, []);
    assert.equal(map.finish(), undefined);
    assert.deepEqual(warnings, []);

    const fragment = hrefsOf(render(map, 'docs/guides/fragment.md').html);
    assert.deepEqual(fragment, ['/docs/concepts/workflow/#no-such-heading', '/docs/concepts/workflow/#real-output']);
    assert.equal(map.finish(), undefined);
    assert.deepEqual(warnings, ['linkmap: warning: docs/guides/fragment.md:3: ../concepts/workflow.md#no-such-heading: no heading with id "no-such-heading" in docs/concepts/workflow.md']);
    assert.deepEqual(reads, ['docs/concepts/workflow.md']);
  });

  it('loadLinkMap reads the pinned cache and verifies the listing hash', () => {
    const dir = makeTempDir('proofline-site-linkmap-');
    const pinFile = join(dir, 'sync', 'pin.json');
    const lockFile = join(dir, 'sync', 'lock.json');
    const cacheRoot = join(dir, '.cache', 'sync');
    const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
    put(pinFile, `${JSON.stringify({ commit: COMMIT, tag: null })}\n`);
    put(lockFile, serializeLock(buildLock(COMMIT, entries)));
    put(join(cacheRoot, COMMIT, 'listing.tsv'), LISTING);
    for (const [path, text] of Object.entries(fixture.files)) put(join(cacheRoot, COMMIT, ...path.split('/')), text);

    const loaded = loadLinkMap(pinFile, lockFile, cacheRoot, { warn: () => {} });
    const expected = hrefsOf(render(makeMap().map, 'docs/guides/daily-use.md').html);
    assert.deepEqual(hrefsOf(render(loaded, 'docs/guides/daily-use.md').html), expected);
    assert.equal(loaded.finish(), undefined);

    put(join(cacheRoot, COMMIT, 'listing.tsv'), `${LISTING}extra.md\tblob\t${'0'.repeat(40)}\n`);
    const changed = caught(() => loadLinkMap(pinFile, lockFile, cacheRoot, { warn: () => {} }));
    assert.match(changed.message, /^linkmap: \.cache\/sync\/0123456789abcdef0123456789abcdef01234567\/listing\.tsv: sha256 differs from tree_sha256 of sync\/lock\.json$/);

    put(join(cacheRoot, COMMIT, 'listing.tsv'), LISTING);
    put(pinFile, `${JSON.stringify({ commit: 'f'.repeat(40), tag: null })}\n`);
    const mismatch = caught(() => loadLinkMap(pinFile, lockFile, cacheRoot, { warn: () => {} }));
    assert.match(mismatch.message, /^linkmap: sync\/lock\.json commit /);

    put(pinFile, `${JSON.stringify({ commit: COMMIT, tag: null })}\n`);
    const absent = caught(() => loadLinkMap(join(dir, 'sync', 'absent.json'), lockFile, cacheRoot, { warn: () => {} }));
    assert.equal(absent.message, 'linkmap: sync/pin.json: cannot read as JSON (ENOENT)');
    put(pinFile, '{ not json');
    const brokenPin = caught(() => loadLinkMap(pinFile, lockFile, cacheRoot, { warn: () => {} }));
    assert.match(brokenPin.message, /^linkmap: sync\/pin\.json: cannot read as JSON \(.+\)$/);
    put(pinFile, `${JSON.stringify({ commit: COMMIT, tag: null })}\n`);
    put(lockFile, '{ not json');
    const brokenLock = caught(() => loadLinkMap(pinFile, lockFile, cacheRoot, { warn: () => {} }));
    assert.match(brokenLock.message, /^linkmap: sync\/lock\.json: cannot read as JSON \(.+\)$/);
  });

  it('siteAddress covers the address table and null elsewhere', () => {
    const table = {
      'docs/guides/daily-use.md': '/docs/guides/daily-use/',
      'docs/guides/tr/gunluk-kullanim.md': '/tr/docs/guides/gunluk-kullanim/',
      'docs/concepts/workflow.md': '/docs/concepts/workflow/',
      'docs/proof.md': '/docs/proof/',
      'docs/limits.md': '/docs/limits/',
      'skills/tdd-proof/SKILL.md': '/docs/skills/tdd-proof/',
    };
    for (const [path, address] of Object.entries(table)) assert.equal(siteAddress(path), address, path);
    for (const path of ['README.md', 'docs/decisions.md', 'docs/guides/tr/a/b.md', 'docs/guides/a.txt', 'skills/a/b/SKILL.md', 'skills/tdd-proof/README.md', 'docs/guides/.md', 'x/docs/proof.md', '']) {
      assert.equal(siteAddress(path), null, path);
    }
  });
});
