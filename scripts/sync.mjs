// Verified fetch of the synced documents (TASK-007, ADR 0003).
//   node scripts/sync.mjs fetch                     verify .cache/sync/<pin commit>/ or download, verify, cache
//   node scripts/sync.mjs lock [<commit> [<tag>]]   write sync/lock.json for the pin (or for <commit>, then rewrite sync/pin.json)
//   node scripts/sync.mjs pr-prepare [<commit>]     choose the sync target (<commit>, or the newest proofline tag that is ahead), write the pin and the lock (GH-49)
//   node scripts/sync.mjs pr-publish <status> <log> commit pin and lock, push refs/heads/sync/proofline, create or edit the one pull request (GH-49)
// Environment: PROOFLINE_SYNC_ARCHIVE_URL replaces the archive address (tests); a file: URL or an http: URL on 127.0.0.1 or
// localhost, with {commit} replaced by the commit; unset or empty means the default codeload address. It changes only the
// source: the committed sync/lock.json stays the only reference every archive and cache is compared with.
// The two pr- commands also read GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_OUTPUT and PROOFLINE_SYNC_API_URL (https://api.github.com, or an
// http address on 127.0.0.1 or localhost for tests). The token goes only to that API as a bearer token and to git as an extra header for
// https://github.com/; it is never printed, never in an argument and never sent to the archive address.
// Exit status: 0 pass, 1 check or fetch failed, 2 usage. Errors go to stderr, the summary line to stdout.
// This file and scripts/lib/*.mjs import only node: modules, so a test can copy them into a temp project.
import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { blobId, buildLock, commitMismatch, listing, serializeLock, sha256, treeText, validateLock, validatePin, verifyEntries } from './lib/lock.mjs';
import { chooseTagTarget, checkCommitInput, diffLocks, parseMarker, prBody, prTitle, tagForCommit, tagsFrom } from './lib/sync-pr.mjs';
import { GROUPS, groupOf } from './lib/sync-set.mjs';
import { readTarGz } from './lib/tar.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PIN_FILE = join(root, 'sync', 'pin.json');
const LOCK_FILE = join(root, 'sync', 'lock.json');
const CACHE_ROOT = join(root, '.cache', 'sync');
const DEFAULT_ADDRESS = 'https://codeload.github.com/furkansarikaya/proofline/tar.gz/{commit}';
// Measured at delivery (AC-18): one live request to codeload for the 8.4 MB archive of the launch pin took 1.5 s from an
// empty cache, including unpacking and verification. The whole download (connection and body) is cut after this time. shortcut: fixed limit, make it configurable when an archive needs longer than 60 s.
const DOWNLOAD_TIMEOUT_MS = 60000;
// Rounds one fetch looks at the cache folder before it gives up; each round follows a change made by a concurrent fetch.
const ROUNDS = 6;
const USAGE = 'usage: node scripts/sync.mjs fetch | lock [<commit> [<tag>]] | pr-prepare [<commit>] | pr-publish <build-status> <build-log>';
const DEFAULT_API = 'https://api.github.com';
const UPSTREAM = 'furkansarikaya/proofline';
const BRANCH = 'sync/proofline';
const SYNC_FILES = ['sync/pin.json', 'sync/lock.json'];
const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';
// shortcut: fixed limits for the API and git calls, make them configurable when a real run needs more (the first real run is observed in TASK-062).
const API_TIMEOUT_MS = 30000;
const GIT_TIMEOUT_MS = 60000;
const TAG_PAGES = 10;
const LOG_READ_BYTES = 1024 * 1024;
const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

class UsageError extends Error {}

/** The archive address for the commit; the override is accepted only as a file: URL or an http: URL on loopback. */
export function archiveUrl(commit, env = process.env) {
  const override = env.PROOFLINE_SYNC_ARCHIVE_URL;
  const text = (override === undefined || override === '' ? DEFAULT_ADDRESS : override).replaceAll('{commit}', commit);
  if (override === undefined || override === '') return text;
  let url = null;
  try { url = new URL(text); } catch { /* not an address: refused below */ }
  const loopback = url !== null && url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
  if (url === null || url.username !== '' || url.password !== '' || !(loopback || url.protocol === 'file:')) {
    throw new UsageError(`PROOFLINE_SYNC_ARCHIVE_URL must be a file: URL or an http address on 127.0.0.1 or localhost, got ${JSON.stringify(override)}`);
  }
  return url.href;
}

