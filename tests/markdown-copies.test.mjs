// Node tests for the Markdown copies and llms.txt of the synced documents (TASK-052, AC-3 and AC-4): the copy function over fixture documents, the one combined
// error of the link map and the built site with its copies, its llms.txt and the local server of the build check.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENV_KEYS } from '../src/lib/indexing.ts';
import { loadSyncedSite, syncedRoutes } from '../src/lib/synced.ts';
import { blobId, buildLock, listing, serializeLock, treeText } from '../scripts/lib/lock.mjs';
import { loadLinkMap, siteAddress } from '../scripts/lib/linkmap.mjs';
import { markdownCopy } from '../scripts/lib/markdown-copy.mjs';
import { transformDocument } from '../scripts/lib/transform.mjs';
import { startServer } from '../scripts/serve-dist.mjs';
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
const fixtureText = (name) => readFileSync(join(root, 'tests', 'fixtures', 'markdown-copies', name), 'utf8');
const sourceOf = (path) => readFileSync(join(root, '.cache', 'sync', pin.commit, ...path.split('/')), 'utf8');
const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const caught = (fn) => {
  try { fn(); } catch (error) { return error; }
  return assert.fail('expected the call to throw');
};
const walk = (dir, prefix = '') => readdirSync(join(dir, prefix), { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? walk(dir, prefix === '' ? entry.name : `${prefix}/${entry.name}`) : [prefix === '' ? entry.name : `${prefix}/${entry.name}`]))
  .sort();

/** A rewrite that maps the written targets of the table and leaves every other target as it is, as the link map does for absolute targets and pure anchors. */
function mapping(table) {
  const calls = [];
  const rewrite = (url, info) => {
    calls.push({ url, kind: info.kind, line: info.line, path: info.path });
    return table[url] ?? url;
  };
  return { rewrite, calls };
}

// ---- the copy function ----------------------------------------------------------------------------------------------------------------------------------

