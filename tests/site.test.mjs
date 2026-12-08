// Node tests for the static site skeleton (TASK-001) and the page head contract (TASK-004). This is the only file that builds the real dist/.
// The "built site" group builds once, then asserts the real output; the other tests use fixtures generated in temp directories.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { load } from 'cheerio';
import YAML from 'yaml';
import { startServer } from '../scripts/serve-dist.mjs';
import { ENV_KEYS } from '../src/lib/indexing.ts';
import { syncedRoutes } from '../src/lib/synced.ts';
import { makeTempDir, removeTempDirs, sweepStale } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
// The synced pages (TASK-052): the html file of every route of the committed lock, so no count is typed here.
const SYNCED = syncedRoutes(JSON.parse(readFileSync(join(root, 'sync', 'lock.json'), 'utf8'))).map((address) => `${address.slice(1)}index.html`);
const PAGES = ['index.html', 'tr/index.html', '404.html', 'get-started/index.html', 'tr/baslarken/index.html', 'claude-code-and-codex/index.html', 'tr/claude-code-ve-codex/index.html', 'contact/index.html', 'tr/iletisim/index.html'];
// The docs home pages and the catalogue (TASK-054): site-written pages on the docs layout, so each holds the docs script and nothing else, like a synced page.
const DOCS_PAGES = ['docs/index.html', 'tr/docs/index.html', 'docs/skills/index.html'];
// The trust pages (TASK-055): site pages in the menu, so each holds the controls script only, like the contact pages.
const TRUST_PAGES = ['trust/index.html', 'tr/guven/index.html'];
// The script rule (TASK-005, TASK-021, TASK-023, TASK-026): the two home pages hold the JSON-LD block and the controls script, the two get-started pages, the two Claude Code and Codex pages
// and the two contact pages hold the controls script only (the header theme button needs it), named by address and never by a pattern; every other page holds no script.
const HOMES = { 'index.html': 'en', 'tr/index.html': 'tr' };
const CONTROLS_ONLY = new Set(['get-started/index.html', 'tr/baslarken/index.html', 'claude-code-and-codex/index.html', 'tr/claude-code-ve-codex/index.html', 'contact/index.html', 'tr/iletisim/index.html', ...TRUST_PAGES]);
const ORIGIN = 'https://proofline.technology';
const BRAND = {
  en: 'proofline: a deterministic engineering team for Claude Code and Codex',
  tr: 'proofline: Claude Code ve Codex için deterministik bir mühendislik ekibi',
};
const PHRASE = { en: 'a deterministic engineering team for Claude Code and Codex', tr: 'Claude Code ve Codex için deterministik bir mühendislik ekibi' };
const SKIP_LINE = 'performance checks skipped: the Lighthouse budgets arrive with the performance task';

sweepStale();
after(removeTempDirs);

/** Text of a file under the repository root, or '' when it is absent (so a missing file fails an assertion). */
function read(rel) {
  const file = join(root, rel);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

/** Parsed page from dist, or null when absent. */
function page(rel) {
  const file = join(dist, rel);
  return existsSync(file) ? load(readFileSync(file, 'utf8')) : null;
}

/** The problems of the title rule of the not-found page: the English title, og:title the page title and the name, no evidence word. */
function notFoundTitleProblems($) {
  const problems = [];
  const title = $('title').text();
  const og = $('meta[property="og:title"]').attr('content') ?? '';
  if (title !== `Page not found | ${BRAND.en}`) problems.push(`the title is "${title}"`);
  if (og !== 'Page not found · proofline') problems.push(`og:title is "${og}"`);
  if (/evidence|kanıt|kanit/i.test(title) || /evidence|kanıt|kanit/i.test(og)) problems.push('the title holds an evidence word');
  return problems;
}

/** The problems of the block rule of the not-found page: one English block and one Turkish block in main, each with its heading and its home link. */
function notFoundBlockProblems($) {
  const problems = [];
  if ($('main [lang]').length !== 2) problems.push(`main holds ${$('main [lang]').length} elements with a lang`);
  const en = $('main [lang="en"]');
  const tr = $('main [lang="tr"]');
  if (en.length !== 1 || tr.length !== 1) return [...problems, 'main does not hold one block of each language'];
  if (en.find('[lang]').length + tr.find('[lang]').length > 0) problems.push('a block holds an element with its own lang');
  if ($('h1').length !== 1 || en.find('h1').text().trim() !== 'Page not found') problems.push('the English block has no H1 "Page not found"');
  if (tr.find('h2').text().trim() !== 'Sayfa bulunamadı') problems.push('the Turkish block has no H2 with its heading');
  if (en.find('a[href="/"]').length !== 1) problems.push('the English block has no link to /');
  if (tr.find('a[href="/tr/"]').length !== 1) problems.push('the Turkish block has no link to /tr/');
  if (en.find('a[href^="/tr/"]').length > 0 || tr.find('a[href="/"]').length > 0) problems.push('a block links to the home page of the other language');
  return problems;
}

/** The ordered head structure of a page: charset, viewport, robots meta and title, whatever else the head holds. */
function headSignature($) {
  const wanted = ['meta[charset]', 'meta[name=viewport]', 'meta[name=robots]', 'title'];
  return $('head').children().toArray()
    .map((el) => {
      if (el.tagName === 'meta') return el.attribs.charset !== undefined ? 'meta[charset]' : `meta[name=${el.attribs.name}]`;
      return el.tagName;
    })
    .filter((s) => wanted.includes(s));
}

/** Every file under dir as a sorted list of POSIX relative paths. */
function walk(dir, prefix = '') {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const rel = prefix === '' ? name : `${prefix}/${name}`;
    if (statSync(join(dir, name)).isDirectory()) out.push(...walk(join(dir, name), rel));
    else out.push(rel);
  }
  return out.sort();
}

/** A temp directory holding the given files ({ 'a/b.html': 'text' }); removed after the run. */
function makeTree(files) {
  const dir = makeTempDir('proofline-site-');
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

/** Run a node script from the repository root. */
function node(args) {
  // A child that hangs ends in a failed assertion after 30 s; a synchronous child is never interrupted by a test timeout, and the 5 minute limit of the CI job would cancel the whole step instead.
  const r = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 30000 });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

const minimalWorkflow = (uses) => `name: fixture\non: push\npermissions:\n  contents: read\njobs:\n  verify:\n    runs-on: ubuntu-24.04\n    steps:\n      - ${uses}\n`;

// A passing driver run takes about 0.1 s; this deadline only bounds a hang and is never waited out by a passing run.
const DRIVER_DEADLINE_MS = 15000;

/** `promise`, or a rejection as soon as `deadline` aborts; the wait itself is the promise's event, never a poll. */
function beforeDeadline(promise, deadline) {
  if (deadline.aborted) return Promise.reject(deadline.reason);
  return new Promise((resolve, reject) => {
    const stop = () => reject(deadline.reason);
    deadline.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => deadline.removeEventListener('abort', stop));
  });
}

/** A TCP server on a free local port for one driver. The driver writes its pid on the socket, because a `node --test` runner can hold a short stdout line back; the OS closes the socket when the driver process ends, so that end is an event. */
async function listenForDriver() {
  let reportPid;
  let reportEnd;
  const pid = new Promise((resolve) => { reportPid = resolve; });
  const ended = new Promise((resolve) => { reportEnd = resolve; });
  let open = false;
  const server = createServer((socket) => {
    open = true;
    let text = '';
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      text += chunk.toString();
      const match = /^(\d+)\n/.exec(text);
      if (match) reportPid(Number(match[1]));
    });
    socket.once('close', () => { open = false; reportEnd(); });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, pid, ended, isOpen: () => open, close: () => server.close() };
}

/** A `node --test` child with its own temp root; every wait is an event bounded by `deadline`, and the runner and driver this call started are always ended by their pids. */
async function runDriver(prefix, signal, target = 'runner', failure = '', { deadline = AbortSignal.timeout(DRIVER_DEADLINE_MS), onPid } = {}) {
  const privateDir = makeTempDir('proofline-site-');
  const helper = pathToFileURL(join(root, 'tests/temp-dirs.mjs')).href;
  const driver = join(privateDir, 'driver.mjs');
  const listener = await listenForDriver();
  writeFileSync(driver, `import { test, after } from 'node:test';\nimport { connect } from 'node:net';\nimport { makeTempDir, removeTempDirs } from '${helper}';\nafter(removeTempDirs);\ntest('driver', async () => { makeTempDir('${prefix}'); await new Promise((resolve) => { const socket = connect(${listener.port}, '127.0.0.1'); socket.unref(); socket.write(process.pid + '\\n', resolve); }); ${failure || 'await new Promise(() => {});'} });\n`);
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const child = spawn(process.execPath, ['--test', driver], { env: { ...env, TMPDIR: privateDir }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output += chunk.toString(); });
  const closed = new Promise((resolve) => child.once('close', (code, endedBy) => resolve({ code, endedBy })));
  const exitedFirst = closed.then((exit) => { throw new Error(`driver runner exited (${exit.code ?? exit.endedBy}) before the driver reported its pid:\n${output}`); });
  let filePid = null;
  let step = 'the driver pid';
  const endBoth = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    if (filePid !== null && listener.isOpen()) {
      try { process.kill(filePid, 'SIGKILL'); } catch { /* it ended between the close check and the kill */ }
    }
    // SIGKILL cannot be caught, so both events follow.
    const runner = await closed;
    if (filePid !== null) await listener.ended;
    return { runner, driver: filePid !== null };
  };
  try {
    filePid = await beforeDeadline(Promise.race([listener.pid, exitedFirst]), deadline);
    onPid?.(filePid);
    if (signal) process.kill(target === 'runner' ? child.pid : filePid, signal);
    step = 'the runner exit';
    const exit = await beforeDeadline(closed, deadline);
    step = 'the driver exit';
    await beforeDeadline(listener.ended, deadline); // the file process outlives a signalled runner; its socket closes when it ends
    return { exit, leftovers: readdirSync(privateDir).filter((name) => name.startsWith(prefix)) };
  } catch (error) {
    const ended = await endBoth();
    if (!deadline.aborted) throw Object.assign(error, { ended });
    throw Object.assign(new Error(`driver wait passed its deadline while waiting for ${step}; ended runner ${child.pid} and driver ${filePid ?? '(pid not reported)'} by their pids\n${output}`), { ended });
  } finally {
    listener.close();
  }
}