function readJsonFile(file, name) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) { return { errors: [`${name}: cannot be read (${error.code ?? error.message})`] }; }
  try { return { value: JSON.parse(text) }; } catch { return { errors: [`${name}: is not valid JSON`] }; }
}

function readPin() {
  const read = readJsonFile(PIN_FILE, 'sync/pin.json');
  if (read.errors) return read;
  const errors = validatePin(read.value);
  return errors.length > 0 ? { errors } : { pin: read.value };
}

function readLock(pin) {
  const read = readJsonFile(LOCK_FILE, 'sync/lock.json');
  if (read.errors) return read;
  const errors = validateLock(read.value);
  const mismatch = errors.length === 0 ? commitMismatch(pin, read.value) : null;
  if (mismatch !== null) errors.push(mismatch);
  return errors.length > 0 ? { errors } : { lock: read.value };
}

/** Archive bytes from the address; a failure is an Error whose message names the address. */
async function download(url) {
  if (url.startsWith('file:')) {
    try { return readFileSync(fileURLToPath(url)); } catch (error) { throw new Error(`cannot read ${url} (${error.code ?? error.message})`); }
  }
  const failed = (error) => {
    const why = error.name === 'TimeoutError' ? `no answer in ${DOWNLOAD_TIMEOUT_MS} ms` : (error.cause?.code ?? error.cause?.message ?? error.message);
    return new Error(`GET ${url} failed: ${why}`);
  };
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (error) {
    throw failed(error);
  }
  if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
  try {
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw failed(error);
  }
}

/** Download and unpack the archive for the commit: entries, or an Error naming the address. */
async function loadArchive(url) {
  const bytes = await download(url);
  try {
    return readTarGz(bytes);
  } catch (error) {
    throw new Error(`${url}: ${error.message}`);
  }
}

/** Every regular file under dir as POSIX relative paths, sorted; anything else (a link, a device) is reported. */
function walk(dir, prefix = '', odd = []) {
  const files = [];
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) files.push(...walk(dir, rel, odd).files);
    else if (entry.isFile()) files.push(rel);
    else odd.push(rel);
  }
  return { files: files.sort(byPath), odd };
}

/** The cache folder against the lock alone: file set, blob id and sha256 per file, and listing.tsv against tree_sha256. */
export function verifyCache(dir, lock) {
  const label = `.cache/sync/${lock.commit}`;
  const lines = [];
  let walked;
  try { walked = walk(dir); } catch (error) { return [`${label}: cannot be read (${error.code ?? error.message})`]; }
  for (const rel of walked.odd) lines.push(`${label}/${rel}: not a regular file`);
  const present = new Set(walked.files);
  const locked = new Set(lock.files.map((file) => file.path));
  // A concurrent fetch may remove a damaged cache while this one reads it: a read error is a problem line, so the fetch
  // falls through to the download instead of exiting on the error.
  const read = (rel) => {
    try { return readFileSync(join(dir, ...rel.split('/'))); } catch (error) {
      lines.push(`${label}/${rel}: cannot be read (${error.code ?? error.message})`);
      return null;
    }
  };
  for (const file of lock.files) {
    if (!present.has(file.path)) { lines.push(`${label}/${file.path}: missing from the cache`); continue; }
    const bytes = read(file.path);
    if (bytes === null) continue;
    const blob = blobId(bytes);
    const hash = sha256(bytes);
    if (blob !== file.blob) lines.push(`${label}/${file.path}: blob id differs (lock ${file.blob}, cache ${blob})`);
    if (hash !== file.sha256) lines.push(`${label}/${file.path}: sha256 differs (lock ${file.sha256}, cache ${hash})`);
  }
  for (const rel of walked.files) {
    if (rel !== 'listing.tsv' && !locked.has(rel)) lines.push(`${label}/${rel}: not in the lock`);
  }
  if (!present.has('listing.tsv')) lines.push(`${label}/listing.tsv: missing from the cache`);
  else {
    const bytes = read('listing.tsv');
    const hash = bytes === null ? null : sha256(bytes);
    if (hash !== null && hash !== lock.tree_sha256) lines.push(`${label}/listing.tsv: sha256 differs from tree_sha256 (lock ${lock.tree_sha256}, cache ${hash})`);
  }
  return lines.sort(byPath);
}