describe('markdown copy', () => {
  it('a document without relative links is copied byte for byte', () => {
    const source = fixtureText('plain.md');
    const { rewrite, calls } = mapping({});
    const copy = markdownCopy('docs/guides/plain.md', source, rewrite);
    assert.equal(copy, source, 'the copy equals the source, frontmatter and comments included');
    assert.ok(copy.includes('<!-- first comment, kept as upstream wrote it -->') && copy.includes('<!--   a second comment\n   over two lines   -->'), 'both comments are as written');
    assert.deepEqual(calls.map((call) => call.url), ['https://example.com/a?x=1#frag', '#section', 'https://example.org/'], 'only the targets of real links reach the rewrite, never the fence');
  });

  it('only the three link targets change', () => {
    const source = fixtureText('links.md');
    const table = {
      '../concepts/workflow.md': '/docs/concepts/workflow/',
      '../guides/daily-use.md': '/docs/guides/daily-use/',
      '../concepts/workflow.md#real-output': '/docs/concepts/workflow/#real-output',
    };
    const { rewrite, calls } = mapping(table);
    const copy = markdownCopy('docs/guides/links.md', source, rewrite);
    const expected = source
      .replace('(../concepts/workflow.md) and', `(${table['../concepts/workflow.md']}) and`)
      .replace('(../guides/daily-use.md)', `(${table['../guides/daily-use.md']})`)
      .replace('(../concepts/workflow.md#real-output)', `(${table['../concepts/workflow.md#real-output']})`);
    assert.notEqual(expected, source, 'the expected text differs from the source');
    assert.equal(copy, expected, 'the copy differs from the source in the three targets and nowhere else');
    const changed = copy.split('\n').map((line, i) => (line === source.split('\n')[i] ? null : i + 1)).filter((line) => line !== null);
    assert.deepEqual(changed, [9, 13, 15], 'three lines differ: the paragraph, the table cell and the anchor link');
    assert.ok(copy.includes('[stays in the fence](../concepts/workflow.md)'), 'the same target inside a fence is code and stays');
    assert.ok(copy.includes('(#links-fixture)') && copy.includes('(https://example.com/x)'), 'a pure anchor and an absolute link stay');
    assert.deepEqual(calls.map((call) => [call.url, call.kind, call.line]), [
      ['../concepts/workflow.md', 'link', 9],
      ['https://example.com/x', 'link', 9],
      ['../guides/daily-use.md', 'link', 13],
      ['../concepts/workflow.md#real-output', 'link', 15],
      ['#links-fixture', 'link', 15],
    ]);
    assert.ok(calls.every((call) => call.path === 'docs/guides/links.md'), 'the rewrite is told the repository path');
  });

  it('only link and image targets change in text with CRLF, angle brackets, references and a byte order mark', () => {
    const table = { 'a.md': '/A/', 'b.md#x': '/B/#x', 'c.png': '/C.png', 'd d.md': '/D%20D/', 'e.md': '/E/' };
    const source = `﻿---\r\ntitle: x\r\n---\r\n\r\n# Title\r\n\r\n[a](a.md "title") [b](<b.md#x>) ![img](c.png)\r\n\r\n[d](<d d.md>) [ref][r] [e]\r\n\r\n[r]: e.md\r\n[e]: https://example.com/\r\n\r\n    [indented](a.md)\r\n`;
    const { rewrite } = mapping(table);
    const copy = markdownCopy('docs/guides/x.md', source, rewrite);
    assert.equal(copy, source
      .replace('(a.md "title")', '(/A/ "title")')
      .replace('(<b.md#x>)', '(</B/#x>)')
      .replace('(c.png)', '(/C.png)')
      .replace('(<d d.md>)', '(</D%20D/>)')
      .replace('[r]: e.md', '[r]: /E/'));
    assert.ok(copy.startsWith('﻿---\r\n') && copy.includes('\r\n\r\n    [indented](a.md)\r\n'), 'the byte order mark, the CRLF line ends and the indented code are as they were');
  });

  it('an unsafe or throwing rewrite is an error that names the document and the line', () => {
    const unsafe = caught(() => markdownCopy('docs/guides/x.md', 'a\n\n[x](y.md)\n', () => 'javascript:alert(1)'));
    assert.match(unsafe.message, /^markdown-copy: docs\/guides\/x\.md:3: rewrite returned an unsafe target$/);
    const notText = caught(() => markdownCopy('docs/guides/x.md', '[x](y.md)\n', () => 5));
    assert.match(notText.message, /^markdown-copy: docs\/guides\/x\.md:1: rewrite returned an unsafe target$/);
    assert.throws(() => markdownCopy('', 'x', (url) => url), /^Error: markdown-copy: \(invalid path\): path must be a non-empty string$/);
    assert.throws(() => markdownCopy('a.md', 'x', null), /^Error: markdown-copy: a\.md: rewrite must be a function$/);
  });
});

// ---- the combined error of the link map ---------------------------------------------------------------------------------------------------------------

/** A project folder with the archive of the fixture (pin, lock, cache): `extra` adds documents to the base set. */
function writeArchive(dir, files) {
  const entries = Object.entries(files).map(([path, text]) => ({ path, type: 'blob', data: Buffer.from(text) }));
  put(join(dir, 'sync', 'pin.json'), `${JSON.stringify({ commit: archive.commit, tag: archive.tag })}\n`);
  put(join(dir, 'sync', 'lock.json'), serializeLock(buildLock(archive.commit, entries)));
  put(join(dir, '.cache', 'sync', archive.commit, 'listing.tsv'), treeText(listing(entries)));
  for (const [path, text] of Object.entries(files)) put(join(dir, '.cache', 'sync', archive.commit, ...path.split('/')), text);
}