/** The file process of a `node --test` run whose runner died: its output pipes are closed on this side, then its stdin ends; that event is what makes it write. */
async function runBrokenPipeDriver() {
  const privateDir = makeTempDir('proofline-site-');
  const helper = pathToFileURL(join(root, 'tests/temp-dirs.mjs')).href;
  const driver = join(privateDir, 'driver.mjs');
  writeFileSync(driver, `import { test, after } from 'node:test';\nimport { makeTempDir, removeTempDirs } from '${helper}';\nafter(removeTempDirs);\ntest('driver', async () => { makeTempDir('proofline-site-'); console.log('READY'); await new Promise((resolve) => { process.stdin.on('end', () => { console.log('closed'); resolve(); }); process.stdin.resume(); }); });\n`);
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const child = spawn(process.execPath, [driver], { env: { ...env, NODE_TEST_CONTEXT: 'child-v8', TMPDIR: privateDir }, stdio: ['pipe', 'pipe', 'pipe'] });
  const closed = new Promise((resolve) => child.once('close', (code, endedBy) => resolve({ code, endedBy })));
  child.stderr.resume();
  await new Promise((resolve) => {
    let seen = '';
    child.stdout.on('data', (chunk) => {
      seen += chunk.toString('latin1');
      if (seen.includes('READY')) resolve();
    });
  });
  child.stdout.destroy();
  child.stderr.destroy();
  child.stdin.destroy(); // the file process reads the end of its stdin, then writes to the pipes closed above
  const exit = await closed;
  return { exit, leftovers: readdirSync(privateDir).filter((name) => name.startsWith('proofline-site-')) };
}

/** The clock of the sweep test, a fixed value in the past: the directories it ages are older than three hours against the clock of the file process that sweeps them. */
const SWEEP_NOW = 1_700_000_000_000;
// The body of the `test` script of package.json: the spec output as before plus one line per test file with its wall time (tests/file-times.mjs). CI runs it as `npm test`; its timeout stays 5 minutes.
const TEST_SCRIPT = 'node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=./tests/file-times.mjs --test-reporter-destination=stdout';

/** Run a real test file with no test selected, in a private TMPDIR holding old and new prefixed directories; returns what is left in it. */
async function runFileSweep(file, now = Date.now()) {
  const privateDir = makeTempDir('proofline-site-');
  const old = new Date(now - 3 * 60 * 60 * 1000);
  for (const name of ['proofline-site-stale', 'proofline-axe-stale', 'x-proofline-site-stale', 'x-proofline-axe-stale']) {
    mkdirSync(join(privateDir, name));
    utimesSync(join(privateDir, name), old, old);
  }
  mkdirSync(join(privateDir, 'proofline-site-fresh'));
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  // The run is ended after 50 s, under the 60 s timeout of the tests that call this, so a hung file ends in an exit code that fails an assertion.
  const { code } = await runInOwnGroup(['--test', '--test-name-pattern=selects-no-test-at-all', join(root, file)], { env: { ...env, TMPDIR: privateDir } });
  return { exit: code, left: readdirSync(privateDir).sort() };
}

/** The deadline of a swept file run; a passing run takes a few seconds and never waits it out. */
const SWEEP_DEADLINE_MS = 50000;

/** A `node --test` run in its own process group; when `deadline` aborts, the whole group is killed, so the test-file process the runner started ends with it (killing the runner alone leaves that process alive). */
function runInOwnGroup(args, { env, deadline = AbortSignal.timeout(SWEEP_DEADLINE_MS) }) {
  const child = spawn(process.execPath, args, { env, stdio: 'ignore', detached: true });
  const closed = new Promise((resolve) => child.once('close', (code, endedBy) => resolve({ code, endedBy })));
  const stop = () => {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } // no group (the runner ended already, or no process groups on this system): end the runner by its pid
  };
  if (deadline.aborted) stop();
  else deadline.addEventListener('abort', stop, { once: true });
  return closed.finally(() => deadline.removeEventListener('abort', stop));
}