/** Write a file through a sibling and a rename, so a reader never sees half of it. */
function writeFileAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}`;
  writeFileSync(temp, text);
  renameSync(temp, file);
}

// Test seam: `hooks.at(point)` may return a promise that a test holds back to place one fetch between two of its steps; the
// points are verified-damaged, damaged-removed, before-rename and lost-rename. Production passes no hooks.
const at = async (hooks, point) => { await hooks.at?.(point); };
// A name part no two fetches share, even inside one process (a test drives several fetches in one process).
let sequence = 0;
const unique = () => `${process.pid}-${sequence++}`;

async function writeCache(dir, lock, entries, hooks) {
  mkdirSync(CACHE_ROOT, { recursive: true });
  const temp = `${dir}.tmp-${unique()}`;
  rmSync(temp, { recursive: true, force: true });
  try {
    mkdirSync(temp, { recursive: true });
    const byName = new Map(entries.filter((entry) => entry.type === 'blob').map((entry) => [entry.path, entry.data]));
    for (const file of lock.files) {
      const target = join(temp, ...file.path.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, byName.get(file.path));
    }
    const items = listing(entries);
    writeFileSync(join(temp, 'listing.tsv'), treeText(items));
    await at(hooks, 'before-rename');
    renameSync(temp, dir);
    return items.length;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * A cache folder this fetch judged damaged is never deleted in place: another fetch may have repaired it since the judgement.
 * It is renamed to a sibling of its own (atomic), and what was moved is judged again; a folder that turns out good is put
 * back (or dropped when a repaired folder is already there). A missing folder means someone else handled it.
 */
async function moveAside(dir, lock, hooks) {
  const aside = `${dir}.bad-${unique()}`;
  // A killed fetch may have left a folder under this very name (a pid is reused): it is nobody's, so it goes first. The name is
  // built from the cache path, a fixed string, the pid and a counter only, so it cannot point outside the cache root.
  rmSync(aside, { recursive: true, force: true });
  try { renameSync(dir, aside); } catch (error) {
    // The folder is gone or the name was taken meanwhile: a concurrent fetch handled it, the next round looks again.
    if (error.code === 'ENOENT' || error.code === 'ENOTEMPTY' || error.code === 'EEXIST') return;
    throw error;
  }
  await at(hooks, 'damaged-removed');
  if (verifyCache(aside, lock).length === 0) {
    try { renameSync(aside, dir); return; } catch { /* a folder is back at dir already: the moved good copy is not needed */ }
  }
  rmSync(aside, { recursive: true, force: true });
}

async function fetchCommand(env, log, hooks) {
  const pinned = readPin();
  if (pinned.errors) return log.fail(pinned.errors);
  const { pin } = pinned;
  const locked = readLock(pin);
  if (locked.errors) return log.fail(locked.errors);
  const { lock } = locked;
  const dir = join(CACHE_ROOT, pin.commit);

  // A concurrent fetch may repair, replace or win the rename at any step: every round looks at the folder that is there now,
  // and a lost rename is another round, not an error. The archive is downloaded and verified once.
  let entries = null;
  let lastError = null;
  for (let round = 1; round <= ROUNDS; round++) {
    if (lstatSync(dir, { throwIfNoEntry: false }) !== undefined) {
      const problems = verifyCache(dir, lock);
      if (problems.length === 0) {
        log.out(`sync fetch: ${pin.commit} cache verified (${lock.files.length} files), no request`);
        return 0;
      }
      log.err(problems);
      await at(hooks, 'verified-damaged');
      await moveAside(dir, lock, hooks);
      continue;
    }
    if (entries === null) {
      entries = await loadArchive(archiveUrl(pin.commit, env));
      const problems = verifyEntries(lock, entries);
      if (problems.length > 0) return log.fail([...problems, `sync fetch: ${pin.commit} failed verification against sync/lock.json; nothing cached`]);
    }
    try {
      const count = await writeCache(dir, lock, entries, hooks);
      log.out(`sync fetch: ${pin.commit} verified and cached (${lock.files.length} files, ${count} listing entries)`);
      return 0;
    } catch (error) {
      lastError = error;
      await at(hooks, 'lost-rename');
    }
  }
  throw lastError ?? new Error(`the cache folder for ${pin.commit} kept changing under this fetch`);
}

async function lockCommand(args, env, log) {
  let pin;
  if (args.length > 0) {
    pin = { commit: args[0], tag: args[1] ?? null };
    const errors = validatePin(pin);
    if (errors.length > 0) return log.fail(errors);
  } else {
    const pinned = readPin();
    if (pinned.errors) return log.fail(pinned.errors);
    pin = pinned.pin;
    // An existing lock must belong to the pin: a hand-edited pin is moved with `lock <commit> <tag>` instead.
    if (existsSync(LOCK_FILE)) {
      const locked = readLock(pin);
      if (locked.errors) return log.fail([...locked.errors, 'sync lock: to move the pin and rewrite the lock run: node scripts/sync.mjs lock <commit> <tag>']);
    }
  }
  const url = archiveUrl(pin.commit, env);
  const entries = await loadArchive(url);
  const lock = buildLock(pin.commit, entries);
  writeFileAtomic(LOCK_FILE, serializeLock(lock));
  if (args.length > 0) writeFileAtomic(PIN_FILE, `${JSON.stringify(pin, null, 2)}\n`);
  const counts = GROUPS.map((group) => `${group} ${lock.files.filter((file) => groupOf(file.path) === group).length}`);
  log.out(`sync lock: ${pin.commit} ${counts.join(', ')} (${lock.files.length} files)`);
  return 0;
}

// ---------- pr-prepare and pr-publish (GH-49) ----------

/** The API address: unset or empty means api.github.com; the override is accepted only as exactly that address or an http address on loopback. */
function apiBase(env) {
  const value = env.PROOFLINE_SYNC_API_URL;
  if (value === undefined || value === '') return DEFAULT_API;
  let url = null;
  try { url = new URL(value); } catch { /* not an address: refused below */ }
  const plain = url !== null && url.username === '' && url.password === '' && !/[?#]/.test(value);
  const github = plain && url.protocol === 'https:' && url.hostname === 'api.github.com' && url.port === '' && url.pathname === '/';
  const loopback = plain && url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
  if (!(github || loopback)) throw new UsageError(`PROOFLINE_SYNC_API_URL must be ${DEFAULT_API} or an http address on 127.0.0.1 or localhost, got ${JSON.stringify(value)}`);
  return url.href.replace(/\/+$/, '');
}

/** The settings of the two pr- commands, checked before any read or request: a refused value is a UsageError (exit 2). */
function prConfig(env) {
  const token = env.GITHUB_TOKEN;
  if (typeof token !== 'string' || token === '' || /[\s\u0000-\u001f\u007f]/.test(token)) {
    throw new UsageError('GITHUB_TOKEN must be set, not empty and without white space or control characters');
  }
  const repository = env.GITHUB_REPOSITORY ?? '';
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repository) || ['.', '..'].includes(repository.split('/')[1])) {
    throw new UsageError(`GITHUB_REPOSITORY must be owner/name, got ${JSON.stringify(repository)}`);
  }
  return { token, repository, owner: repository.split('/')[0], api: apiBase(env), output: env.GITHUB_OUTPUT ?? '' };
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** One API request: bearer token, no redirect, 30 s for the whole exchange. Returns {status, json}; a status outside 2xx and `accept` is an Error. */
async function call(cfg, method, path, body, accept = []) {
  const headers = { authorization: `Bearer ${cfg.token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'proofline-site-sync' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let status;
  let text;
  try {
    const response = await fetch(`${cfg.api}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    status = response.status;
    text = await response.text();
  } catch (error) {
    const why = error.name === 'TimeoutError' ? `no answer in ${API_TIMEOUT_MS} ms` : (error.cause?.code ?? error.cause?.message ?? error.message);
    throw new Error(`${method} ${path} failed: ${why}`);
  }
  const ok = status >= 200 && status < 300;
  if (!ok && !accept.includes(status)) throw new Error(`${method} ${path} answered ${status}`);
  let json = null;
  if (text !== '') {
    try { json = JSON.parse(text); } catch { if (ok) throw new Error(`${method} ${path} answered something that is not JSON`); }
  }
  return { status, json };
}

/** All version tags of the upstream repository, at most 10 pages of 100. */
async function fetchTags(cfg) {
  const pages = [];
  for (let page = 1; page <= TAG_PAGES; page++) {
    const { json } = await call(cfg, 'GET', `/repos/${UPSTREAM}/tags?per_page=100&page=${page}`);
    if (!Array.isArray(json)) throw new Error(`GET /repos/${UPSTREAM}/tags answered something that is not an array`);
    pages.push(json);
    if (json.length < 100) return tagsFrom(pages);
  }
  throw new Error(`the tag list of ${UPSTREAM} has more than ${TAG_PAGES} pages of 100`);
}

/** The compare status of two commits of the upstream repository, as the API words it. */
async function compareStatus(cfg, base, head) {
  const { json } = await call(cfg, 'GET', `/repos/${UPSTREAM}/compare/${base}...${head}`);
  if (!isObject(json) || typeof json.status !== 'string') throw new Error(`GET /repos/${UPSTREAM}/compare/${base}...${head} answered no status`);
  return json.status;
}

/** The open pull request from the sync branch (at most one) as {number, draft, node_id}, or null. */
async function openPull(cfg) {
  const head = encodeURIComponent(`${cfg.owner}:${BRANCH}`);
  const { json } = await call(cfg, 'GET', `/repos/${cfg.repository}/pulls?state=open&head=${head}&base=main&per_page=100`);
  if (!Array.isArray(json)) throw new Error(`GET /repos/${cfg.repository}/pulls answered something that is not an array`);
  for (const pull of json) {
    if (!isObject(pull) || !Number.isInteger(pull.number) || pull.number < 1 || typeof pull.draft !== 'boolean' || typeof pull.node_id !== 'string') {
      throw new Error(`GET /repos/${cfg.repository}/pulls answered a pull request without number, draft or node_id`);
    }
  }
  if (json.length > 1) throw new Error(`${json.length} open pull requests come from ${BRANCH}; at most 1 is allowed`);
  return json[0] ?? null;
}

/** Run git in the project folder with fixed arguments. `auth` adds the token as an extra header for https://github.com/ (environment only, never an argument or a file). */
function git(cfg, env, args, { auth = false, identity = false, allowFailure = false } = {}) {
  const childEnv = { ...env, GIT_TERMINAL_PROMPT: '0' };
  delete childEnv.GITHUB_TOKEN;
  if (auth) {
    const count = Number.parseInt(env.GIT_CONFIG_COUNT ?? '0', 10);
    const at = Number.isInteger(count) && count >= 0 ? count : 0;
    childEnv.GIT_CONFIG_COUNT = String(at + 1);
    childEnv[`GIT_CONFIG_KEY_${at}`] = 'http.https://github.com/.extraheader';
    childEnv[`GIT_CONFIG_VALUE_${at}`] = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${cfg.token}`).toString('base64')}`;
  }
  if (identity) Object.assign(childEnv, { GIT_AUTHOR_NAME: 'github-actions[bot]', GIT_COMMITTER_NAME: 'github-actions[bot]', GIT_AUTHOR_EMAIL: BOT_EMAIL, GIT_COMMITTER_EMAIL: BOT_EMAIL });
  const result = spawnSync('git', args, { cwd: root, env: childEnv, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  if (result.error === undefined && result.status === 0) return result.stdout;
  if (allowFailure) return null;
  const why = result.error?.code ?? (result.stderr ?? '').trim().split('\n')[0];
  throw new Error(`git ${args[0]} failed: ${String(why).replaceAll(cfg.token, '***')}`);
}

/** A file of the commit HEAD as text, or null when HEAD has none. */
const headFile = (cfg, env, path) => git(cfg, env, ['show', `HEAD:${path}`], { allowFailure: true });

function parseJson(text, name) {
  try { return JSON.parse(text); } catch { throw new Error(`${name}: is not valid JSON`); }
}

/** A pin from text, checked with validatePin; an Error names the source. */
function pinFrom(text, name) {
  if (text === null) throw new Error(`${name}: cannot be read`);
  const errors = validatePin(parseJson(text, name));
  if (errors.length > 0) throw new Error(`${name}: ${errors.join('; ')}`);
  return JSON.parse(text);
}

function setOutput(cfg, name, value) {
  if (cfg.output !== '') appendFileSync(cfg.output, `${name}=${value}\n`);
}

const targetLabel = (target) => target.tag ?? target.commit;

const SYNC_RED = 'sync-red';

async function convertToDraft(cfg, open) {
  const { json } = await call(cfg, 'POST', '/graphql', { query: 'mutation($id: ID!) { convertPullRequestToDraft(input: {pullRequestId: $id}) { pullRequest { isDraft } } }', variables: { id: open.node_id } });
  if (isObject(json) && Array.isArray(json.errors) && json.errors.length > 0) throw new Error('POST /graphql: convertPullRequestToDraft failed');
}

/** Create the sync-red label when it is missing, then put it on the pull request. */
async function labelRed(cfg, number) {
  const present = await call(cfg, 'GET', `/repos/${cfg.repository}/labels/${SYNC_RED}`, undefined, [404]);
  if (present.status === 404) {
    await call(cfg, 'POST', `/repos/${cfg.repository}/labels`, { name: SYNC_RED, color: 'd73a4a', description: 'Sync pull request whose build failed' }, [422]);
  }
  await call(cfg, 'POST', `/repos/${cfg.repository}/issues/${number}/labels`, { labels: [SYNC_RED] });
}

/**
 * The open pull request already pins `target` and its body records a finished build of it (the marker names the full target commit and
 * tag, build passed or failed): no ref is written and no new build is needed. Repair title, draft state and label in place when a
 * failed update left them stale; returns what was repaired.
 */
async function repairPull(cfg, open, target, build) {
  const fixed = [];
  if (open.title !== prTitle(target)) {
    await call(cfg, 'PATCH', `/repos/${cfg.repository}/pulls/${open.number}`, { title: prTitle(target) });
    fixed.push('title');
  }
  if (build !== 'passed' && !open.draft) {
    await convertToDraft(cfg, open);
    fixed.push('draft');
  }
  if (build === 'failed' && !(Array.isArray(open.labels) && open.labels.some((entry) => isObject(entry) && entry.name === SYNC_RED))) {
    await labelRed(cfg, open.number);
    fixed.push('label');
  }
  return fixed;
}

async function prepareCommand(commit, cfg, env, log) {
  const headPin = pinFrom(headFile(cfg, env, 'sync/pin.json'), 'sync/pin.json of HEAD');
  const tags = await fetchTags(cfg);
  const open = await openPull(cfg);
  let openPin = null;
  if (open !== null) {
    git(cfg, env, ['fetch', '--no-tags', '--refmap=', 'origin', `refs/heads/${BRANCH}`], { auth: true });
    openPin = pinFrom(git(cfg, env, ['show', 'FETCH_HEAD:sync/pin.json']), `sync/pin.json of ${BRANCH}`);
  }
  let target;
  if (commit !== null) {
    target = { commit, tag: tagForCommit(tags, commit) };
  } else {
    // Tag-follow compares against what the open pull request pins, so an older tag never replaces a newer manual target.
    const base = openPin?.commit ?? headPin.commit;
    let stoppedAt = null;
    target = await chooseTagTarget(tags, base, async (from, to) => {
      stoppedAt = await compareStatus(cfg, from, to);
      return stoppedAt;
    });
    // The walk ends at `identical` when the newest tag is the target the open pull request already pins.
    if (target === null && openPin !== null && stoppedAt === 'identical' && tags.some((tag) => tag.name === openPin.tag && tag.commit === openPin.commit)) target = { commit: openPin.commit, tag: openPin.tag };
    if (target === null) {
      setOutput(cfg, 'due', 'false');
      log.out(`sync pr-prepare: no tag is ahead of ${base}; nothing to sync`);
      return 0;
    }
  }
  if (openPin !== null && openPin.commit === target.commit && openPin.tag === target.tag) {
    // The branch already holds this target. A recorded build result of it is kept: no ref is written, only title, draft state and label are repaired.
    // A result that is unknown (no marker, a marker of another target or build=unknown) is never guessed: the build runs again, and pr-publish
    // then edits the pull request without a push because the branch already holds the target.
    const marker = parseMarker(open.body);
    if (marker !== null && marker.commit === target.commit && marker.tag === target.tag && marker.build !== 'unknown') {
      const repaired = await repairPull(cfg, open, openPin, marker.build);
      setOutput(cfg, 'due', 'false');
      log.out(repaired.length === 0 ? `sync pr-prepare: a pull request for ${targetLabel(target)} is already open (#${open.number})` : `sync pr-prepare: pull request #${open.number} for ${targetLabel(target)} repaired in place (${repaired.join(', ')})`);
      return 0;
    }
    log.out(`sync pr-prepare: pull request #${open.number} for ${targetLabel(target)} has no recorded build result; building again`);
  }
  const locked = await lockCommand(target.tag === null ? [target.commit] : [target.commit, target.tag], env, log);
  if (locked !== 0) return locked;
  const same = SYNC_FILES.every((path) => headFile(cfg, env, path) === readFileSync(join(root, ...path.split('/')), 'utf8'));
  setOutput(cfg, 'due', same ? 'false' : 'true');
  log.out(same ? 'sync pr-prepare: nothing to sync' : `sync pr-prepare: target ${target.tag ?? 'no tag'} ${target.commit}, pin and lock written`);
  return 0;
}