function fixtureFiles(extra = {}) {
  const files = padded({ ...archive.files, ...extra });
  const fill = (text) => text.replace(/\{\{blob:([^}]+)\}\}/g, (_, path) => blobId(Buffer.from(files[path])));
  files['docs/guides/tr/gunluk-kullanim.md'] = padTr(fill(archive.turkish.daily.fresh));
  files['docs/guides/tr/prompt-katalogu.md'] = padTr(fill(archive.turkish.prompt));
  return files;
}

describe('combined link error', () => {
  it('a broken relative link stops the build with the combined error', () => {
    const dir = makeTempDir('proofline-site-synced-');
    writeArchive(dir, fixtureFiles(archive.broken));
    const error = caught(() => loadSyncedSite(dir, { register: false, warn: () => {} }));
    assert.match(error.message, new RegExp(`^linkmap: 2 broken link\\(s\\) at commit ${archive.commit}: `), 'one error that counts both links, each once although the page and its copy both read it');
    assert.ok(error.message.includes('\ndocs/guides/broken-a.md:3: missing-a.md'), 'the first broken link is named with its file and line');
    assert.ok(error.message.includes('\ndocs/concepts/broken-b.md:5: ../../nothing/gone/'), 'the second broken link is named with its file and line');
    assert.equal(error.broken.length, 2, 'two entries in the error');

    // the same archive without the two documents builds, so the error came from them alone
    const clean = makeTempDir('proofline-site-synced-');
    writeArchive(clean, fixtureFiles());
    const site = loadSyncedSite(clean, { register: false, warn: () => {} });
    assert.equal(site.entries.length, syncedRoutes(JSON.parse(readFileSync(join(clean, 'sync', 'lock.json'), 'utf8'))).length, 'one entry for each route of the lock');
  });
});

// ---- the built site ---------------------------------------------------------------------------------------------------------------------------------------

const scrubbed = () => {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  return env;
};