/** One raw HTTP request; the path is sent exactly as given (node:http does not normalise it). */
function raw(url, path, method = 'GET') {
  const u = new URL(url);
  return new Promise((resolve) => {
    const req = request({ host: u.hostname, port: u.port, path, method }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', () => resolve({ status: 0, headers: {}, body: '' }));
    req.end();
  });
}

const identical = () => ({ 'index.html': '<p>one</p>', 'tr/index.html': '<p>iki</p>', 'robots.txt': 'Disallow: /\n' });

/** The environment of the shared build: the inherited one without the four indexing variables, so dist/ is always the closed build. */
function closedEnv() {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  return env;
}

/**
 * The script rule of one built page; throws an assertion error naming the page. A home page holds two scripts, the JSON-LD block (WebSite, the name and phrase of
 * its language) and the controls script; a page of CONTROLS_ONLY holds the controls script and nothing else; every other page holds no script. The controls script
 * is `head > script[src="/assets/controls.js"]`, without async, defer, type, nomodule, integrity or crossorigin and without a body.
 */
function assertScripts(rel, $) {
  if (SYNCED.includes(rel) || DOCS_PAGES.includes(rel)) {
    // A synced page (TASK-053, AC-22) and a docs home page or the catalogue (TASK-054) holds the docs script and, since the search (TASK-057, AC-2), the Pagefind component script, and nothing else.
    // The docs script is `head > script[src="/assets/docs.js"]`, with no async, defer, type, nomodule, integrity or crossorigin attribute and no body; the component script is
    // `head > script[type="module"][src="/pagefind/pagefind-component-ui.js"]` with no body; the page holds no controls script and no JSON-LD block.
    assert.equal($('script').length, 2, `${rel} holds the docs script and the pagefind component script`);
    const docs = $('head > script[src="/assets/docs.js"]');
    assert.equal(docs.length, 1, `${rel}: the docs script is in the head`);
    for (const attribute of ['async', 'defer', 'type', 'nomodule', 'integrity', 'crossorigin']) assert.equal(docs.attr(attribute), undefined, `${rel}: the docs script has no ${attribute} attribute`);
    assert.equal(docs.text(), '', `${rel}: the docs script has no body`);
    const search = $('head > script[type="module"][src="/pagefind/pagefind-component-ui.js"]');
    assert.equal(search.length, 1, `${rel}: the pagefind component script is in the head`);
    assert.equal(search.text(), '', `${rel}: the pagefind component script has no body`);
    assert.equal($('script[src="/assets/controls.js"]').length, 0, `${rel}: no controls script on a docs page`);
    return;
  }
  if (!(rel in HOMES) && !CONTROLS_ONLY.has(rel)) {
    assert.equal($('script').length, 0, `${rel} holds no script element`);
    return;
  }
  if (CONTROLS_ONLY.has(rel)) {
    assert.equal($('script[type="application/ld+json"]').length, 0, `${rel} holds no application/ld+json block`);
    assert.equal($('script').length, 1, `${rel} holds the controls script only`);
  } else {
    assert.equal($('script').length, 2, `${rel} holds the JSON-LD block and the controls script`);
    assert.equal($('script[type="application/ld+json"]').length, 1, `${rel} holds one application/ld+json block`);
    const data = JSON.parse($('script[type="application/ld+json"]').text());
    assert.equal(data['@type'], 'WebSite');
    assert.equal(data.name, BRAND[HOMES[rel]]);
  }
  const controls = $('script[src]');
  assert.equal(controls.length, 1, `${rel} holds exactly one script with a source`);
  assert.equal($('head > script[src="/assets/controls.js"]').length, 1, `${rel}: the controls script is in the head`);
  for (const attribute of ['async', 'defer', 'type', 'nomodule', 'integrity', 'crossorigin']) {
    assert.equal(controls.attr(attribute), undefined, `${rel}: the controls script has no ${attribute} attribute`);
  }
  assert.equal(controls.text(), '', `${rel}: the controls script has no body`);
  for (const script of $('script').toArray()) assert.equal(script.parent.tagName, 'head', `${rel}: every script is a child of head`);
}

describe('built site', () => {
  let build = { status: -1, stderr: '', output: '' };
  before(() => {
    rmSync(dist, { recursive: true, force: true }); // a stale dist/ must never stand in for this build
    // The timeout ends a hung build with a status of null and an ETIMEDOUT error, which the output names, instead of a silent wait.
    const r = spawnSync('npm', ['run', 'build'], { cwd: root, encoding: 'utf8', env: closedEnv(), timeout: 120000 });
    build = { status: r.status, stderr: r.stderr ?? '', output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error?.message ?? ''}` };
  }, { timeout: 120000 });

  it('build emits exactly index.html, tr/index.html and 404.html plus the get-started pages, the Claude Code and Codex pages, the contact pages and the synced pages of the lock', () => {
    assert.equal(build.status, 0, `npm run build must exit 0: ${build.stderr.slice(-400)}`);
    const html = walk(dist).filter((f) => f.endsWith('.html'));
    assert.ok(SYNCED.length > 0, 'the lock holds synced pages');
    assert.deepEqual(html, [...PAGES, ...TRUST_PAGES, ...DOCS_PAGES, ...SYNCED].sort());
    assert.ok(html.includes('trust/index.html') && html.includes('tr/guven/index.html'), 'both trust pages are in the build');
    // The page list itself: a build without a contact page, or with a page that is not listed, is told apart from the list.
    assert.ok(html.includes('contact/index.html') && html.includes('tr/iletisim/index.html'), 'both contact pages are in the build');
    assert.notDeepEqual(html.filter((rel) => rel !== 'contact/index.html'), html, 'a build without the English contact page differs from the list');
    assert.notDeepEqual([...html, 'contact/other/index.html'].sort(), html, 'a build with a page that is not listed differs from the list');
    assert.notDeepEqual(html.filter((rel) => rel !== SYNCED[0]), html, 'a build without a synced page of the lock differs from the list');
  });

  it('language roots link to each other and the 404 page holds both language blocks', () => {
    const [en, tr, notFound] = PAGES.map(page);
    assert.ok(en && tr && notFound, 'all three pages are built');
    assert.equal(en('html').attr('lang'), 'en');
    assert.equal(tr('html').attr('lang'), 'tr');
    assert.ok(en('a[href="/tr/"]').length >= 1, 'the English root links to /tr/');
    assert.ok(tr('a[href="/"]').length >= 1, 'the Turkish root links to /');
    // The not-found page (TASK-024) holds exactly one English block and one Turkish block in main, each with its heading and its home link; its footer is one paragraph (DESIGN-marketing.md
    // "Footer") holding an English span and a Turkish span, each with its own lang, English first, outside main. Every built page holds exactly one footer paragraph.
    for (const rel of PAGES) assert.equal(page(rel)('footer p').length, 1, `${rel}: the footer is one paragraph`);
    assert.deepEqual(notFound('footer p span').toArray().map((span) => span.attribs.lang), ['en', 'tr'], '404: the footer paragraph holds an English span, then a Turkish span');
    assert.equal(notFound('footer p').attr('lang'), undefined, '404: the footer paragraph has no lang of its own');
    for (const rel of PAGES.filter((name) => name !== '404.html')) assert.equal(page(rel)('footer [lang], footer span').length, 0, `${rel}: the footer paragraph has no lang and no span`);
    const footerProbe = (change) => { const $ = load(notFound.html()); change($); return $('footer p').length === 1 && $('footer p span').toArray().map((span) => span.attribs.lang).join() === 'en,tr' && $('footer p').attr('lang') === undefined; };
    assert.equal(footerProbe(() => {}), true, 'the footer rule accepts the built page');
    assert.equal(footerProbe(($) => $('footer p').after('<p>x</p>')), false, 'a second footer paragraph is found');
    assert.equal(footerProbe(($) => $('footer p span').last().attr('lang', 'en')), false, 'a second English span is found');
    assert.equal(footerProbe(($) => $('footer p span').first().before($('footer p span').last())), false, 'a Turkish span before the English span is found');
    assert.equal(footerProbe(($) => $('footer p').attr('lang', 'en')), false, 'a lang on the paragraph is found');
    assert.deepEqual(notFoundBlockProblems(notFound), [], '404 holds one English block and one Turkish block');
    assert.ok(notFound('[lang="en"]:not(html)').length >= 1, '404 has an English block');
    assert.ok(notFound('[lang="tr"]:not(html)').length >= 1, '404 has a Turkish block');
    assert.ok(notFound('a[href="/"]').length >= 1, '404 links to /');
    assert.ok(notFound('a[href="/tr/"]').length >= 1, '404 links to /tr/');
    // The rule itself: each broken rule is found, on a copy of the built page.
    const probe = (change) => { const $ = load(notFound.html()); change($); return notFoundBlockProblems($); };
    assert.ok(probe(($) => $('main [lang="tr"]').removeAttr('lang')).length > 0, 'a Turkish block with no lang is found');
    assert.ok(probe(($) => $('main [lang="en"]').removeAttr('lang')).length > 0, 'an English block with no lang is found');
    assert.ok(probe(($) => $('main [lang="tr"] h2').replaceWith('<h1>Sayfa bulunamadı</h1>')).length > 0, 'a second H1 is found');
    assert.ok(probe(($) => $('main [lang="tr"] h2').text('Sayfa bulunamadi')).length > 0, 'a Turkish heading with its letters changed is found');
    assert.ok(probe(($) => $('main [lang="en"] a').remove()).length > 0, 'an English block with no home link is found');
    assert.ok(probe(($) => $('main [lang="tr"] a').attr('href', '/')).length > 0, 'a Turkish block with the English home link is found');
    assert.ok(probe(($) => $('main [lang="en"]').append($('main [lang="tr"]'))).length > 0, 'a Turkish block inside the English block is found');
    assert.ok(probe(($) => $('main').append('<section lang="tr"><p>x</p></section>')).length > 0, 'a third block is found');
  });

  it('pages hold one heading, a sentence and the same head structure', () => {
    const signatures = [];
    for (const rel of PAGES) {
      const $ = page(rel);
      assert.ok($, `${rel} is built`);
      assert.ok($('h1').length >= 1, `${rel} has a heading`);
      const sentences = $('p').toArray().map((p) => $(p).text().trim());
      assert.ok(sentences.length >= 1 && sentences.every((s) => s !== ''), `${rel} has non-empty placeholder sentences`);
      assert.ok($('title').text().trim() !== '', `${rel} has a non-empty title`);
      signatures.push(headSignature($));
    }
    assert.deepEqual(signatures[0], ['meta[charset]', 'meta[name=viewport]', 'meta[name=robots]', 'title']);
    assert.deepEqual(signatures[1], signatures[0]);
    assert.deepEqual(signatures[2], signatures[0]);
    assert.deepEqual(signatures[3], signatures[0]);
    assert.deepEqual(signatures[4], signatures[0]);
    assert.deepEqual(signatures[5], signatures[0]);
    assert.deepEqual(signatures[6], signatures[0]);
    assert.deepEqual(signatures[7], signatures[0]);
    assert.deepEqual(signatures[8], signatures[0]);
    assert.equal(signatures.length, 9, 'the head structure of every built page is read');
    assert.equal(PAGES.length, signatures.length, 'every page of the list is read');
  });

  it('home pages hold the JSON-LD block and the one controls script, the eight get-started, agents, contact and trust pages only the controls script and other pages no script', () => {
    const built = walk(dist).filter((f) => f.endsWith('.html'));
    for (const rel of [...Object.keys(HOMES), ...CONTROLS_ONLY]) assert.ok(built.includes(rel), `${rel} is built`);
    for (const rel of built) assertScripts(rel, page(rel));
    // The rule names exactly eight pages by explicit path: of the built pages, exactly the two homes and these eight load the controls script, no other page does.
    const FOUR = ['get-started/index.html', 'tr/baslarken/index.html', 'claude-code-and-codex/index.html', 'tr/claude-code-ve-codex/index.html'];
    const SIX = [...FOUR, 'contact/index.html', 'tr/iletisim/index.html', ...TRUST_PAGES];
    assert.deepEqual([...CONTROLS_ONLY].sort(), [...SIX].sort(), 'the rule names exactly the eight pages');
    assert.deepEqual(built.filter((rel) => page(rel)('script[src="/assets/controls.js"]').length > 0), [...SIX, ...Object.keys(HOMES)].sort(), 'only the homes and the eight pages load the controls script');
    // The rule itself, on probe pages: each broken rule fails naming the page, the two get-started addresses pass with the controls script only.
    const head = (inner, body = '') => load(`<html><head><meta charset="utf-8">${inner}</head><body><p>x</p>${body}</body></html>`);
    const CONTROLS = '<script src="/assets/controls.js"></script>';
    const ld = (lang) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebSite', name: BRAND[lang] })}</script>`;
    for (const rel of SIX) assert.doesNotThrow(() => assertScripts(rel, head(CONTROLS)), `${rel} passes with the controls script only`);
    for (const [rel, lang] of Object.entries(HOMES)) assert.doesNotThrow(() => assertScripts(rel, head(`${ld(lang)}${CONTROLS}`)), `${rel} passes with the JSON-LD block and the controls script`);
    assert.doesNotThrow(() => assertScripts('404.html', head('')), '404.html passes with no script');
    const broken = [
      ['404.html', head(CONTROLS), /404\.html holds no script element/],
      ['extra/index.html', head(CONTROLS), /extra\/index\.html holds no script element/],
      ['get-started/other/index.html', head(CONTROLS), /get-started\/other\/index\.html holds no script element/],
      ['tr/baslarken/x.html', head(CONTROLS), /tr\/baslarken\/x\.html holds no script element/],
      ['get-started/index.html', head(''), /get-started\/index\.html holds the controls script only/],
      ['get-started/index.html', head(`${CONTROLS}<script>void 0</script>`), /get-started\/index\.html holds the controls script only/],
      ['get-started/index.html', head(`${ld('en')}${CONTROLS}`), /get-started\/index\.html holds no application\/ld\+json block/],
      ['get-started/index.html', head(ld('en')), /get-started\/index\.html holds no application\/ld\+json block/],
      ['contact/other/index.html', head(CONTROLS), /contact\/other\/index\.html holds no script element/],
      ['tr/iletisim/x.html', head(CONTROLS), /tr\/iletisim\/x\.html holds no script element/],
      ['contact/index.html', head(''), /contact\/index\.html holds the controls script only/],
      ['contact/index.html', head(`${CONTROLS}<script>void 0</script>`), /contact\/index\.html holds the controls script only/],
      ['contact/index.html', head(`${ld('en')}${CONTROLS}`), /contact\/index\.html holds no application\/ld\+json block/],
      ['contact/index.html', head('', CONTROLS), /contact\/index\.html: the controls script is in the head/],
      ['tr/iletisim/index.html', head(''), /tr\/iletisim\/index\.html holds the controls script only/],
      ['tr/iletisim/index.html', head(`${ld('tr')}${CONTROLS}`), /tr\/iletisim\/index\.html holds no application\/ld\+json block/],
      ['tr/iletisim/index.html', head('<script src="/assets/other.js"></script>'), /tr\/iletisim\/index\.html: the controls script is in the head/],
      ['claude-code-and-codex/other/index.html', head(CONTROLS), /claude-code-and-codex\/other\/index\.html holds no script element/],
      ['tr/claude-code-ve-codex/x.html', head(CONTROLS), /tr\/claude-code-ve-codex\/x\.html holds no script element/],
      ['claude-code-and-codex/index.html', head(''), /claude-code-and-codex\/index\.html holds the controls script only/],
      ['claude-code-and-codex/index.html', head(`${CONTROLS}<script>void 0</script>`), /claude-code-and-codex\/index\.html holds the controls script only/],
      ['claude-code-and-codex/index.html', head(`${ld('en')}${CONTROLS}`), /claude-code-and-codex\/index\.html holds no application\/ld\+json block/],
      ['tr/claude-code-ve-codex/index.html', head(''), /tr\/claude-code-ve-codex\/index\.html holds the controls script only/],
      ['tr/claude-code-ve-codex/index.html', head(`${ld('tr')}${CONTROLS}`), /tr\/claude-code-ve-codex\/index\.html holds no application\/ld\+json block/],
      ['tr/claude-code-ve-codex/index.html', head('', CONTROLS), /tr\/claude-code-ve-codex\/index\.html: the controls script is in the head/],
      ['tr/baslarken/index.html', head('<script src="/assets/other.js"></script>'), /tr\/baslarken\/index\.html: the controls script is in the head/],
      ['tr/baslarken/index.html', head('', CONTROLS), /tr\/baslarken\/index\.html: the controls script is in the head/],
      ['tr/baslarken/index.html', head('<script src="/assets/controls.js">void 0</script>'), /tr\/baslarken\/index\.html: the controls script has no body/],
      ['tr/baslarken/index.html', head('<script>void 0</script>'), /tr\/baslarken\/index\.html holds exactly one script with a source/],
      ['index.html', head(CONTROLS), /index\.html holds the JSON-LD block and the controls script/],
      ['index.html', head(`${CONTROLS}${CONTROLS}`), /index\.html holds one application\/ld\+json block/],
      ['index.html', head(`${ld('en')}<script>void 0</script>`), /index\.html holds exactly one script with a source/],
      ['tr/index.html', head(`${ld('en')}${CONTROLS}`), /Expected values to be strictly equal/],
      ['index.html', head(`<script type="application/ld+json">{"@type":"Thing","name":"${BRAND.en}"}</script>${CONTROLS}`), /Expected values to be strictly equal/],
      ['index.html', head(ld('en'), CONTROLS), /index\.html: the controls script is in the head/],
      ['index.html', head(CONTROLS, ld('en')), /index\.html: every script is a child of head/],
    ];
    for (const attribute of ['async', 'defer', 'type="module"', 'nomodule', 'integrity="sha256-x"', 'crossorigin']) {
      const name = attribute.split('=')[0];
      broken.push(['tr/baslarken/index.html', head(`<script src="/assets/controls.js" ${attribute}></script>`), new RegExp(`tr/baslarken/index\\.html: the controls script has no ${name} attribute`)]);
      broken.push(['index.html', head(`${ld('en')}<script src="/assets/controls.js" ${attribute}></script>`), new RegExp(`\\sindex\\.html: the controls script has no ${name} attribute`)]);
    }
    for (const [rel, $, message] of broken) assert.throws(() => assertScripts(rel, $), message, `the probe on ${rel} fails with ${message}`);
  });

  it('dist holds the pagefind bundle with an en and a tr index', () => {
    // TASK-057 (AC-1): `pagefind --site dist` runs between astro and the guards of the build, so the bundle is in the dist of the build above.
    assert.equal(build.status, 0, `npm run build must exit 0: ${build.stderr.slice(-400)}`);
    const bundle = join(dist, 'pagefind');
    assert.ok(existsSync(join(bundle, 'pagefind.js')), 'dist/pagefind/pagefind.js exists');
    assert.ok(existsSync(join(bundle, 'pagefind-component-ui.js')), 'the component script is in the bundle');
    const entry = JSON.parse(readFileSync(join(bundle, 'pagefind-entry.json'), 'utf8'));
    assert.deepEqual(Object.keys(entry.languages).sort(), ['en', 'tr'], 'the index has the languages en and tr');
    const files = walk(bundle);
    for (const lang of ['en', 'tr']) {
      const { hash, page_count: count } = entry.languages[lang];
      assert.ok(count > 0, `the ${lang} index holds pages`);
      assert.ok(files.includes(`pagefind.${hash}.pf_meta`), `the ${lang} meta file is in the bundle`);
      assert.ok(files.some((f) => f.startsWith(`index/${lang}_`) && f.endsWith('.pf_index')), `the ${lang} index file is in the bundle`);
      assert.ok(files.some((f) => f.startsWith(`fragment/${lang}_`) && f.endsWith('.pf_fragment')), `the ${lang} fragment files are in the bundle`);
    }
    assert.deepEqual(files.filter((f) => f.endsWith('.html')), [], 'the bundle holds no html file');
  });

  it('pagefind marker is on exactly the planned pages', () => {
    // TASK-057 (AC-2): one `data-pagefind-body` on the article of a synced page and on the default main of a site page, none on the docs home pages, the catalogue and 404.
    const built = walk(dist).filter((f) => f.endsWith('.html'));
    const CHROME = 'header, footer, #tree, #toc, .pagefoot, [data-search-slot]';
    const siteMarked = [...PAGES.filter((rel) => rel !== '404.html'), ...TRUST_PAGES];
    const unmarked = ['404.html', ...DOCS_PAGES];
    assert.ok(SYNCED.length > 0 && siteMarked.length > 0, 'both kinds of page exist');
    for (const rel of built) {
      const $ = page(rel);
      const marked = $('[data-pagefind-body]');
      if (unmarked.includes(rel)) {
        assert.equal(marked.length, 0, `${rel} holds no marker`);
        continue;
      }
      assert.equal(marked.length, 1, `${rel} holds exactly one marker`);
      assert.equal(marked.find(CHROME).length, 0, `${rel}: the marked region holds no header, footer, tree, outline, page foot or search place`);
      assert.equal(marked.closest(CHROME).length, 0, `${rel}: the marked region is not inside the chrome`);
      assert.ok($('header').length === 1 && $('footer').length === 1, `${rel}: the header and the footer are outside the marked region`);
      if (SYNCED.includes(rel)) {
        assert.equal(marked.get(0).tagName, 'article', `${rel}: a synced page marks its article`);
        assert.ok(marked.hasClass('synced'), `${rel}: the article is the synced text`);
        assert.equal($('main#main .pagefoot').length, 1, `${rel}: the page foot stays in main, outside the marker`);
      } else {
        assert.ok(siteMarked.includes(rel), `${rel} is a site page`);
        assert.equal(marked.get(0).tagName, 'main', `${rel}: a site page marks its main`);
      }
    }
    assert.deepEqual(built.filter((rel) => page(rel)('[data-pagefind-body]').length === 1).sort(), [...siteMarked, ...SYNCED].sort(), 'the marked pages are the site pages and the synced pages');
    // Only the docs pages load the search: no other page names /pagefind/.
    for (const rel of [...siteMarked, '404.html']) assert.ok(!readFileSync(join(dist, rel), 'utf8').includes('/pagefind/'), `${rel} holds no reference to /pagefind/`);
  });

  it('controls script file is built, at most 2048 bytes and equal to the source', () => {
    const source = join(root, 'public', 'assets', 'controls.js');
    assert.ok(existsSync(source), 'public/assets/controls.js exists');
    assert.ok(existsSync(join(dist, 'assets', 'controls.js')), 'dist/assets/controls.js exists');
    const bytes = readFileSync(source);
    assert.ok(bytes.length <= 2048, `controls.js is at most 2048 bytes, found ${bytes.length}`);
    assert.ok(readFileSync(join(dist, 'assets', 'controls.js')).equals(bytes), 'dist/assets/controls.js is the same file');
  });

  it('every page head carries description and og tags', () => {
    const langs = { 'index.html': 'en', 'tr/index.html': 'tr', '404.html': 'en', 'get-started/index.html': 'en', 'tr/baslarken/index.html': 'tr', 'claude-code-and-codex/index.html': 'en', 'tr/claude-code-ve-codex/index.html': 'tr', 'contact/index.html': 'en', 'tr/iletisim/index.html': 'tr' };
    assert.deepEqual(Object.keys(langs).sort(), [...PAGES].sort(), 'the language map names every built page');
    // The map itself: a map without a contact page, or with a wrong language for it, is told apart.
    const { 'contact/index.html': dropped, ...withoutContact } = langs;
    assert.equal(dropped, 'en');
    assert.notDeepEqual(Object.keys(withoutContact).sort(), [...PAGES].sort(), 'a language map without the English contact page is found');
    assert.equal(page('tr/iletisim/index.html')('html').attr('lang'), 'tr', 'the Turkish contact page says tr, so a map that says en for it would fail');
    for (const rel of PAGES) {
      const $ = page(rel);
      assert.ok($, `${rel} is built`);
      const lang = langs[rel];
      assert.equal($('html').attr('lang'), lang, `${rel} is written in ${lang}`);
      assert.ok($('title').text().endsWith(PHRASE[lang]), `${rel} title carries the phrase of ${lang}`);
    }
    assert.equal(page('index.html')('title').text(), BRAND.en);
    assert.equal(page('tr/index.html')('title').text(), BRAND.tr);
    // The not-found page (TASK-024): the English title of the site title kind with the English suffix; the old two-language title is gone. Its og:title is the page title and the name (T-1).
    assert.deepEqual(notFoundTitleProblems(page('404.html')), [], 'the title and og:title of the not-found page');
    assert.equal(page('404.html')('title').text(), `Page not found | ${BRAND.en}`);
    assert.equal(page('404.html')('meta[property="og:title"]').attr('content'), 'Page not found · proofline');
    // The rule itself: each broken rule is found, on a copy of the built page.
    const probe = (change) => { const $ = load(page('404.html').html()); change($); return notFoundTitleProblems($); };
    assert.ok(probe(($) => $('title').text(`Page not found | Sayfa bulunamadı | ${BRAND.en}`)).length > 0, 'the old two-language title is found');
    assert.ok(probe(($) => $('title').text(`Page not found | ${BRAND.tr}`)).length > 0, 'the Turkish suffix is found');
    assert.ok(probe(($) => $('meta[property="og:title"]').attr('content', 'Page not found')).length > 0, 'an og:title that differs is found');
    assert.ok(probe(($) => { $('title').text(`Evidence | ${BRAND.en}`); $('meta[property="og:title"]').attr('content', 'Evidence · proofline'); }).length > 0, 'an evidence word is found');
    assert.ok(probe(($) => { $('title').text(`Kanıt | ${BRAND.en}`); $('meta[property="og:title"]').attr('content', 'Kanıt · proofline'); }).length > 0, 'a Turkish evidence word is found');
  });

  /** The address of the generated image of a built page: `/og` + the page address + `index.png`; the not-found page shows the default image. */
  const imageOf = (rel) => (rel === '404.html' ? '/og-default.png' : `/og/${rel.slice(0, -'index.html'.length)}index.png`.replace('//', '/'));
  const allPages = () => walk(dist).filter((f) => f.endsWith('.html') && !f.startsWith('pagefind/'));

  it('every built page carries the full social head', () => {
    const OTHER = { en: 'tr_TR', tr: 'en_US' };
    const LOCALE = { en: 'en_US', tr: 'tr_TR' };
    const one = ($, selector, where) => {
      assert.equal($(selector).length, 1, `${where}: ${selector} appears once`);
      return $(selector).attr('content');
    };
    const pages = allPages().filter((rel) => rel !== '404.html');
    assert.ok(pages.length > PAGES.length, 'the real build holds the site pages and the synced pages');
    for (const rel of pages) {
      const $ = page(rel);
      const lang = $('html').attr('lang');
      const address = `/${rel.slice(0, -'index.html'.length)}`;
      const home = rel === 'index.html' || rel === 'tr/index.html';
      const og = (name) => one($, `meta[property="og:${name}"]`, rel);
      const tw = (name) => one($, `meta[name="twitter:${name}"]`, rel);
      if (home) assert.equal(og('title'), BRAND[lang], `${rel}: a home page names the product and the phrase`);
      else assert.ok(og('title').endsWith(' · proofline') && og('title').length > ' · proofline'.length, `${rel}: og:title is the page title and the name`);
      assert.equal(og('type'), address.startsWith('/docs/') || address.startsWith('/tr/docs/') ? 'article' : 'website', `${rel}: og:type`);
      assert.equal(og('site_name'), 'proofline');
      assert.equal(og('locale'), LOCALE[lang], `${rel}: og:locale`);
      const canonical = $('link[rel="canonical"]');
      if (canonical.length === 0) assert.equal($('meta[property="og:url"]').length, 0, `${rel}: no og:url without a canonical link`);
      else assert.equal(og('url'), canonical.attr('href'), `${rel}: og:url equals the canonical link`);
      if ($('link[rel="alternate"][hreflang]').length === 0) assert.equal($('meta[property="og:locale:alternate"]').length, 0, `${rel}: no alternate locale without a pair`);
      else assert.equal(og('locale:alternate'), OTHER[lang], `${rel}: the alternate locale is the other language`);
      assert.equal(og('image'), `${ORIGIN}${imageOf(rel)}`, `${rel}: og:image is the generated image of the page`);
      assert.equal(og('image:width'), '1200');
      assert.equal(og('image:height'), '630');
      assert.equal(og('image:type'), 'image/png');
      assert.ok(og('image:alt').trim().length > 0, `${rel}: og:image:alt is not empty`);
      assert.equal(tw('card'), 'summary_large_image');
      assert.equal(tw('title'), og('title'), `${rel}: twitter:title equals og:title`);
      assert.equal(tw('description'), og('description'), `${rel}: twitter:description equals og:description`);
      assert.equal(tw('image'), og('image'), `${rel}: twitter:image equals og:image`);
      assert.equal(tw('image:alt'), og('image:alt'), `${rel}: twitter:image:alt equals og:image:alt`);
    }
    // The not-found page shows the default image and has no canonical link and no pair, so it holds no og:url and no alternate locale.
    const lost = page('404.html');
    assert.equal(one(lost, 'meta[property="og:image"]', '404.html'), `${ORIGIN}/og-default.png`);
    assert.equal(lost('meta[property="og:url"]').length + lost('meta[property="og:locale:alternate"]').length, 0, 'the not-found page holds no og:url and no alternate locale');
    // The rule: a head with a tag twice or a changed value is told apart from the real one.
    const doubled = load(page('trust/index.html').html());
    doubled('head').append('<meta property="og:site_name" content="proofline">');
    assert.equal(doubled('meta[property="og:site_name"]').length, 2, 'a repeated tag is counted twice');
  });

  it('every built description is 120 to 160 characters, closed and distinct', () => {
    const seen = new Map();
    for (const rel of allPages()) {
      const $ = page(rel);
      const tags = [$('meta[name="description"]'), $('meta[property="og:description"]'), $('meta[name="twitter:description"]')];
      assert.deepEqual(tags.map((tag) => tag.length), [1, 1, 1], `${rel}: each description tag appears once`);
      const description = tags[0].attr('content');
      assert.equal(tags[1].attr('content'), description, `${rel}: og:description equals the description`);
      assert.equal(tags[2].attr('content'), description, `${rel}: twitter:description equals the description`);
      const length = Array.from(description).length;
      assert.ok(length >= 120 && length <= 160, `${rel}: the description is ${length} characters: ${description}`);
      assert.match(description, /[.!?]$/, `${rel}: the description ends with a full stop, "!" or "?"`);
      assert.ok(!description.includes('…'), `${rel}: the description holds no ellipsis`);
      for (const lang of ['en', 'tr']) assert.ok(!description.endsWith(` ${BRAND[lang]}.`), `${rel}: the description has no brand suffix`);
      assert.ok(!seen.has(description), `${rel}: the description is also the one of ${seen.get(description)}`);
      seen.set(description, rel);
    }
    assert.ok(seen.size > PAGES.length, 'every built page was read');
  });

  it('every og:image file exists in dist as a 1200 by 630 PNG under one megabyte', () => {
    const wanted = new Set(allPages().map((rel) => imageOf(rel)));
    assert.ok(wanted.has('/og-default.png') && wanted.has('/og/index.png') && wanted.has('/og/tr/index.png'), 'the default image and both home images are named');
    assert.equal(wanted.size, allPages().length, 'one image for each built page');
    for (const path of wanted) {
      const file = join(dist, ...path.slice(1).split('/'));
      assert.ok(existsSync(file), `dist${path} exists`);
      const png = readFileSync(file);
      assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${path}: PNG signature`);
      assert.equal(png.subarray(12, 16).toString('latin1'), 'IHDR');
      assert.equal(png.readUInt32BE(16), 1200, `${path}: width`);
      assert.equal(png.readUInt32BE(20), 630, `${path}: height`);
      assert.ok(png.length < 1_000_000, `${path} is ${png.length} bytes, under 1,000,000`);
    }
    // The default image is the English home card, so it answers the address the placeholder had and the bytes equal /og/index.png.
    assert.ok(readFileSync(join(dist, 'og-default.png')).equals(readFileSync(join(dist, 'og', 'index.png'))), 'og-default.png is the English home card');
    // Nothing generated is kept in the source: no PNG file under public or src (the images come from src/lib/og-image.ts at build time).
    for (const folder of ['public', 'src']) assert.deepEqual(walk(join(root, folder)).filter((f) => f.endsWith('.png')), [], `no PNG file under ${folder}/`);
  });

  it('a static server answers every og:image path with 200 image/png and no redirect', async () => {
    const paths = [...new Set(allPages().map((rel) => imageOf(rel)))];
    const server = await startServer({ root: dist });
    try {
      for (const path of paths) {
        const res = await raw(server.url, path);
        assert.equal(res.status, 200, `${path} answers 200`);
        assert.equal(res.headers['content-type'], 'image/png', `${path} answers image/png`);
        assert.equal(res.headers.location, undefined, `${path} does not redirect`);
      }
    } finally {
      await server.close();
    }
  });

  it('home pages hold equal en, tr and x-default alternates', () => {
    const expected = [['en', `${ORIGIN}/`], ['tr', `${ORIGIN}/tr/`], ['x-default', `${ORIGIN}/`]];
    const sets = ['index.html', 'tr/index.html'].map((rel) => {
      const $ = page(rel);
      return $('link[rel="alternate"][hreflang]').toArray().map((el) => [el.attribs.hreflang, el.attribs.href]);
    });
    assert.deepEqual(sets[0], expected);
    assert.deepEqual(sets[1], sets[0], 'the set on one page equals the set on the other');
  });

  it('pages without a pair hold no hreflang and every html lang matches its address', () => {
    assert.equal(page('404.html')('link[hreflang]').length, 0, '404.html holds 0 hreflang tags');
    const PAIRED = ['index.html', 'tr/index.html', 'get-started/index.html', 'tr/baslarken/index.html', 'claude-code-and-codex/index.html', 'tr/claude-code-ve-codex/index.html', 'contact/index.html', 'tr/iletisim/index.html', ...TRUST_PAGES, 'docs/index.html', 'tr/docs/index.html'];
    for (const rel of PAIRED) assert.equal(page(rel)('link[hreflang]').length, 3, `${rel} is paired, so it holds the three tags`);
    const files = walk(dist).filter((f) => f.endsWith('.html'));
    assert.equal(files.length, PAIRED.length + 1 + 1 + SYNCED.length, 'every built page but the 404 page, the catalogue and the synced pages is paired');
    assert.equal(page('docs/skills/index.html')('link[hreflang]').length, 0, 'the catalogue has no Turkish page, so it holds no hreflang tag');
    // The synced pages carry hreflang only where a Turkish header pairs them: the two English and the two Turkish guides (3 tags each), no other synced page.
    const tagged = SYNCED.filter((rel) => page(rel)('link[hreflang]').length > 0);
    assert.equal(tagged.length, 4, `exactly four synced pages are paired: ${tagged.join(', ')}`);
    for (const rel of SYNCED) assert.equal(page(rel)('link[hreflang]').length, tagged.includes(rel) ? 3 : 0, `${rel}: three tags on a guide page, none on any other synced page`);
    for (const rel of files) {
      const expected = rel === 'tr/index.html' || rel.startsWith('tr/') ? 'tr' : 'en';
      assert.equal(page(rel)('html').attr('lang'), expected, `${rel} has lang ${expected}`);
    }
  });

  it('closed mode: robots meta on every page, Disallow in robots.txt, no sitemap', () => {
    for (const rel of [...PAGES, ...TRUST_PAGES, ...DOCS_PAGES]) {
      const $ = page(rel);
      assert.ok($, `${rel} is built`);
      assert.equal($('meta[name="robots"]').length, 1, `${rel} has exactly one robots meta`);
      assert.equal($('meta[name="robots"]').attr('content'), 'noindex, nofollow');
    }
    for (const rel of [...PAGES, ...TRUST_PAGES, ...DOCS_PAGES]) assert.equal(page(rel)('link[rel="canonical"]').length, 0, `${rel} holds no canonical link`);
    const lines = read('dist/robots.txt').split('\n').map((l) => l.trim());
    assert.ok(lines.includes('Disallow: /'), 'dist/robots.txt holds Disallow: /');
    assert.deepEqual(lines.filter((l) => l !== ''), ['User-agent: *', 'Disallow: /'], 'dist/robots.txt holds exactly the two closed lines');
    assert.equal(existsSync(join(dist, 'sitemap.xml')), false, 'no sitemap is emitted');
    const log = build.output.split('\n').map((l) => l.trim());
    assert.equal(log.filter((l) => /^indexing: blocked \(.*VERCEL_ENV.*SITE_INDEXABLE.*\)$/.test(l)).length, 1, 'the build log holds one blocked line naming both variables');
    assert.equal(log.filter((l) => l.startsWith('indexing: allowed')).length, 0, 'the build log holds no allowed line');
  });

  it('link check passes on dist and fails on a tree with a missing internal address', () => {
    const ok = node(['scripts/check-dist.mjs', 'links', 'dist']);
    assert.equal(ok.status, 0, `link check on dist exits 0: ${ok.stdout}`);
    const m = /links: (\d+) checked, 0 broken/.exec(ok.stdout);
    assert.ok(m && Number(m[1]) >= 1, `reports at least 1 link checked: ${ok.stdout}`);

    const good = makeTree({
      'index.html': '<a href="/tr/">tr</a><img src="/logo.png" alt=""><a href="mailto:a@b.c">m</a><a href="https://example.com/">x</a><a href="#top">t</a>',
      'tr/index.html': '<a href="/">en</a>',
      'logo.png': 'png',
    });
    const goodRun = node(['scripts/check-dist.mjs', 'links', good]);
    assert.equal(goodRun.status, 0, goodRun.stdout);
    assert.match(goodRun.stdout, /links: 3 checked, 0 broken/);

    const bad = makeTree({ 'index.html': '<a href="/missing/">gone</a><a href="/missing.png">gone</a><a href="/tr">no slash</a>', 'tr/index.html': '<p>x</p>' });
    const badRun = node(['scripts/check-dist.mjs', 'links', bad]);
    assert.equal(badRun.status, 1, badRun.stdout);
    assert.match(badRun.stdout, /index\.html -> \/missing\//);
    assert.match(badRun.stdout, /index\.html -> \/missing\.png/);
    assert.match(badRun.stdout, /index\.html -> \/tr$/m);
    assert.match(badRun.stdout, /3 broken/);

    const empty = makeTree({ 'robots.txt': 'Disallow: /\n' });
    assert.equal(node(['scripts/check-dist.mjs', 'links', empty]).status, 1, 'a tree with no page is not a pass');
  });

  it('local server answers 200, 308 and 404 and refuses path traversal', async () => {
    const server = await startServer({ root: dist });
    try {
      const home = await raw(server.url, '/');
      assert.equal(home.status, 200);
      assert.match(String(home.headers['content-type']), /^text\/html/);
      assert.equal((await raw(server.url, '/tr/')).status, 200);
      const robots = await raw(server.url, '/robots.txt');
      assert.equal(robots.status, 200);
      assert.match(String(robots.headers['content-type']), /^text\/plain/);

      const redirect = await raw(server.url, '/tr');
      assert.equal(redirect.status, 308);
      assert.equal(redirect.headers.location, '/tr/');

      const missing = await raw(server.url, '/missing/');
      assert.equal(missing.status, 404);
      assert.equal(missing.body, read('dist/404.html'));
      assert.ok(missing.body.includes('lang="tr"'), 'the 404 body is the 404 page');

      for (const path of ['/..%2fpackage.json', '/../package.json', '/%2e%2e/package.json', '/%E0%A4%A']) {
        const res = await raw(server.url, path);
        assert.equal(res.status, 404, `${path} answers 404`);
        assert.ok(!res.body.includes('"proofline-site"'), `${path} does not leak a file outside the root`);
      }
      assert.equal((await raw(server.url, '/', 'POST')).status, 405);
      assert.equal((await raw(server.url, '/', 'HEAD')).status, 200);
    } finally {
      await server.close();
    }
  });
});

describe('tree compare', () => {
  it('tree compare is equal for identical trees and fails on a changed, extra or empty tree', () => {
    const a = makeTree(identical());
    const b = makeTree(identical());
    const same = node(['scripts/check-dist.mjs', 'compare', a, b]);
    assert.equal(same.status, 0, same.stdout);
    const digests = [...same.stdout.matchAll(/sha256 ([0-9a-f]{64}) \((\d+) files\)/g)];
    assert.equal(digests.length, 2, `prints one digest per tree: ${same.stdout}`);
    assert.equal(digests[0][1], digests[1][1]);
    assert.equal(digests[0][2], '3');

    const changed = makeTree({ ...identical(), 'tr/index.html': '<p>ikl</p>' });
    const changedRun = node(['scripts/check-dist.mjs', 'compare', a, changed]);
    assert.equal(changedRun.status, 1, changedRun.stdout);
    assert.match(changedRun.stdout, /differs: tr\/index\.html/);

    const extra = makeTree({ ...identical(), 'extra.html': '<p>x</p>' });
    const extraRun = node(['scripts/check-dist.mjs', 'compare', a, extra]);
    assert.equal(extraRun.status, 1, extraRun.stdout);
    assert.match(extraRun.stdout, /only in .*: extra\.html/);

    const { 'robots.txt': robots, ...rest } = identical();
    const renamed = makeTree({ ...rest, 'robots2.txt': robots });
    const renamedRun = node(['scripts/check-dist.mjs', 'compare', a, renamed]);
    assert.equal(renamedRun.status, 1, 'the same contents under another path differ');
    assert.match(renamedRun.stdout, /only in .*: robots\.txt/);
    assert.match(renamedRun.stdout, /only in .*: robots2\.txt/);

    const empty1 = makeTree({});
    const empty2 = makeTree({});
    const emptyRun = node(['scripts/check-dist.mjs', 'compare', empty1, empty2]);
    assert.equal(emptyRun.status, 1, 'two empty trees never pass');
    assert.match(emptyRun.stdout, /nothing to compare/);
  });
});

describe('temp directory hygiene', () => {
  it('interrupted run leaves no proofline-site directory', { timeout: 60000 }, async () => {
    for (const signal of ['SIGINT', 'SIGTERM']) for (const target of ['runner', 'file']) {
      const result = await runDriver('proofline-site-', signal, target);
      assert.deepEqual(result.leftovers, [], `${signal} to ${target}`);
      assert.notEqual(result.exit.code, 0, 'an interrupted process cannot pass');
    }
  });

  it('interrupted run leaves no proofline-axe directory', { timeout: 60000 }, async () => {
    for (const signal of ['SIGINT', 'SIGTERM']) for (const target of ['runner', 'file']) {
      const result = await runDriver('proofline-axe-', signal, target);
      assert.deepEqual(result.leftovers, [], `${signal} to ${target}`);
      assert.notEqual(result.exit.code, 0, 'an interrupted process cannot pass');
    }
    assert.match(read('tests/axe.mjs'), /makeTempDir\('proofline-axe-'\)/);
  });

  it('run whose runner died leaves no directory when its next write hits the broken pipe', { timeout: 30000 }, async () => {
    // The node test runner exits at once on SIGINT or SIGTERM and does not always signal the file process; that process then dies of an uncaught EPIPE that skips the exit event.
    const result = await runBrokenPipeDriver();
    assert.deepEqual(result.leftovers, []);
    assert.equal(result.exit.code, 1);
  });

  it('failing test still removes its directories', { timeout: 30000 }, async () => {
    for (const failure of ["throw new Error('failure');", "assert.equal(1, 2);"]) {
      const script = failure.startsWith('assert') ? "const assert = (await import('node:assert/strict')).default; " + failure : failure;
      const result = await runDriver('proofline-site-', '', 'runner', script);
      assert.notEqual(result.exit.code, 0);
      assert.deepEqual(result.leftovers, []);
    }
  });

  it('a driver wait that passes its deadline fails with a clear message and ends the runner and the driver', { timeout: 30000 }, async () => {
    const deadline = new AbortController();
    let reported = null;
    const error = await runDriver('proofline-site-', 'SIGTERM', 'file', '', { deadline: deadline.signal, onPid: (pid) => { reported = pid; deadline.abort(); } }).then(() => null, (e) => e);
    assert.ok(error, 'the wait rejects once its deadline has passed');
    assert.match(error.message, /driver wait passed its deadline while waiting for the runner exit; ended runner \d+ and driver \d+ by their pids/);
    assert.equal(error.ended?.runner?.endedBy, 'SIGKILL', 'the runner is killed by its pid');
    assert.equal(error.ended?.driver, true, 'the driver socket closed, so the driver process has ended');
    assert.ok(Number.isInteger(reported) && reported !== process.pid);
  });

  it('a node --test run past its deadline is ended together with its test-file process', { timeout: 30000 }, async () => {
    const privateDir = makeTempDir('proofline-site-');
    const listener = await listenForDriver();
    const hang = join(privateDir, 'hang.test.mjs');
    // the file process reports its pid on the socket and then stays alive on an interval, as a test file stalled in its setup does
    writeFileSync(hang, `import { connect } from 'node:net';\nconst socket = connect(${listener.port}, '127.0.0.1');\nsocket.write(process.pid + '\\n');\nsetInterval(() => {}, 1000);\n`);
    const { NODE_TEST_CONTEXT, ...env } = process.env;
    const deadline = new AbortController();
    const wait = AbortSignal.timeout(DRIVER_DEADLINE_MS);
    let filePid = null;
    try {
      const run = runInOwnGroup(['--test', hang], { env: { ...env, TMPDIR: privateDir }, deadline: deadline.signal });
      filePid = await beforeDeadline(listener.pid, wait);
      deadline.abort();
      const exit = await beforeDeadline(run, wait);
      assert.equal(exit.endedBy, 'SIGKILL', 'the runner is ended by the deadline');
      // the socket closes when the file process ends; a file process that outlived its runner keeps it open until the wait runs out
      const ended = await beforeDeadline(listener.ended.then(() => true), wait).catch(() => false);
      assert.equal(ended, true, `the test-file process ${filePid} ended with its runner`);
    } finally {
      if (filePid !== null && listener.isOpen()) {
        try { process.kill(filePid, 'SIGKILL'); } catch { /* it ended between the check and the kill */ }
      }
      listener.close();
    }
  });

  it('sweepStale removes only old prefixed directories', () => {
    const dir = makeTempDir('proofline-site-');
    const now = 1_700_000_000_000;
    for (const [name, age] of Object.entries({ 'proofline-site-old2h': 120, 'proofline-axe-old61': 61, 'proofline-site-new59': 59, 'proofline-axe-new30': 30, 'other-old3h': 180, 'proofline-other-old3h': 180, 'x-proofline-site-old3h': 180, 'x-proofline-axe-old3h': 180 })) {
      const path = join(dir, name);
      mkdirSync(path);
      utimesSync(path, (now - age * 60000) / 1000, (now - age * 60000) / 1000);
    }
    writeFileSync(join(dir, 'proofline-site-file'), 'keep');
    utimesSync(join(dir, 'proofline-site-file'), (now - 180 * 60000) / 1000, (now - 180 * 60000) / 1000);
    assert.deepEqual(sweepStale({ dir, now }).sort(), ['proofline-axe-old61', 'proofline-site-old2h']);
    assert.deepEqual(readdirSync(dir).sort(), ['other-old3h', 'proofline-axe-new30', 'proofline-other-old3h', 'proofline-site-file', 'proofline-site-new59', 'x-proofline-axe-old3h', 'x-proofline-site-old3h']);
  });

  it('temp-dirs header documents the SIGKILL limit', () => {
    assert.match(read('tests/temp-dirs.mjs'), /SIGKILL and power loss leave directories until the next run's sweep/);
  });

  it('both test files use the shared temp directory helper', () => {
    for (const file of ['tests/site.test.mjs', 'tests/axe.mjs']) {
      const source = read(file);
      assert.match(source, /import \{[^}]*makeTempDir[^}]*\} from '\.\/temp-dirs\.mjs'/);
      assert.doesNotMatch(source, /mkdtempSync\(/);
    }
  });

  for (const file of ['tests/site.test.mjs', 'tests/axe.mjs']) {
    it(`${file} sweeps old prefixed directories at the start of its run`, { timeout: 60000 }, async () => {
      const result = await runFileSweep(file, SWEEP_NOW);
      assert.equal(result.exit, 0, 'the file runs to the end with no test selected');
      assert.deepEqual(result.left, ['proofline-site-fresh', 'x-proofline-axe-stale', 'x-proofline-site-stale'], 'only old directories whose name starts with a prefix are swept');
    });
  }
});

describe('workflow', () => {
  const ci = () => YAML.parse(read('.github/workflows/ci.yml')) ?? {};
  const steps = () => ci().jobs?.verify?.steps ?? [];

  it('check-workflows rejects unpinned uses and accepts pinned ones', () => {
    const sha = 'a'.repeat(40);
    for (const [uses, message] of [
      ['uses: actions/checkout@v7 # v7.0.1', /uses not pinned/],
      ['uses: actions/checkout@main # v7.0.1', /uses not pinned/],
      ['uses: actions/checkout@abc1234 # v7.0.1', /uses not pinned/],
      [`uses: actions/checkout@${sha}`, /without a version comment/],
      [`uses: actions/checkout@${sha} # latest`, /without a version comment/],
      [`uses: actions/checkout@${'0'.repeat(40)} # v7.0.1`, /uses pinned to the all-zero SHA, not a commit: actions\/checkout@0{40}/],
    ]) {
      const fixture = makeTree({ 'w.yml': minimalWorkflow(uses) });
      const result = node(['scripts/check-workflows.mjs', join(fixture, 'w.yml')]);
      assert.equal(result.status, 1, uses);
      assert.match(result.stdout, message);
    }
    const pinned = makeTree({ 'w.yml': minimalWorkflow(`uses: actions/checkout@${sha} # v7.0.1`) });
    assert.equal(node(['scripts/check-workflows.mjs', join(pinned, 'w.yml')]).status, 0);
    const zeroLeading = makeTree({ 'w.yml': minimalWorkflow(`uses: actions/checkout@${'0'.repeat(39)}1 # v7.0.1`) });
    const zeroLeadingRun = node(['scripts/check-workflows.mjs', join(zeroLeading, 'w.yml')]);
    assert.equal(zeroLeadingRun.status, 0, zeroLeadingRun.stdout);
    assert.doesNotMatch(zeroLeadingRun.stdout, /all-zero/);
    const reusable = makeTree({ 'w.yml': `name: w\non: push\npermissions: {contents: read}\njobs:\n  call:\n    uses: org/repo/.github/workflows/x.yml@v1 # v1.0.0\n` });
    assert.match(node(['scripts/check-workflows.mjs', join(reusable, 'w.yml')]).stdout, /uses not pinned/);
    const flow = makeTree({ 'w.yml': minimalWorkflow(`{uses: actions/checkout@${sha}}`) });
    assert.match(node(['scripts/check-workflows.mjs', join(flow, 'w.yml')]).stdout, /uses entries/);
    assert.equal(node(['scripts/check-workflows.mjs']).status, 0);
  });

  it('ci.yml pins its three actions to a commit SHA with a version comment', () => {
    const lines = read('.github/workflows/ci.yml').split('\n').filter((line) => /^\s*uses:/.test(line));
    assert.equal(lines.length, 3);
    assert.deepEqual(lines.map((line) => line.match(/uses: actions\/([\w-]+)@/)?.[1]), ['checkout', 'setup-node', 'cache']);
    for (const line of lines) assert.match(line, /^\s*uses: actions\/(checkout|setup-node|cache)@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    assert.equal(lines[2].trim(), 'uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0');
  });

  it('verify job has an 8 minute timeout from a measured download slowness', () => {
    assert.equal(ci().jobs?.verify?.['timeout-minutes'], 8);
    const line = read('.github/workflows/ci.yml').split('\n').find((part) => /timeout-minutes:/.test(part)) ?? '';
    for (const token of ['47216396609', '2 min 44 s', '46903713390', '4 min 19 s']) assert.ok(line.includes(token), token);
  });

  it('child processes of the header-footer and home tests carry a timeout', () => {
    for (const file of ['tests/header-footer.test.mjs', 'tests/home.test.mjs']) {
      const text = read(file);
      const calls = [];
      for (const match of text.matchAll(/(?<![.\w])(spawnSync|execFileSync|spawn)\(/g)) {
        let depth = 1;
        let end = match.index + match[0].length;
        for (; end < text.length && depth > 0; end++) depth += text[end] === '(' ? 1 : text[end] === ')' ? -1 : 0;
        calls.push(text.slice(match.index, end));
      }
      assert.ok(calls.length >= 2, `${file}: the child process calls are found`);
      for (const call of calls) {
        const timeout = Number(/\btimeout:\s*(\d+)/.exec(call)?.[1]);
        assert.ok(timeout > 0 && timeout <= 120000, `${file}: ${call.slice(0, 60)} carries a timeout of at most 120000 ms (found ${timeout})`);
      }
    }
  });

  it('workflow check passes on ci.yml and fails on a missing or write-all permissions block', () => {
    const ok = node(['scripts/check-workflows.mjs', '.github/workflows/ci.yml']);
    assert.equal(ok.status, 0, ok.stdout);
    assert.match(ok.stdout, /ok .*ci\.yml/);
    assert.match(ok.stdout, /workflows: 1 checked, 0 failing/);

    const none = makeTree({ 'w.yml': 'name: w\non: push\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo hi\n' });
    const noneRun = node(['scripts/check-workflows.mjs', join(none, 'w.yml')]);
    assert.equal(noneRun.status, 1, noneRun.stdout);
    assert.match(noneRun.stdout, /missing top-level permissions/);

    const jobOnly = makeTree({ 'w.yml': 'name: w\non: push\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n    steps:\n      - run: echo hi\n' });
    assert.equal(node(['scripts/check-workflows.mjs', join(jobOnly, 'w.yml')]).status, 1, 'a job-level block is not the top-level block');

    const writeAll = makeTree({ 'w.yml': 'name: w\non: push\npermissions: write-all\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo hi\n' });
    const writeAllRun = node(['scripts/check-workflows.mjs', join(writeAll, 'w.yml')]);
    assert.equal(writeAllRun.status, 1, writeAllRun.stdout);
    assert.match(writeAllRun.stdout, /permissions: write-all/);

    const noFiles = makeTree({});
    const noFilesRun = node(['scripts/check-workflows.mjs', noFiles]);
    assert.equal(noFilesRun.status, 1, 'zero workflow files is not a pass');
    assert.match(noFilesRun.stdout, /workflows: 0 checked/);
  });

  it('ci.yml is named ci with one verify job and the step order of the acceptance criteria', () => {
    const wf = ci();
    assert.equal(wf.name, 'ci');
    assert.ok('pull_request' in (wf.on ?? {}), 'runs on pull_request');
    assert.deepEqual(wf.on?.push?.branches, ['main']);
    assert.deepEqual(wf.permissions, { contents: 'read' });
    assert.deepEqual(Object.keys(wf.jobs ?? {}), ['verify']);
    assert.equal(wf.jobs.verify.name ?? 'verify', 'verify');
    assert.equal(`${wf.name} / ${wf.jobs.verify.name ?? 'verify'}`, 'ci / verify');
    assert.deepEqual(steps().map((s) => s.name), ['checkout', 'setup node', 'playwright version', 'playwright cache', 'install', 'node --test', 'build', 'determinism compare', 'link check', 'axe', 'performance slot']);
    const byName = Object.fromEntries(steps().map((s) => [s.name, s]));
    assert.match(byName.install?.run ?? '', /npm ci/);
    assert.match(byName.install?.run ?? '', /npx playwright install --with-deps chromium/);
    assert.equal(byName['setup node']?.with?.['node-version-file'], '.node-version');
    assert.equal(byName['setup node']?.with?.cache, 'npm');
    assert.equal(byName['node --test']?.run, 'npm test');
    assert.equal(byName.build?.run, 'npm run build');
    assert.equal(byName['determinism compare']?.run, 'npm run check:determinism');
    assert.equal(byName['link check']?.run, 'npm run check:links');
    assert.equal(byName.axe?.run, 'npm run test:axe');
  });

  /** Run a step's script the way the runner does for a step without `shell:`: `bash -e`. */
  function runStep(script, { cwd, env = {} }) {
    const r = spawnSync('bash', ['-e', '-c', script], { cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 30000 });
    return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  }
  const stepRun = (name) => String(steps().find((s) => s.name === name)?.run ?? '');

  it('playwright cache is keyed by the Playwright pin', () => {
    const byName = Object.fromEntries(steps().map((s) => [s.name, s]));
    assert.equal(byName['playwright version']?.id, 'playwright');
    assert.equal(byName['playwright cache']?.uses, 'actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9');
    assert.deepEqual(byName['playwright cache']?.with, {
      path: '~/.cache/ms-playwright',
      key: 'playwright-${{ runner.os }}-${{ steps.playwright.outputs.version }}',
    });
  });

  it('playwright version writes the pin of package.json to the step output', () => {
    const script = stepRun('playwright version');
    assert.ok(script.length > 0, 'the step has a run script');
    const pkg = JSON.parse(read('package.json'));
    const withPin = (pin) => {
      const copy = JSON.parse(JSON.stringify(pkg));
      if (pin === undefined) delete copy.devDependencies.playwright;
      else copy.devDependencies.playwright = pin;
      return copy;
    };
    const fixture = (copy) => makeTree({ 'package.json': JSON.stringify(copy), out: '' });

    const dir = fixture(withPin('1.66.0'));
    const changed = runStep(script, { cwd: dir, env: { GITHUB_OUTPUT: join(dir, 'out') } });
    assert.equal(changed.status, 0, changed.stderr);
    assert.equal(changed.stdout, 'version=1.66.0\n');
    assert.equal(readFileSync(join(dir, 'out'), 'utf8'), 'version=1.66.0\n');

    const real = makeTree({ out: '' });
    const actual = runStep(script, { cwd: root, env: { GITHUB_OUTPUT: join(real, 'out') } });
    assert.equal(actual.status, 0, actual.stderr);
    assert.equal(actual.stdout, `version=${pkg.devDependencies.playwright}\n`);
    assert.equal(readFileSync(join(real, 'out'), 'utf8'), `version=${pkg.devDependencies.playwright}\n`);

    const noDev = JSON.parse(JSON.stringify(pkg));
    delete noDev.devDependencies;
    for (const copy of [withPin(undefined), noDev]) {
      const missing = fixture(copy);
      const result = runStep(script, { cwd: missing, env: { GITHUB_OUTPUT: join(missing, 'out') } });
      assert.notEqual(result.status, 0, 'a missing pin fails the step');
      assert.equal(readFileSync(join(missing, 'out'), 'utf8'), '', 'no version line is written');
      assert.doesNotMatch(result.stdout, /version=/);
      assert.match(result.stderr, /no devDependencies\.playwright/);
    }
  });

  it('install retries 3 times with 10 second pauses and fails after the third failed attempt', () => {
    const script = stepRun('install');
    assert.ok(script.length > 0, 'the step has a run script');
    // Stubs log "<name> <args>"; the attempt number is the count of npm calls. In attempts up to FAIL_FIRST the odd ones fail in npm, the even ones in npx.
    const stub = (name, failing) => `#!/bin/sh\necho "${name} $*" >> "$STUB_LOG"\n${failing}`;
    const dir = makeTree({
      'bin/npm': stub('npm', 'n=$(grep -c "^npm " "$STUB_LOG")\nif [ "$n" -le "$FAIL_FIRST" ] && [ $((n % 2)) -eq 1 ]; then exit 1; fi\nexit 0\n'),
      'bin/npx': stub('npx', 'n=$(grep -c "^npm " "$STUB_LOG")\nif [ "$n" -le "$FAIL_FIRST" ] && [ $((n % 2)) -eq 0 ]; then exit 1; fi\nif [ "$n" -eq "${FAIL_NPX_AT:-0}" ]; then exit 1; fi\nexit 0\n'),
      'bin/sleep': stub('sleep', 'exit 0\n'),
      'calls.log': '',
    });
    for (const name of ['npm', 'npx', 'sleep']) chmodSync(join(dir, 'bin', name), 0o755);
    const attempt = ['npm ci', 'npx playwright install --with-deps chromium'];
    const run = (failFirst, failNpxAt = 0) => {
      writeFileSync(join(dir, 'calls.log'), '');
      const result = runStep(script, { cwd: dir, env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, STUB_LOG: join(dir, 'calls.log'), FAIL_FIRST: String(failFirst), FAIL_NPX_AT: String(failNpxAt) } });
      return { status: result.status, calls: readFileSync(join(dir, 'calls.log'), 'utf8').trimEnd().split('\n') };
    };

    const third = run(2);
    assert.equal(third.status, 0, 'success on the third attempt exits 0');
    assert.deepEqual(third.calls, ['npm ci', 'sleep 10', ...attempt, 'sleep 10', ...attempt]);

    const failed = run(3);
    assert.notEqual(failed.status, 0, 'three failed attempts fail the step');
    assert.deepEqual(failed.calls, ['npm ci', 'sleep 10', ...attempt, 'sleep 10', 'npm ci']);

    // The third attempt gets past npm ci and fails in npx: the step still fails after 3 attempts and 2 pauses.
    const lastNpx = run(2, 3);
    assert.notEqual(lastNpx.status, 0, 'a third attempt that fails in npx fails the step');
    assert.deepEqual(lastNpx.calls, ['npm ci', 'sleep 10', ...attempt, 'sleep 10', ...attempt]);

    const first = run(0);
    assert.equal(first.status, 0);
    assert.deepEqual(first.calls, attempt);
  });

  it('gating steps cannot be bypassed: no continue-on-error and no if condition', () => {
    const job = ci().jobs?.verify ?? {};
    assert.ok(steps().length > 0, 'the verify job has steps');
    assert.ok(!('continue-on-error' in job) && !('if' in job), 'the job has neither key');
    for (const s of steps()) {
      assert.ok(!('continue-on-error' in s), `${s.name} has no continue-on-error`);
      assert.ok(!('if' in s), `${s.name} has no if condition`);
    }
    const gating = ['node --test', 'determinism compare', 'link check', 'axe'];
    assert.deepEqual(steps().filter((s) => gating.includes(s.name)).map((s) => s.name), gating);
    // Each gating step calls an npm script; that script must be exactly the intended check, run as one plain command,
    // so it neither swallows a failure (`|| true`) nor runs the wrong thing (`node --version`, another check's command).
    const scripts = JSON.parse(read('package.json') || '{}').scripts ?? {};
    const intended = {
      'node --test': ['test', TEST_SCRIPT],
      'determinism compare': ['check:determinism', 'node scripts/check-dist.mjs determinism'],
      'link check': ['check:links', 'node scripts/check-dist.mjs links dist'],
      axe: ['test:axe', 'node --test tests/axe.mjs'],
    };
    for (const name of gating) {
      const run = String(steps().find((s) => s.name === name)?.run ?? '');
      const called = run.match(/^npm (?:run )?([\w:-]+)$/)?.[1];
      const [script, body] = intended[name];
      assert.equal(called, script, `${name} runs the npm script ${script}, got "${run}"`);
      assert.equal(scripts[called], body, `package.json script ${called} is exactly "${body}"`);
    }
  });

  it('the test step prints one line per test file with its wall time as each file ends', () => {
    // Three real test files run with the reporter arguments of `npm test`: a slow one (a before hook that waits), a fast one and a failing one, two at a time.
    const dir = makeTree({
      'a-slow.test.mjs': "import { before, it } from 'node:test';\nbefore(() => new Promise((resolve) => setTimeout(resolve, 1500)));\nit('slow file test', () => {});\n",
      'b-fast.test.mjs': "import { it } from 'node:test';\nit('fast file test', () => {});\n",
      'c-fails.test.mjs': "import { it } from 'node:test';\nimport assert from 'node:assert/strict';\nit('failing file test', () => { assert.equal(1, 2); });\n",
    });
    const words = String(JSON.parse(read('package.json')).scripts?.test ?? '').split(' ');
    assert.equal(words[0], 'node', 'the test script runs node');
    const reporter = pathToFileURL(join(root, 'tests', 'file-times.mjs')).href;
    const args = words.slice(1).map((word) => (word === '--test-reporter=./tests/file-times.mjs' ? `--test-reporter=${reporter}` : word));
    const { NODE_TEST_CONTEXT, ...env } = process.env;
    const r = spawnSync(process.execPath, [...args, '--test-concurrency=2', 'a-slow.test.mjs', 'b-fast.test.mjs', 'c-fails.test.mjs'], { cwd: dir, env, encoding: 'utf8', timeout: 30000 });
    const lines = (r.stdout ?? '').split('\n').filter((line) => line.startsWith('file time: '));
    assert.equal(lines.length, 3, `one file time line per test file, got: ${JSON.stringify(lines)} (stderr: ${(r.stderr ?? '').slice(-200)})`);
    const parsed = lines.map((line) => /^file time: (\S+) (\d+) ms( \(failed\))?$/.exec(line));
    assert.ok(parsed.every((m) => m !== null), `each line is "file time: <path> <ms> ms" with " (failed)" only on a failing file: ${JSON.stringify(lines)}`);
    const byFile = Object.fromEntries(parsed.map((m) => [m[1], { ms: Number(m[2]), failed: m[3] !== undefined, at: lines.indexOf(m[0]) }]));
    assert.deepEqual(Object.keys(byFile).sort(), ['a-slow.test.mjs', 'b-fast.test.mjs', 'c-fails.test.mjs'], 'the lines name the files by their path');
    assert.ok(byFile['a-slow.test.mjs'].ms >= 1500, `the time of the slow file counts its hook: ${byFile['a-slow.test.mjs'].ms} ms`);
    assert.equal(byFile['c-fails.test.mjs'].failed, true, 'the failing file is marked');
    assert.equal(byFile['a-slow.test.mjs'].failed || byFile['b-fast.test.mjs'].failed, false, 'a passing file is not marked');
    assert.ok(byFile['b-fast.test.mjs'].at < byFile['a-slow.test.mjs'].at, 'the fast file is printed before the slow one: the line comes as the file ends, not in file order');
    assert.match(r.stdout, /✔ /, 'the spec output is still printed');
  });

  it('performance slot prints the skip line and no Lighthouse package exists', () => {
    const slot = steps().find((s) => s.name === 'performance slot');
    assert.ok(slot, 'the performance slot step exists');
    assert.ok(!('if' in slot), 'the slot has no if key');
    assert.ok(String(slot.run).includes(SKIP_LINE), 'the slot prints the skip line');
    for (const s of steps().filter((x) => x.name !== 'performance slot')) {
      assert.doesNotMatch(String(s.run ?? ''), /lhci|lighthouse/i, `${s.name} does not run Lighthouse`);
    }
    assert.doesNotMatch(String(slot.run).replace(SKIP_LINE, ''), /lhci|lighthouse/i);
    const lock = JSON.parse(read('package-lock.json') || '{}');
    const names = Object.keys(lock.packages ?? {});
    assert.ok(names.length > 0, 'the lock lists packages');
    assert.deepEqual(names.filter((n) => /lighthouse|@lhci/i.test(n)), []);
    const pkg = JSON.parse(read('package.json'));
    const declared = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    assert.deepEqual(declared.filter((n) => /lighthouse|@lhci/i.test(n)), []);
  });
});

describe('toolchain', () => {
  it('toolchain pins and astro config options match the acceptance criteria', async () => {
    assert.match(read('.node-version'), /^24\.\d+\.\d+\s*$/);
    const pkg = JSON.parse(read('package.json'));
    assert.equal(pkg.engines?.node, '24.x');
    assert.equal(pkg.dependencies?.astro, '7.4.13');
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    assert.ok(Object.keys(all).length >= 5, 'the five planned packages are declared');
    for (const [name, version] of Object.entries(all)) assert.match(version, /^\d+\.\d+\.\d+$/, `${name} is an exact version`);
    const lock = JSON.parse(read('package-lock.json') || '{}');
    assert.ok((lock.lockfileVersion ?? 0) >= 3, 'package-lock.json exists with lockfileVersion >= 3');

    const { default: config } = await import(pathToFileURL(join(root, 'astro.config.mjs')).href);
    assert.equal(config?.output, 'static');
    assert.equal(config?.build?.format, 'directory');
    assert.equal(config?.trailingSlash, 'always');
    assert.deepEqual(config?.i18n?.locales, ['en', 'tr']);
    assert.equal(config?.i18n?.defaultLocale, 'en');
    assert.equal(config?.i18n?.routing?.prefixDefaultLocale, false);
    assert.equal(config?.i18n?.fallback, undefined);
  });
});