/** The last 1 MiB of a file as text. */
function readTail(file) {
  const fd = openSync(file, 'r');
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, LOG_READ_BYTES);
    const bytes = Buffer.alloc(length);
    readSync(fd, bytes, 0, length, size - length);
    return bytes.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/** Whether origin's sync branch already holds exactly the pin and the lock of the working tree (a failed fetch or a missing branch: no). */
function branchHoldsWorkingTree(cfg, env) {
  if (git(cfg, env, ['fetch', '--no-tags', '--refmap=', 'origin', `refs/heads/${BRANCH}`], { auth: true, allowFailure: true }) === null) return false;
  return SYNC_FILES.every((path) => git(cfg, env, ['show', `FETCH_HEAD:${path}`], { allowFailure: true }) === readFileSync(join(root, ...path.split('/')), 'utf8'));
}

async function publishCommand(status, logFile, cfg, env, log) {
  const changed = git(cfg, env, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0').filter((entry) => entry !== '').map((entry) => entry.slice(3));
  const outside = changed.filter((path) => !SYNC_FILES.includes(path));
  if (outside.length > 0) throw new Error(`the working tree changes more than ${SYNC_FILES.join(' and ')}: ${outside.slice(0, 5).join(', ')}; nothing was pushed`);
  if (changed.length === 0) throw new Error(`the working tree has no change in ${SYNC_FILES.join(' or ')}; nothing was pushed`);
  const pinned = readPin();
  if (pinned.errors) return log.fail(pinned.errors);
  const locked = readLock(pinned.pin);
  if (locked.errors) return log.fail(locked.errors);
  const oldPin = pinFrom(headFile(cfg, env, 'sync/pin.json'), 'sync/pin.json of HEAD');
  const oldLockText = headFile(cfg, env, 'sync/lock.json');
  if (oldLockText === null) throw new Error('sync/lock.json of HEAD: cannot be read');
  const oldLock = parseJson(oldLockText, 'sync/lock.json of HEAD');
  const lockErrors = validateLock(oldLock);
  if (lockErrors.length > 0) throw new Error(`sync/lock.json of HEAD: ${lockErrors.join('; ')}`);

  const newPin = pinned.pin;
  const red = status !== 0;
  const title = prTitle(newPin);
  const body = prBody({ oldPin, newPin, diff: diffLocks(oldLock, locked.lock), build: { status, log: readTail(logFile) } });

  // An open pull request whose branch already holds this pin and lock (a run whose edit failed after the push) is only edited:
  // no commit, no push. Otherwise one commit on top of HEAD by plumbing, so no local branch moves; the push is the only write to the remote.
  const open = await openPull(cfg);
  if (open === null || !branchHoldsWorkingTree(cfg, env)) {
    git(cfg, env, ['add', '--', ...SYNC_FILES]);
    const tree = git(cfg, env, ['write-tree']).trim();
    const sha = git(cfg, env, ['commit-tree', tree, '-p', 'HEAD', '-m', title], { identity: true }).trim();
    const touched = git(cfg, env, ['diff', '--name-only', 'HEAD', sha]).split('\n').filter((path) => path !== '');
    if (touched.length === 0 || touched.some((path) => !SYNC_FILES.includes(path))) throw new Error(`the commit would change ${touched.join(', ') || 'nothing'}, not the pin and the lock; nothing was pushed`);
    git(cfg, env, ['push', '--force', '--no-verify', '--no-follow-tags', 'origin', `${sha}:refs/heads/${BRANCH}`], { auth: true });
  }

  let number;
  let verb;
  if (open === null) {
    const created = await call(cfg, 'POST', `/repos/${cfg.repository}/pulls`, { title, body, head: BRANCH, base: 'main', draft: red });
    if (!isObject(created.json) || !Number.isInteger(created.json.number)) throw new Error(`POST /repos/${cfg.repository}/pulls answered no pull request number`);
    number = created.json.number;
    verb = 'created';
  } else {
    await call(cfg, 'PATCH', `/repos/${cfg.repository}/pulls/${open.number}`, { title, body });
    if (red && !open.draft) {
      await convertToDraft(cfg, open);
    }
    number = open.number;
    verb = 'updated';
  }
  if (red) await labelRed(cfg, number);
  log.out(`sync pr-publish: #${number} ${verb} for ${targetLabel(newPin)}, build ${red ? `failed (exit ${status})` : 'passed'}`);
  return 0;
}

/** `pr-publish <build-status> <build-log>`: the arguments and the settings are checked here, before git or the API is touched. */
async function publishFromArguments(args, env, log) {
  if (args.length !== 2) throw new UsageError(`pr-publish needs a build status and a build log\n${USAGE}`);
  if (!/^(0|[1-9][0-9]{0,2})$/.test(args[0]) || Number(args[0]) > 255) throw new UsageError(`pr-publish: the build status must be an integer from 0 to 255, got ${JSON.stringify(args[0]).slice(0, 80)}`);
  let stat = null;
  try { stat = statSync(args[1]); } catch { /* refused below */ }
  if (stat === null || !stat.isFile()) throw new UsageError(`pr-publish: the build log must be a readable file, got ${JSON.stringify(args[1]).slice(0, 200)}`);
  return publishCommand(Number(args[0]), args[1], prConfig(env), env, log);
}

/** Run a command line (without node and the script path); returns the exit status. */
export async function main(argv, env = process.env, hooks = {}) {
  const stdout = [];
  const stderr = [];
  const log = {
    out: (line) => stdout.push(line),
    err: (lines) => stderr.push(...[].concat(lines)),
    fail(lines) { this.err(lines); return 1; },
  };
  let status;
  const [command, ...args] = argv;
  try {
    const known = (command === 'fetch' && args.length === 0) || (command === 'lock' && args.length <= 2) || (command === 'pr-prepare' && args.length <= 1) || command === 'pr-publish';
    if (!known) throw new UsageError(USAGE);
    archiveUrl('0'.repeat(40), env); // a refused override exits 2 before anything is read or requested
    if (command === 'pr-prepare') {
      const input = checkCommitInput(args[0]);
      if (input.error !== undefined) throw new UsageError(`pr-prepare: ${input.error}`);
      status = await prepareCommand(input.commit, prConfig(env), env, log);
    } else if (command === 'pr-publish') {
      status = await publishFromArguments(args, env, log);
    } else {
      status = command === 'fetch' ? await fetchCommand(env, log, hooks) : await lockCommand(args, env, log);
    }
  } catch (error) {
    stderr.push(error instanceof UsageError ? error.message : `sync ${command}: ${error.message}`);
    status = error instanceof UsageError ? 2 : 1;
  }
  if (stdout.length > 0) process.stdout.write(`${stdout.join('\n')}\n`);
  if (stderr.length > 0) process.stderr.write(`${stderr.join('\n')}\n`);
  return status;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((status) => { process.exitCode = status; });
}