let built = null;
/** The real site from the committed lock and pin, built once after the fetch. */
function real() {
  if (built === null) {
    const fetch = spawnSync(process.execPath, [join(root, 'scripts', 'sync.mjs'), 'fetch'], { cwd: root, env: scrubbed(), encoding: 'utf8', timeout: 180000 });
    assert.equal(fetch.status, 0, `the fetch of the pinned documents exits 0: ${(fetch.stdout ?? '') + (fetch.stderr ?? '')}`.slice(-400));
    // A project folder of its own (source, scripts, pin, lock, the primed cache): its `.astro` folder is its own, so the build never races with another test file.
    const dir = makeTempDir('proofline-site-synced-');
    for (const name of ['src', 'scripts', 'sync', 'public']) cpSync(join(root, name), join(dir, name), { recursive: true });
    for (const name of ['astro.config.mjs', 'package.json']) cpSync(join(root, name), join(dir, name));
    mkdirSync(join(dir, 'node_modules'), { recursive: true });
    for (const name of readdirSync(join(root, 'node_modules')).filter((entry) => !entry.startsWith('.'))) symlinkSync(join(root, 'node_modules', name), join(dir, 'node_modules', name));
    symlinkSync(join(root, '.cache'), join(dir, '.cache'));
    const out = join(makeTempDir('proofline-site-'), 'dist');
    const run = spawnSync(process.execPath, [join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build', '--outDir', out], { cwd: dir, env: scrubbed(), encoding: 'utf8', timeout: 600000 });
    built = { status: run.status, output: `${run.stdout ?? ''}\n${run.stderr ?? ''}`, out };
  }
  assert.equal(built.status, 0, `the real build exits 0: ${built.output.slice(-600)}`);
  return built;
}

/** Requests every address from the server of `dir` and returns one problem line for each that does not answer 200 with the bytes of its file. */
async function listedProblems(dir, addresses) {
  const server = await startServer({ root: dir });
  const problems = [];
  try {
    for (const address of addresses) {
      const response = await fetch(`${server.url}${address}`);
      const body = Buffer.from(await response.arrayBuffer());
      const file = join(dir, ...address.split('/').filter(Boolean));
      if (response.status !== 200) problems.push(`${address} answers ${response.status}`);
      else if (!existsSync(file) || !body.equals(readFileSync(file))) problems.push(`${address} does not answer with the bytes of its file`);
    }
  } finally {
    await server.close();
  }
  return problems;
}

describe('built copies', () => {
  it('the built site holds one Markdown copy per manifest entry and a complete llms.txt', { timeout: 900000 }, async () => {
    const { out } = real();
    const routes = syncedRoutes(lock);
    assert.ok(routes.length > 0, 'the lock has synced pages');
    const files = walk(out);
    const copies = files.filter((file) => file.endsWith('.md'));
    assert.equal(copies.length, routes.length, 'one .md file for each manifest entry, no more');
    assert.deepEqual(copies, routes.map((address) => `${address.slice(1, -1)}.md`).sort(), 'each copy is at its page address with .md instead of the trailing slash');
    for (const file of ['docs/guides/daily-use.md', 'docs/concepts/workflow.md', 'docs/proof.md', 'docs/skills/tdd-proof.md', 'tr/docs/guides/gunluk-kullanim.md']) assert.ok(existsSync(join(out, file)), `${file} exists`);
    assert.ok(files.every((file) => !file.endsWith('/index.md') && file !== 'index.md'), 'no index.md');
    for (const file of ['index.md', 'tr/index.md', 'get-started.md', 'trust.md', 'claude-code-and-codex.md', 'contact.md', '404.md', 'docs.md']) assert.ok(!existsSync(join(out, file)), `no copy ${file}`);

    // every copy is the upstream text with the link targets of the link map
    const map = loadLinkMap(join(root, 'sync', 'pin.json'), join(root, 'sync', 'lock.json'), join(root, '.cache', 'sync'), { warn: () => {} });
    const titles = new Map();
    for (const path of lock.files.filter((file) => file.role === 'page').map((file) => file.path)) {
      const address = siteAddress(path);
      const copy = readFileSync(join(out, `${address.slice(1, -1)}.md`), 'utf8');
      assert.equal(copy, markdownCopy(path, sourceOf(path), map.rewrite), `${address}: the copy is the markdownCopy of the cached file`);
      titles.set(`${address.slice(0, -1)}.md`, transformDocument(path, sourceOf(path)).headings.find((heading) => heading.depth === 1).text);
    }
    assert.equal(map.finish(), undefined);

    // llms.txt: the first line, one sorted line for each entry
    const lines = readFileSync(join(out, 'llms.txt'), 'utf8').split('\n');
    assert.equal(lines[0], '# proofline');
    assert.equal(lines[lines.length - 1], '', 'the file ends with a line feed');
    const entries = lines.slice(1, -1);
    assert.equal(entries.length, routes.length, 'one line for each manifest entry');
    const listed = entries.map((line) => {
      const match = /^- \[(.*)\]\((\/[^)]+\.md)\)$/.exec(line);
      assert.ok(match, `${line} is a list line with a title and a root-relative Markdown address`);
      return { title: match[1].replace(/\\([\\[\]])/g, '$1'), address: match[2] };
    });
    assert.deepEqual(listed.map((item) => item.address), [...listed.map((item) => item.address)].sort(), 'the lines are sorted by address');
    assert.deepEqual(listed.map((item) => item.address), routes.map((address) => `${address.slice(0, -1)}.md`).sort(), 'every manifest entry is listed once');
    for (const item of listed) assert.equal(item.title, titles.get(item.address), `${item.address}: the title is the document H1`);

    // every listed address answers 200 with the bytes of its file, and a missing one is named
    assert.deepEqual(await listedProblems(out, listed.map((item) => item.address)), []);
    const gap = makeTempDir('proofline-site-');
    put(join(gap, 'docs', 'present.md'), '# present\n');
    assert.deepEqual(await listedProblems(gap, ['/docs/present.md', '/docs/absent.md']), ['/docs/absent.md answers 404'], 'a listed address missing from dist is named');
  });
});
