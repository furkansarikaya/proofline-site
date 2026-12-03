// GH-49: the document sync workflow (.github/workflows/sync.yml) and the commands `pr-prepare` and `pr-publish` of
// scripts/sync.mjs. The workflow file is parsed and scanned as text (AC-1, AC-5). The commands run as child processes in a temp
// project that is a git clone of a local bare `origin`, against a fake GitHub API and a fake archive server on 127.0.0.1, so no test
// makes a network request, touches the repository's own refs or needs a credential (AC-2 to AC-5). Every project is a temp copy of
// the scripts; after each scenario the refs of `origin` and of the clone are compared with their state before it.
import { after, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import YAML from 'yaml';
import { buildLock, serializeLock, validateLock } from '../scripts/lib/lock.mjs';
import { readTarGz } from '../scripts/lib/tar.mjs';
import { chooseTagTarget, compareVersions, diffLocks, fence, codeSpan, logTail, prBody, prTitle, tagForCommit, tagsFrom } from '../scripts/lib/sync-pr.mjs';
import { makeTempDir, removeTempDirs, sweepStale } from './temp-dirs.mjs';

sweepStale();
after(removeTempDirs);

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (name) => JSON.parse(readFileSync(join(repo, 'tests', 'fixtures', 'sync-pr', name), 'utf8'));
const read = (rel) => readFileSync(join(repo, rel), 'utf8');

const TOKEN = 'test-token-not-a-secret';
const REPO = 'furkansarikaya/proofline-site';
const UPSTREAM = '/repos/furkansarikaya/proofline';
const BRANCH = 'sync/proofline';
const MAIN = 'b6d7f0ffc0e4177bbcbf8b135f1bc607b94823dd';
const C174 = 'd174d174d174d174d174d174d174d174d174d174';
const C171 = 'a171a171a171a171a171a171a171a171a171a171';
const BEE = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const CEE = 'cccccccccccccccccccccccccccccccccccccccc';
const NOTAG = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

// ---------- fixture archives ----------

const OLD_FILES = {
  'README.md': 'Readme of v0.0.173\n',
  'docs/guides/alpha.md': '# Alpha\n',
  'docs/guides/beta.md': '# Beta\n',
  'docs/proof.md': '# Proof of v0.0.173\n',
  'docs/limits.md': '# Limits\n',
  'skills/one/SKILL.md': '# Skill one\n',
};
const NEW_FILES = {
  'README.md': 'Readme of v0.0.174\n',
  'docs/guides/alpha.md': '# Alpha\n',
  'docs/guides/gamma.md': '# Gamma\n',
  'docs/proof.md': '# Proof of v0.0.174\n',
  'docs/limits.md': '# Limits\n',
  'skills/one/SKILL.md': '# Skill one\n',
  'skills/two/SKILL.md': '# Skill two\n',
};
const NEWER_FILES = { ...NEW_FILES, 'docs/concepts/delta.md': '# Delta\n' };

const pad = (n) => (512 - (n % 512)) % 512;
function header(name, size, type) {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, 'utf8');
  h.write('0000644\0', 100);
  h.write('0000000\0', 108);
  h.write('0000000\0', 116);
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  h.write('00000000000\0', 136);
  h.write('        ', 148);
  h.write(type, 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return h;
}
const entry = (path, data = '', type = '0') => {
  const body = Buffer.from(data);
  return Buffer.concat([header(path, body.length, type), body, Buffer.alloc(pad(body.length))]);
};

/** A codeload-like archive of the files: global pax header, top folder, directories, files, end blocks, gzip. */
function archiveOf(files, commit) {
  const top = `proofline-${commit}`;
  const dirs = new Set();
  for (const path of Object.keys(files)) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  const parts = [entry('pax_global_header', `52 comment=${commit}\n`, 'g'), entry(`${top}/`, '', '5')];
  for (const dir of [...dirs].sort()) parts.push(entry(`${top}/${dir}/`, '', '5'));
  for (const [path, data] of Object.entries(files)) parts.push(entry(`${top}/${path}`, data));
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));
}
const lockTextOf = (files, commit) => serializeLock(buildLock(commit, readTarGz(archiveOf(files, commit))));

// ---------- git, servers, projects ----------

const GIT_BASE = (() => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') || key.startsWith('GITHUB_') || key.startsWith('PROOFLINE_SYNC_')) delete env[key];
  return { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
})();
const GIT_SETUP = { ...GIT_BASE, GIT_AUTHOR_NAME: 'Setup', GIT_AUTHOR_EMAIL: 'setup@example.com', GIT_COMMITTER_NAME: 'Setup', GIT_COMMITTER_EMAIL: 'setup@example.com' };

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, env: GIT_SETUP, encoding: 'utf8', timeout: 25000 });
  assert.equal(r.status, 0, `git ${args.join(' ')} exits 0: ${r.stderr}`);
  return r.stdout.trim();
}
const gitStatus = (cwd, ...args) => spawnSync('git', args, { cwd, env: GIT_SETUP, encoding: 'utf8', timeout: 25000 }).status;
const refsOf = (cwd) => git(cwd, 'for-each-ref', '--format=%(refname) %(objectname)');

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}`,
      close: () => new Promise((done) => { server.close(() => done()); server.closeAllConnections(); }),
    }));
  });
}
const readBody = (req) => new Promise((resolve) => { const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); });

/** The fake GitHub API: fixture tags and compare answers, and a small state (open pull requests, labels) so a create is seen by the next list. */
async function startApi() {
  const state = {
    requests: [],
    tags: fixture('tags.json'),
    compare: fixture('compare.json'),
    pulls: [],
    labels: new Set(),
    next: 1,
    override: null,
  };
  const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const server = await listen(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const text = await readBody(req);
    let body = null;
    try { body = text === '' ? null : JSON.parse(text); } catch { body = text; }
    const record = { method: req.method, path: url.pathname, search: url.search, authorization: req.headers.authorization ?? null, headers: req.headers, body };
    state.requests.push(record);
    if (state.override?.(record, res, send) === true) return;
    const route = `${req.method} ${url.pathname}`;
    let m;
    if (route === `GET ${UPSTREAM}/tags`) {
      const per = Number(url.searchParams.get('per_page'));
      const page = Number(url.searchParams.get('page'));
      return send(res, 200, state.tags.slice((page - 1) * per, page * per));
    }
    if ((m = new RegExp(`^GET ${UPSTREAM}/compare/(.+)$`).exec(route))) {
      const answer = state.compare[decodeURIComponent(m[1])];
      return answer === undefined ? send(res, 404, { message: 'Not Found' }) : send(res, 200, answer);
    }
    if (route === `GET /repos/${REPO}/pulls`) {
      const open = url.searchParams.get('state') === 'open' && url.searchParams.get('head') === `furkansarikaya:${BRANCH}`;
      return send(res, 200, open ? state.pulls.filter((p) => p.state === 'open') : []);
    }
    if (route === `POST /repos/${REPO}/pulls`) {
      if (state.pulls.some((p) => p.state === 'open' && p.head.ref === body.head)) return send(res, 422, { message: 'A pull request already exists' });
      const pull = { number: state.next++, node_id: `PR_node_${state.next - 1}`, state: 'open', draft: body.draft === true, title: body.title, body: body.body, labels: [], head: { ref: body.head }, base: { ref: body.base } };
      state.pulls.push(pull);
      return send(res, 201, pull);
    }
    if ((m = new RegExp(`^PATCH /repos/${REPO}/pulls/(\\d+)$`).exec(route))) {
      const pull = state.pulls.find((p) => p.number === Number(m[1]));
      if (pull === undefined) return send(res, 404, { message: 'Not Found' });
      for (const key of ['title', 'body']) if (key in body) pull[key] = body[key];
      return send(res, 200, pull);
    }
    if (route === `GET /repos/${REPO}/labels/sync-red`) return state.labels.has('sync-red') ? send(res, 200, { name: 'sync-red' }) : send(res, 404, { message: 'Not Found' });
    if (route === `POST /repos/${REPO}/labels`) {
      if (state.labels.has(body.name)) return send(res, 422, { message: 'Validation Failed', errors: [{ code: 'already_exists' }] });
      state.labels.add(body.name);
      return send(res, 201, { name: body.name });
    }
    if ((m = new RegExp(`^POST /repos/${REPO}/issues/(\\d+)/labels$`).exec(route))) {
      const pull = state.pulls.find((p) => p.number === Number(m[1]));
      for (const name of body.labels) if (pull !== undefined && !pull.labels.some((l) => l.name === name)) pull.labels.push({ name });
      return send(res, 200, body.labels.map((name) => ({ name })));
    }
    if (route === 'POST /graphql') {
      const pull = state.pulls.find((p) => p.node_id === body.variables?.id);
      if (!String(body.query).includes('convertPullRequestToDraft') || pull === undefined) return send(res, 200, { errors: [{ message: 'bad mutation' }] });
      pull.draft = true;
      return send(res, 200, { data: { convertPullRequestToDraft: { pullRequest: { isDraft: true } } } });
    }
    return send(res, 404, { message: `no route ${route}` });
  });
  return { ...state, state, url: server.url, close: server.close };
}

async function startArchives(archives) {
  const requests = [];
  const server = await listen((req, res) => {
    const record = { method: req.method, url: req.url, authorization: req.headers.authorization ?? null, headers: req.headers };
    requests.push(record);
    const bytes = archives.get(req.url.replace(/^\/archive\//, ''));
    if (bytes === undefined) { res.writeHead(404); res.end('no'); return; }
    res.writeHead(200, { 'content-type': 'application/gzip' });
    res.end(bytes);
  });
  return { requests, url: `${server.url}/archive/{commit}`, close: server.close };
}

/** A temp project: a git clone of a local bare origin whose `main` holds the scripts, the pin (v0.0.173) and the lock of OLD_FILES. */
function makeWorld() {
  const root = makeTempDir('proofline-site-');
  const origin = join(root, 'origin.git');
  const clone = join(root, 'clone');
  mkdirSync(origin);
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  mkdirSync(join(clone, 'scripts'), { recursive: true });
  mkdirSync(join(clone, 'sync'));
  cpSync(join(repo, 'scripts', 'sync.mjs'), join(clone, 'scripts', 'sync.mjs'));
  cpSync(join(repo, 'scripts', 'lib'), join(clone, 'scripts', 'lib'), { recursive: true });
  writeFileSync(join(clone, 'sync', 'pin.json'), `${JSON.stringify({ commit: MAIN, tag: 'v0.0.173' }, null, 2)}\n`);
  writeFileSync(join(clone, 'sync', 'lock.json'), lockTextOf(OLD_FILES, MAIN));
  git(clone, 'init', '-q', '-b', 'main');
  git(clone, 'add', '-A');
  git(clone, 'commit', '-q', '-m', 'base');
  git(clone, 'remote', 'add', 'origin', origin);
  // As actions/checkout leaves it: the fetch refspec names the one branch, so a push of another branch writes no remote-tracking ref in the clone.
  git(clone, 'config', '--replace-all', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
  git(clone, 'push', '-q', 'origin', 'main');
  const archives = new Map([[MAIN, archiveOf(OLD_FILES, MAIN)], [C174, archiveOf(NEW_FILES, C174)]]);
  return { root, origin, clone, archives, outputFile: join(root, 'github-output.txt'), logFile: join(root, 'build.log') };
}

/** Run `fn(world, api, archive)` with a fresh project and both fake servers, closing the servers afterwards. */
async function scenario(fn) {
  const world = makeWorld();
  const api = await startApi();
  const archive = await startArchives(world.archives);
  try {
    await fn(world, api, archive);
  } finally {
    await api.close();
    await archive.close();
  }
}

function runCli(world, api, archive, args, extra = {}) {
  const env = { ...GIT_BASE, GITHUB_TOKEN: TOKEN, GITHUB_REPOSITORY: REPO, PROOFLINE_SYNC_API_URL: api.url, PROOFLINE_SYNC_ARCHIVE_URL: archive.url, GITHUB_OUTPUT: world.outputFile, ...extra };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  writeFileSync(world.outputFile, '');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/sync.mjs', ...args], { cwd: world.clone, env, timeout: 25000 });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', reject);
    child.on('close', (status) => {
      const due = readFileSync(world.outputFile, 'utf8').split('\n').filter((l) => l.startsWith('due=')).at(-1) ?? null;
      resolve({ status, stdout, stderr, due });
    });
  });
}

const prepare = (world, api, archive, commit, extra) => runCli(world, api, archive, commit === undefined ? ['pr-prepare'] : ['pr-prepare', commit], extra);
function publish(world, api, archive, status, logText = 'build output\n', extra) {
  writeFileSync(world.logFile, logText);
  return runCli(world, api, archive, ['pr-publish', String(status), world.logFile], extra);
}

const snapshot = (world) => ({ origin: refsOf(world.origin), clone: refsOf(world.clone) });
const withoutSyncBranch = (refs) => refs.split('\n').filter((l) => l !== '' && !l.startsWith(`refs/heads/${BRANCH} `)).join('\n');
const writesOf = (api) => api.requests.filter((r) => r.method !== 'GET');
const pullCreates = (api) => api.requests.filter((r) => r.method === 'POST' && r.path === `/repos/${REPO}/pulls`);
const pullPatches = (api) => api.requests.filter((r) => r.method === 'PATCH');

/** The invariant of every scenario (AC-4): origin differs from the snapshot at most in the sync branch, the clone not at all, and no request goes where it must not. */
function assertOnlySyncBranch(world, api, before) {
  const after = snapshot(world);
  assert.equal(withoutSyncBranch(after.origin), withoutSyncBranch(before.origin), 'origin refs differ at most in refs/heads/sync/proofline');
  assert.equal(after.clone, before.clone, 'the refs of the clone are unchanged');
  for (const r of api.requests) {
    assert.ok(!/\/git\/|\/actions\/|\/merge|\/dispatches/.test(r.path), `no request to ${r.method} ${r.path}`);
    assert.notEqual(r.method, 'DELETE', 'no DELETE request');
  }
}

const sectionOf = (body, heading) => {
  const at = body.indexOf(`### ${heading}`);
  assert.ok(at >= 0, `the body has the heading "### ${heading}"`);
  const rest = body.slice(at + heading.length + 4);
  const next = rest.search(/\n### /);
  return next === -1 ? rest : rest.slice(0, next);
};
const pinOnBranch = (world) => JSON.parse(git(world.origin, 'show', `${BRANCH}:sync/pin.json`));

// ---------- AC-1: the workflow file ----------

const WORKFLOW = '.github/workflows/sync.yml';
const syncText = () => read(WORKFLOW);
const syncDoc = () => YAML.parse(syncText());
const ciUses = () => [...read('.github/workflows/ci.yml').matchAll(/uses:\s*(\S+)\s*#\s*(v\d+\.\d+\.\d+)/g)].map((m) => `${m[1]} # ${m[2]}`);

it('sync.yml has only the schedule and manual triggers, least permissions, the token as its only secret and pinned actions', () => {
  const text = syncText();
  const wf = syncDoc();
  assert.deepEqual(Object.keys(wf.on).sort(), ['schedule', 'workflow_dispatch'], 'the only triggers are schedule and workflow_dispatch');
  assert.equal(wf.on.schedule.length, 1, 'one cron entry');
  const cron = wf.on.schedule[0].cron.split(' ');
  assert.equal(cron.length, 5, 'the cron expression has five fields');
  assert.equal(cron[2], '*', 'weekly: day of month is every');
  assert.equal(cron[3], '*', 'weekly: month is every');
  assert.match(cron[4], /^[0-6]$/, 'weekly: one weekday');
  assert.deepEqual(Object.keys(wf.on.workflow_dispatch.inputs), ['commit'], 'one input, commit');
  assert.notEqual(wf.on.workflow_dispatch.inputs.commit.required, true, 'the commit input is optional');
  assert.deepEqual(wf.permissions, { contents: 'write', 'pull-requests': 'write', issues: 'write' });
  const secrets = text.match(/secrets\.[A-Za-z0-9_]+/g) ?? [];
  assert.ok(secrets.length > 0 && secrets.every((s) => s === 'secrets.GITHUB_TOKEN'), `the only secret is secrets.GITHUB_TOKEN, got ${secrets}`);
  assert.equal((text.match(/\bsecrets\b/g) ?? []).length, secrets.length, 'no other use of the word secrets (no whole-context access, no inherit)');
  const pins = ciUses().filter((u) => /^actions\/(checkout|setup-node)@/.test(u));
  assert.equal(pins.length, 2, 'ci.yml pins checkout and setup-node');
  const uses = [...text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)\s*#\s*(v\d+\.\d+\.\d+)\s*$/gm)].map((m) => `${m[1]} # ${m[2]}`);
  assert.equal(uses.length, (text.match(/^\s*(?:-\s+)?uses:/gm) ?? []).length, 'every uses line has a version comment');
  assert.ok(uses.length >= 2 && uses.every((u) => pins.includes(u)), `every uses is a ci.yml pin of checkout or setup-node, got ${uses}`);
  assert.ok(!/gh\s+workflow|\/dispatches|repository_dispatch|\.github\/workflows\/|\.ya?ml@/.test(text), 'the workflow starts no other workflow');
  assert.equal(wf.jobs.sync['runs-on'], 'ubuntu-24.04');
  assert.equal(wf.jobs.sync.if, "github.ref == 'refs/heads/main'");
  assert.deepEqual(wf.concurrency, { group: 'sync-proofline', 'cancel-in-progress': false });
  assert.equal((text.match(/inputs\.commit/g) ?? []).length, 1, 'inputs.commit appears once');
  const prepareStep = wf.jobs.sync.steps.find((s) => s.name === 'prepare');
  assert.match(prepareStep.env.COMMIT, /inputs\.commit/, 'inputs.commit is in the env of prepare');
  assert.ok(prepareStep.run.includes('"$COMMIT"'), 'the commit reaches the script as a quoted argument');
  for (const step of wf.jobs.sync.steps) assert.ok(!String(step.run ?? '').includes('${{'), `step ${step.name}: no expression inside run text`);
});

it('the workflow check passes on the real workflows directory and ci.yml runs on every pull request', () => {
  const r = spawnSync(process.execPath, ['scripts/check-workflows.mjs'], { cwd: repo, encoding: 'utf8', timeout: 25000 });
  assert.equal(r.status, 0, `check:workflows exits 0: ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /ok \.github\/workflows\/sync\.yml/, 'the check looked at sync.yml');
  assert.match(r.stdout, /, 0 failing/);
  const ci = YAML.parse(read('.github/workflows/ci.yml'));
  assert.ok('pull_request' in ci.on, 'ci.yml runs on pull_request');
  const filter = ci.on.pull_request ?? {};
  assert.ok(!('branches' in filter) && !('branches-ignore' in filter), 'pull_request has no branch filter');
});

it('the build runs between prepare and publish without the token', () => {
  const steps = syncDoc().jobs.sync.steps;
  const at = (id) => steps.findIndex((s) => s.id === id);
  assert.ok(at('prepare') >= 0 && at('prepare') < at('build') && at('build') < at('publish'), 'order: prepare, build, publish');
  const [prepareStep, build, publishStep] = ['prepare', 'build', 'publish'].map((id) => steps[at(id)]);
  assert.match(build.run, /npm ci/);
  assert.match(build.run, /npm run build/);
  assert.ok(!JSON.stringify(build).includes('GITHUB_TOKEN') && !JSON.stringify(build).includes('secrets'), 'the build step has no token');
  assert.equal(build.if, "steps.prepare.outputs.due == 'true'");
  assert.equal(publishStep.if, "steps.prepare.outputs.due == 'true'");
  assert.match(build.run, /sync-build\.log/, 'the build log is kept for publish');
  assert.match(build.run, /status=\$\{PIPESTATUS\[0\]\}"? >> "\$GITHUB_OUTPUT"/, 'the build exit status is a step output');
  assert.equal(publishStep.env.BUILD_STATUS, '${{ steps.build.outputs.status }}', 'publish receives the status');
  assert.match(publishStep.run, /pr-publish "\$BUILD_STATUS" "\$RUNNER_TEMP\/sync-build\.log"/);
  assert.equal(prepareStep.env.GITHUB_TOKEN, '${{ secrets.GITHUB_TOKEN }}');
  assert.equal(publishStep.env.GITHUB_TOKEN, '${{ secrets.GITHUB_TOKEN }}');
  for (const step of steps) if (!['prepare', 'publish'].includes(step.id)) assert.ok(!JSON.stringify(step).includes('GITHUB_TOKEN'), `step ${step.name} has no token`);
  const checkout = steps.find((s) => /^actions\/checkout@/.test(s.uses ?? ''));
  assert.equal(checkout.with['persist-credentials'], false, 'checkout keeps no credential on disk');
});

// ---------- pure functions ----------

it('the lock diff lists added, removed and changed documents', () => {
  const old = fixture('lock-old.json');
  const next = fixture('lock-new.json');
  const diff = diffLocks(old, next);
  assert.deepEqual(diff.added, ['docs/guides/gamma.md', 'skills/two/SKILL.md']);
  assert.deepEqual(diff.removed, ['docs/guides/beta.md']);
  assert.deepEqual(diff.changed, ['docs/proof.md']);
  assert.deepEqual(diff.inputs, ['README.md'], 'a changed README.md is listed apart from the documents');
  const none = diffLocks(old, old);
  assert.deepEqual([none.added, none.removed, none.changed, none.inputs], [[], [], [], []], 'equal locks have no difference');
});

it('tags are read from pages, ordered by version and matched to commits', () => {
  const tags = tagsFrom([fixture('tags.json')]);
  assert.deepEqual(tags.map((t) => t.name), ['v0.0.174', 'v0.0.173', 'v0.0.171'], 'only vX.Y.Z names, highest first');
  assert.equal(tagForCommit(tags, C174), 'v0.0.174');
  assert.equal(tagForCommit(tags, NOTAG), null);
  const numeric = tagsFrom([[{ name: 'v0.0.9', commit: { sha: C171 } }, { name: 'v0.0.100', commit: { sha: C174 } }, { name: 'v0.0.10', commit: { sha: MAIN } }]]);
  assert.deepEqual(numeric.map((t) => t.name), ['v0.0.100', 'v0.0.10', 'v0.0.9'], 'numeric version order');
  assert.ok(compareVersions('v0.0.100', 'v0.0.9') > 0 && compareVersions('v1.0.0', 'v0.9.9') > 0 && compareVersions('v0.1.0', 'v0.1.0') === 0);
  assert.throws(() => tagsFrom([[{ name: 'v0.0.5', commit: { sha: 'nothex' } }]]), /commit/);
  assert.throws(() => tagsFrom({ not: 'an array' }));
});

it('the tag walk takes the first ahead tag, skips diverged, stops at identical or behind and refuses an unknown status', async () => {
  const tags = tagsFrom([fixture('tags.json')]);
  const answers = (map) => async (base, head) => { assert.equal(base, MAIN); return map[head]; };
  assert.deepEqual(await chooseTagTarget(tags, MAIN, answers({ [C174]: 'ahead' })), { commit: C174, tag: 'v0.0.174' });
  assert.deepEqual(await chooseTagTarget(tags, MAIN, answers({ [C174]: 'diverged', [MAIN]: 'ahead' })), { commit: MAIN, tag: 'v0.0.173' }, 'diverged is skipped');
  assert.equal(await chooseTagTarget(tags, MAIN, answers({ [C174]: 'identical' })), null, 'identical stops the walk');
  assert.equal(await chooseTagTarget(tags, MAIN, answers({ [C174]: 'diverged', [MAIN]: 'behind' })), null, 'behind stops the walk');
  assert.equal(await chooseTagTarget(tags, MAIN, answers({ [C174]: 'diverged', [MAIN]: 'diverged', [C171]: 'diverged' })), null, 'every tag diverged');
  await assert.rejects(() => chooseTagTarget(tags, MAIN, answers({ [C174]: 'weird' })), /weird/);
});

it('texts cannot be broken out of: fences, code spans, log limits and the body size', () => {
  assert.equal(fence('a ``` b\n````\nc'), '`````\na ``` b\n````\nc\n`````');
  assert.equal(fence('plain'), '```\nplain\n```');
  assert.equal(codeSpan('docs/a.md'), '`docs/a.md`');
  assert.equal(codeSpan('a`b'), '``a`b``');
  const log = Array.from({ length: 120 }, (_, i) => `\u001b[31mline ${i + 1}\u001b[0m ${'x'.repeat(i === 119 ? 900 : 0)}`).join('\n');
  const lines = logTail(log).split('\n');
  assert.equal(lines.length, 50, 'the last 50 lines');
  assert.ok(lines[0].startsWith('line 71') && !logTail(log).includes('\u001b'), 'ANSI removed, starts at line 71');
  assert.ok(lines.every((l) => l.length <= 500), 'lines cut at 500 characters');
  assert.equal(logTail(''), '', 'an empty log is an empty tail');
  const oldPin = { commit: MAIN, tag: 'v0.0.173' };
  const newPin = { commit: C174, tag: 'v0.0.174' };
  const many = Array.from({ length: 3000 }, (_, i) => `docs/guides/page-${String(i).padStart(5, '0')}.md`);
  const body = prBody({ oldPin, newPin, diff: { added: many, removed: [], changed: [], inputs: [] }, build: { status: 1, log: `${'y'.repeat(400)}\n`.repeat(200) } });
  assert.ok(body.length <= 65536, `the body is at most 65,536 characters, got ${body.length}`);
  assert.equal(prTitle(newPin), 'Sync proofline to v0.0.174 (d174d17)');
  assert.equal(prTitle({ commit: NOTAG, tag: null }), 'Sync proofline to eeeeeee');
});

// ---------- scenarios: manual start (AC-2) ----------

it('a manual start pins the commit and the pull request changes only pin and lock', async () => {
  await scenario(async (world, api, archive) => {
    const before = snapshot(world);
    const p = await prepare(world, api, archive, C174);
    assert.equal(p.status, 0, `pr-prepare exits 0: ${p.stderr}`);
    assert.equal(p.due, 'due=true');
    assert.deepEqual(JSON.parse(readFileSync(join(world.clone, 'sync', 'pin.json'), 'utf8')), { commit: C174, tag: 'v0.0.174' }, 'the tag comes from the tag list');
    const q = await publish(world, api, archive, 0);
    assert.equal(q.status, 0, `pr-publish exits 0: ${q.stderr}`);
    assert.match(q.stdout, /sync pr-publish: #1 created for v0\.0\.174, build passed/);
    assert.equal(git(world.origin, 'diff', '--name-only', 'main', BRANCH), 'sync/lock.json\nsync/pin.json', 'the branch differs from main in exactly the pin and the lock');
    const tree = git(world.origin, 'ls-tree', '-r', '--name-only', BRANCH).split('\n');
    assert.deepEqual(tree.filter((p2) => /^(docs|skills)\//.test(p2)), [], 'no document is in the branch');
    assert.deepEqual(pinOnBranch(world), { commit: C174, tag: 'v0.0.174' });
    assert.equal(git(world.origin, 'show', `${BRANCH}:sync/lock.json`) + '\n', lockTextOf(NEW_FILES, C174), 'the lock is the one the lock command writes');
    assert.deepEqual(validateLock(JSON.parse(git(world.origin, 'show', `${BRANCH}:sync/lock.json`))), []);
    assert.equal(git(world.origin, 'rev-parse', `${BRANCH}^`), git(world.origin, 'rev-parse', 'main'), 'one commit on top of main');
    assert.equal(git(world.origin, 'log', '-1', '--format=%an', BRANCH), 'github-actions[bot]');
    const [create] = pullCreates(api);
    assert.equal(pullCreates(api).length, 1);
    assert.deepEqual([create.body.head, create.body.base, create.body.draft], [BRANCH, 'main', false]);
    assert.equal(create.body.title, 'Sync proofline to v0.0.174 (d174d17)');
    assert.deepEqual(sectionOf(create.body.body, 'Added documents').trim().split('\n'), ['- `docs/guides/gamma.md`', '- `skills/two/SKILL.md`']);
    assert.deepEqual(sectionOf(create.body.body, 'Removed documents').trim().split('\n'), ['- `docs/guides/beta.md`']);
    assert.deepEqual(sectionOf(create.body.body, 'Changed documents').trim().split('\n'), ['- `docs/proof.md`']);
    assert.ok(sectionOf(create.body.body, 'Other locked files').includes('`README.md`'), 'README.md is listed apart');
    for (const heading of ['Added documents', 'Removed documents', 'Changed documents']) assert.ok(!sectionOf(create.body.body, heading).includes('README.md'), `README.md is not under ${heading}`);
    assert.ok(create.body.body.includes(MAIN) && create.body.body.includes(C174), 'the body names the old and the new commit');
    assertOnlySyncBranch(world, api, before);
  });
  await scenario(async (world, api, archive) => {
    world.archives.set(NOTAG, archiveOf(NEWER_FILES, NOTAG));
    const before = snapshot(world);
    const p = await prepare(world, api, archive, NOTAG);
    assert.equal(p.status, 0, `pr-prepare exits 0: ${p.stderr}`);
    assert.equal(p.due, 'due=true');
    const q = await publish(world, api, archive, 0);
    assert.equal(q.status, 0, `pr-publish exits 0: ${q.stderr}`);
    assert.deepEqual(pinOnBranch(world), { commit: NOTAG, tag: null }, 'no tag points at the commit: tag is null');
    assert.equal(git(world.origin, 'diff', '--name-only', 'main', BRANCH), 'sync/lock.json\nsync/pin.json');
    assert.equal(pullCreates(api)[0].body.title, 'Sync proofline to eeeeeee');
    assert.ok(sectionOf(pullCreates(api)[0].body.body, 'Added documents').includes('`docs/concepts/delta.md`'));
    assertOnlySyncBranch(world, api, before);
  });
});

it('two equal locks report nothing to sync and open no pull request', async () => {
  await scenario(async (world, api, archive) => {
    const before = snapshot(world);
    const p = await prepare(world, api, archive, MAIN);
    assert.equal(p.status, 0, `pr-prepare exits 0: ${p.stderr}`);
    assert.match(p.stdout, /sync pr-prepare: nothing to sync/);
    assert.equal(p.due, 'due=false');
    assert.deepEqual(writesOf(api), [], 'no POST, PATCH or other write request');
    assert.equal(git(world.clone, 'status', '--porcelain'), '', 'pin and lock are back to the committed bytes');
    assert.ok(!refsOf(world.origin).includes(BRANCH), 'no sync branch');
    assertOnlySyncBranch(world, api, before);
  });
});

it('a bad commit input or address exits 2 before any request', async () => {
  await scenario(async (world, api, archive) => {
    const before = snapshot(world);
    const commits = ['abc123', '0'.repeat(39), '0'.repeat(41), 'A'.repeat(40), `${'0'.repeat(39)}g`, '--help', '`touch pwned`;touch pwned'.padEnd(40, 'a'), '$(touch pwned)'];
    for (const commit of commits) {
      const r = await prepare(world, api, archive, commit);
      assert.equal(r.status, 2, `commit ${JSON.stringify(commit)} exits 2: ${r.stderr}`);
      assert.match(r.stderr, /commit/, 'the message names the commit input');
      assert.equal(r.due, null, 'no due output');
    }
    const envs = [
      { GITHUB_TOKEN: undefined }, { GITHUB_TOKEN: '' }, { GITHUB_TOKEN: 'two words' },
      { GITHUB_REPOSITORY: 'a b' }, { GITHUB_REPOSITORY: 'owner' }, { GITHUB_REPOSITORY: 'owner/repo/x' },
      { PROOFLINE_SYNC_API_URL: 'http://example.com' }, { PROOFLINE_SYNC_API_URL: 'http://127.0.0.1.evil.com' },
      { PROOFLINE_SYNC_API_URL: 'https://evil.example' }, { PROOFLINE_SYNC_API_URL: 'ftp://127.0.0.1' },
      { PROOFLINE_SYNC_API_URL: 'http://user:pw@127.0.0.1:9' },
    ];
    for (const extra of envs) {
      const r = await prepare(world, api, archive, undefined, extra);
      assert.equal(r.status, 2, `${JSON.stringify(extra)} exits 2: ${r.stderr}`);
      assert.match(r.stderr, new RegExp(Object.keys(extra)[0]), 'the message names the variable');
      assert.ok(!r.stderr.includes(TOKEN) && !r.stdout.includes(TOKEN), 'the token is never printed');
    }
    const badArgs = [[], ['x'], ['-1', world.logFile], ['256', world.logFile], ['abc', world.logFile], ['1.5', world.logFile], ['', world.logFile], ['0'], ['0', join(world.root, 'missing.log')], ['0', world.root], ['0', world.logFile, 'extra']];
    writeFileSync(world.logFile, 'log\n');
    for (const args of badArgs) {
      const r = await runCli(world, api, archive, ['pr-publish', ...args]);
      assert.equal(r.status, 2, `pr-publish ${JSON.stringify(args)} exits 2: ${r.stderr}`);
      assert.match(r.stderr, /pr-publish/, 'the message names the command');
    }
    assert.equal(api.requests.length, 0, 'zero API requests');
    assert.equal(archive.requests.length, 0, 'zero archive requests');
    assert.ok(!existsSync(join(world.clone, 'pwned')) && git(world.clone, 'status', '--porcelain') === '', 'nothing was written');
    assertOnlySyncBranch(world, api, before);
    // Control: the same command with a good commit runs (it finds nothing to sync), so the exits above are about the input.
    const ok = await prepare(world, api, archive, MAIN);
    assert.equal(ok.status, 0, `a good commit exits 0: ${ok.stderr}`);
  });
});

// ---------- scenarios: tag-follow (AC-3) and updates (AC-4) ----------

it('tag-follow targets the newest tag that is ahead', async () => {
  await scenario(async (world, api, archive) => {
    const before = snapshot(world);
    const p = await prepare(world, api, archive);
    assert.equal(p.status, 0, `pr-prepare exits 0: ${p.stderr}`);
    assert.equal(p.due, 'due=true');
    assert.match(p.stdout, /v0\.0\.174 d174d174/);
    assert.equal(api.requests.filter((r) => r.path.includes('/compare/')).length, 1, 'the walk stops at the first ahead tag');
    assert.ok(api.requests.some((r) => r.path === `${UPSTREAM}/compare/${MAIN}...${C174}`), 'compared by commit sha');
    const q = await publish(world, api, archive, 0);
    assert.equal(q.status, 0, `pr-publish exits 0: ${q.stderr}`);
    assert.deepEqual(pinOnBranch(world), { commit: C174, tag: 'v0.0.174' });
    assert.equal(pullCreates(api).length, 1);
    assertOnlySyncBranch(world, api, before);
  });
});

it('tag-follow opens nothing when no tag is ahead or the same target is already open', async () => {
  await scenario(async (world, api, archive) => {
    const before = snapshot(world);
    api.state.compare[`${MAIN}...${C174}`] = { status: 'diverged' };
    const none = await prepare(world, api, archive);
    assert.equal(none.status, 0, `pr-prepare exits 0: ${none.stderr}`);
    assert.match(none.stdout, /no tag is ahead/);
    assert.equal(none.due, 'due=false');
    assert.deepEqual(writesOf(api), []);
    assert.equal(api.requests.filter((r) => r.path.includes('/compare/')).length, 2, 'diverged is skipped, identical stops the walk');
    assertOnlySyncBranch(world, api, before);
  });
  await scenario(async (world, api, archive) => {
    assert.equal((await prepare(world, api, archive)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    const before = snapshot(world);
    const writes = writesOf(api).length;
    api.state.compare[`${C174}...${C174}`] = { status: 'identical' };
    const again = await prepare(world, api, archive);
    assert.equal(again.status, 0, `pr-prepare exits 0: ${again.stderr}`);
    assert.match(again.stdout, /a pull request for v0\.0\.174 is already open \(#1\)/);
    assert.equal(again.due, 'due=false');
    assert.equal(writesOf(api).length, writes, 'no new POST or PATCH');
    assertOnlySyncBranch(world, api, before);
  });
});

it('a newer target force-pushes the same branch and edits the same pull request', async () => {
  await scenario(async (world, api, archive) => {
    world.archives.set(BEE, archiveOf(NEW_FILES, BEE));
    world.archives.set(CEE, archiveOf(NEWER_FILES, CEE));
    const before = snapshot(world);
    assert.equal((await prepare(world, api, archive, BEE)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    const first = git(world.origin, 'rev-parse', BRANCH);
    assert.equal(pullCreates(api).length, 1);

    const second = await prepare(world, api, archive, CEE);
    assert.equal(second.status, 0, `pr-prepare exits 0: ${second.stderr}`);
    assert.equal(second.due, 'due=true', 'another commit while a pull request is open');
    const q = await publish(world, api, archive, 0);
    assert.equal(q.status, 0, `pr-publish exits 0: ${q.stderr}`);
    assert.match(q.stdout, /#1 updated/);
    const moved = git(world.origin, 'rev-parse', BRANCH);
    assert.notEqual(moved, first, 'the branch moved');
    assert.equal(gitStatus(world.origin, 'merge-base', '--is-ancestor', first, moved), 1, 'a force-push: the old tip is not an ancestor of the new one');
    assert.deepEqual(pinOnBranch(world), { commit: CEE, tag: null });
    assert.equal(pullCreates(api).length, 1, 'no second pull request');
    assert.equal(pullPatches(api).length, 1);
    assert.equal(pullPatches(api)[0].path, `/repos/${REPO}/pulls/1`);
    assert.deepEqual(Object.keys(pullPatches(api)[0].body).sort(), ['body', 'title']);
    assert.equal(pullPatches(api)[0].body.title, 'Sync proofline to ccccccc');
    assert.equal(api.state.pulls.filter((p) => p.state === 'open').length, 1);

    // The weekly tag-follow compares against the open pull request's pin: a tag that is not ahead of it changes nothing.
    api.state.compare[`${CEE}...${C174}`] = { status: 'behind' };
    const writes = writesOf(api).length;
    const quiet = await prepare(world, api, archive);
    assert.equal(quiet.status, 0, `pr-prepare exits 0: ${quiet.stderr}`);
    assert.match(quiet.stdout, new RegExp(`no tag is ahead of ${CEE}`));
    assert.equal(quiet.due, 'due=false');
    assert.equal(writesOf(api).length, writes);
    assert.deepEqual(pinOnBranch(world), { commit: CEE, tag: null }, 'a manual target is not replaced by an older tag');

    // A newer tag replaces it, on the same branch and the same pull request.
    api.state.compare[`${CEE}...${C174}`] = { status: 'ahead' };
    const tagged = await prepare(world, api, archive);
    assert.equal(tagged.due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    assert.deepEqual(pinOnBranch(world), { commit: C174, tag: 'v0.0.174' });
    assert.equal(pullCreates(api).length, 1);
    assert.equal(pullPatches(api).length, 2);
    assert.ok(pullPatches(api).every((r) => r.path === `/repos/${REPO}/pulls/1`));
    assertOnlySyncBranch(world, api, before);
  });
});

it('only the sync branch is ever written', async () => {
  await scenario(async (world, api, archive) => {
    world.archives.set(BEE, archiveOf(NEWER_FILES, BEE));
    const before = snapshot(world);
    assert.equal((await prepare(world, api, archive, C174)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 1, 'guard failed\n')).status, 0);
    assert.equal((await prepare(world, api, archive, BEE)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    assert.equal((await prepare(world, api, archive, MAIN)).due, 'due=false');
    const after = snapshot(world);
    assert.equal(withoutSyncBranch(after.origin), withoutSyncBranch(before.origin), 'origin differs at most in the sync branch');
    assert.equal(after.origin.split('\n').filter((l) => l.startsWith(`refs/heads/${BRANCH} `)).length, 1, 'the sync branch exists once');
    assert.equal(after.clone, before.clone, 'the clone keeps every ref');
    assert.equal(git(world.origin, 'rev-parse', 'main'), git(world.clone, 'rev-parse', 'main'), 'main is untouched');
    const paths = api.requests.map((r) => `${r.method} ${r.path}`);
    assert.ok(paths.length > 0 && paths.every((p) => !/\/git\/|\/actions\/|\/merge|\/dispatches/.test(p) && !p.startsWith('DELETE')), `no forbidden request in ${paths}`);
    assertOnlySyncBranch(world, api, before);
  });
});

// ---------- scenarios: red build (AC-5) ----------

const FAILING = 'guard failed: docs/guides/gamma.md: banned sentence "run it @octocat twice"';
const redLog = () => [
  ...Array.from({ length: 100 }, (_, i) => `\u001b[32mbuild step ${i + 1}\u001b[0m`),
  `\u001b[31m${FAILING}\u001b[0m`,
  '```',
  ...Array.from({ length: 18 }, (_, i) => `npm error line ${i + 1}`),
].join('\n');

it('a red build keeps the pull request a draft with the sync-red label, the log tail and the issue text', async () => {
  await scenario(async (world, api, archive) => {
    const before = snapshot(world);
    assert.equal((await prepare(world, api, archive, C174)).due, 'due=true');
    const red = await publish(world, api, archive, 1, redLog());
    assert.equal(red.status, 0, `pr-publish exits 0 on a red build: ${red.stderr}`);
    assert.match(red.stdout, /#1 created for v0\.0\.174, build failed \(exit 1\)/);
    const [create] = pullCreates(api);
    assert.equal(create.body.draft, true, 'created as a draft');
    const labelCreates = api.requests.filter((r) => r.method === 'POST' && r.path === `/repos/${REPO}/labels`);
    assert.equal(labelCreates.length, 1, 'the label is created once, it was missing');
    assert.equal(labelCreates[0].body.name, 'sync-red');
    const added = api.requests.filter((r) => r.path === `/repos/${REPO}/issues/1/labels`);
    assert.deepEqual(added.map((r) => r.body), [{ labels: ['sync-red'] }]);
    const body = create.body.body;
    assert.match(body, /failed with exit status 1/);
    const tail = sectionOf(body, 'Build log (last 50 lines)');
    assert.ok(tail.includes('build step 100') && tail.includes('npm error line 18'), 'the end of the log is there');
    assert.ok(!tail.includes('build step 70') && tail.includes('build step 71'), 'exactly the last 50 lines');
    assert.ok(!body.includes('\u001b'), 'no ANSI escape');
    assert.ok(tail.includes('````'), 'the fence is longer than the backtick line of the log');
    const issue = sectionOf(body, 'Issue text for furkansarikaya/proofline');
    assert.ok(issue.includes(FAILING), 'the failing sentence');
    assert.ok(issue.includes(MAIN) && issue.includes(C174) && issue.includes('v0.0.174'), 'pinned commit, target commit and tag');
    assert.ok(issue.includes('https://github.com/furkansarikaya/proofline/issues?q='), 'a search link for an issue already filed');
    assert.ok(body.length <= 65536);
    assert.ok(api.requests.every((r) => !r.path.includes('/merge')), 'no merge request');

    // A green update of the same pull request does not change its draft state or labels (it stays draft, promotion is manual).
    const requests = api.requests.length;
    assert.equal((await prepare(world, api, archive, MAIN)).due, 'due=false');
    world.archives.set(BEE, archiveOf(NEWER_FILES, BEE));
    assert.equal((await prepare(world, api, archive, BEE)).due, 'due=true');
    const green = await publish(world, api, archive, 0);
    assert.equal(green.status, 0, `pr-publish exits 0: ${green.stderr}`);
    const later = api.requests.slice(requests).filter((r) => r.method !== 'GET' || r.path.includes('/labels'));
    assert.deepEqual(later.map((r) => `${r.method} ${r.path}`), [`PATCH /repos/${REPO}/pulls/1`], 'a green update only edits the pull request');
    assertOnlySyncBranch(world, api, before);
  });
  await scenario(async (world, api, archive) => {
    const before = snapshot(world);
    assert.equal((await prepare(world, api, archive, C174)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    assert.equal(api.state.pulls[0].draft, false, 'a green run opens a ready pull request');
    world.archives.set(BEE, archiveOf(NEWER_FILES, BEE));
    assert.equal((await prepare(world, api, archive, BEE)).due, 'due=true');
    const red = await publish(world, api, archive, 2, redLog());
    assert.equal(red.status, 0, `pr-publish exits 0: ${red.stderr}`);
    const graphql = api.requests.filter((r) => r.path === '/graphql');
    assert.equal(graphql.length, 1, 'the ready pull request is converted to draft once');
    assert.match(graphql[0].body.query, /convertPullRequestToDraft/);
    assert.deepEqual(graphql[0].body.variables, { id: 'PR_node_1' });
    assert.equal(api.state.pulls[0].draft, true);
    assert.equal(pullCreates(api).length, 1);
    assert.equal(pullPatches(api).length, 1);
    // A second red run finds the pull request draft and the label present: no conversion, no label create.
    assert.equal((await publish(world, api, archive, 2, redLog())).status, 0);
    assert.equal(api.requests.filter((r) => r.path === '/graphql').length, 1);
    assert.equal(api.requests.filter((r) => r.method === 'POST' && r.path === `/repos/${REPO}/labels`).length, 1);
    assert.ok(api.requests.every((r) => !r.path.includes('/merge')));
    assertOnlySyncBranch(world, api, before);
  });
});

it('the issue text keeps the failing sentence when the log ends in more than 20 npm lines', async () => {
  await scenario(async (world, api, archive) => {
    assert.equal((await prepare(world, api, archive, C174)).due, 'due=true');
    const log = [FAILING, ...Array.from({ length: 21 }, (_, i) => `npm error line ${i + 1}`)].join('\n');
    const red = await publish(world, api, archive, 1, log);
    assert.equal(red.status, 0, `pr-publish exits 0 on a red build: ${red.stderr}`);
    const body = pullCreates(api)[0].body.body;
    const issue = sectionOf(body, 'Issue text for furkansarikaya/proofline');
    assert.ok(issue.includes(`Title: Site sync fails at v0.0.174 (d174d17): ${FAILING.slice(0, 40)}`), 'the title names the failure');
    assert.ok(issue.includes(FAILING), 'the failing sentence is in the failing lines');
    assert.ok(!issue.includes('npm error'), 'the npm lines are not failing lines');
    assert.ok(!issue.includes('the build exited with a non-zero status'), 'no fallback sentence');
  });
});

const markerOf = (commit, tag, build) => `<!-- proofline-sync commit=${commit} tag=${tag} build=${build} -->`;
const writeLines = (api, from) => api.requests.slice(from).filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`);

it('a pull request that needs no new build is repaired in place and no ref is written', async () => {
  // Tag-follow, a stale title, a body that already names the target and its build: only the title is patched and the ready state stays.
  await scenario(async (world, api, archive) => {
    assert.equal((await prepare(world, api, archive)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    const body = api.state.pulls[0].body;
    api.state.pulls[0].title = 'stale title';
    api.state.compare[`${C174}...${C174}`] = { status: 'identical' };
    const tip = git(world.origin, 'rev-parse', BRANCH);
    const before = snapshot(world);
    const from = api.requests.length;
    const again = await prepare(world, api, archive);
    assert.equal(again.status, 0, `pr-prepare exits 0: ${again.stderr}`);
    assert.equal(again.due, 'due=false');
    assert.match(again.stdout, /repaired/);
    assert.equal(git(world.origin, 'rev-parse', BRANCH), tip, 'the branch did not move');
    assert.deepEqual(writeLines(api, from), [`PATCH /repos/${REPO}/pulls/1`]);
    assert.deepEqual(Object.keys(api.requests.filter((r) => r.method === 'PATCH').at(-1).body), ['title']);
    assert.equal(api.state.pulls[0].title, 'Sync proofline to v0.0.174 (d174d17)');
    assert.equal(api.state.pulls[0].body, body, 'the body is kept');
    assert.equal(api.state.pulls[0].draft, false, 'a passed build stays ready');
    assertOnlySyncBranch(world, api, before);
  });
});

// A pull request whose build result is unknown builds again and publish only edits it when the branch already holds the target (one test per scenario).
it('a green PATCH that failed after the force-push: the next run builds again and publish only edits the pull request', async () => {
  // Title and body describe the old target; the build result of the new one is lost.
  await scenario(async (world, api, archive) => {
    world.archives.set(BEE, archiveOf(NEW_FILES, BEE));
    assert.equal((await prepare(world, api, archive, C174)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    assert.ok(pullCreates(api)[0].body.body.startsWith(`${markerOf(C174, 'v0.0.174', 'passed')}\n`), 'the body starts with the marker of its target');
    assert.equal((await prepare(world, api, archive, BEE)).due, 'due=true');
    api.state.override = (record, res, send) => { if (record.method === 'PATCH') { send(res, 500, { message: 'boom' }); return true; } return false; };
    const failed = await publish(world, api, archive, 0);
    assert.equal(failed.status, 1, `the PATCH failed: ${failed.stderr}`);
    api.state.override = null;
    assert.equal(pinOnBranch(world).commit, BEE, 'the branch was force-pushed before the PATCH');
    assert.equal(api.state.pulls[0].title, 'Sync proofline to v0.0.174 (d174d17)', 'the pull request is stale');
    const tip = git(world.origin, 'rev-parse', BRANCH);
    const before = snapshot(world);
    let from = api.requests.length;
    const again = await prepare(world, api, archive, BEE);
    assert.equal(again.status, 0, `pr-prepare exits 0: ${again.stderr}`);
    assert.equal(again.due, 'due=true', 'the build result is unknown, so the workflow builds again');
    assert.deepEqual(writeLines(api, from), [], 'pr-prepare repairs nothing and writes no unknown build result');
    assert.equal(git(world.origin, 'rev-parse', BRANCH), tip, 'the branch did not move');
    from = api.requests.length;
    const done = await publish(world, api, archive, 0);
    assert.equal(done.status, 0, `pr-publish exits 0: ${done.stderr}`);
    assert.equal(git(world.origin, 'rev-parse', BRANCH), tip, 'no commit and no push: the branch already holds the target');
    assert.deepEqual(writeLines(api, from), [`PATCH /repos/${REPO}/pulls/1`], 'only the pull request is edited');
    const [pull] = api.state.pulls;
    assert.equal(pull.title, 'Sync proofline to bbbbbbb');
    assert.ok(pull.body.startsWith(`${markerOf(BEE, 'null', 'passed')}\n`), 'the marker names the target and the real build result');
    assert.ok(sectionOf(pull.body, 'Added documents').includes('`docs/guides/gamma.md`'), 'the body is built from the main lock and the branch lock');
    assert.equal(pull.draft, false, 'a green build leaves the pull request as it is');
    const third = await prepare(world, api, archive, BEE);
    assert.match(third.stdout, /already open \(#1\)/);
    assert.equal(third.due, 'due=false');
    assertOnlySyncBranch(world, api, before);
  });
});

it('a red PATCH that failed after the force-push: the next run builds again and repairs the draft state and the label with the real log', async () => {
  await scenario(async (world, api, archive) => {
    world.archives.set(BEE, archiveOf(NEW_FILES, BEE));
    assert.equal((await prepare(world, api, archive, C174)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    assert.equal((await prepare(world, api, archive, BEE)).due, 'due=true');
    api.state.override = (record, res, send) => { if (record.method === 'PATCH') { send(res, 500, { message: 'boom' }); return true; } return false; };
    assert.equal((await publish(world, api, archive, 1, redLog())).status, 1, 'the PATCH failed');
    api.state.override = null;
    assert.equal(api.state.pulls[0].draft, false, 'the pull request is still ready');
    const tip = git(world.origin, 'rev-parse', BRANCH);
    const before = snapshot(world);
    const again = await prepare(world, api, archive, BEE);
    assert.equal(again.due, 'due=true');
    const from = api.requests.length;
    const red = await publish(world, api, archive, 1, redLog());
    assert.equal(red.status, 0, `pr-publish exits 0 on a red build: ${red.stderr}`);
    assert.equal(git(world.origin, 'rev-parse', BRANCH), tip, 'no commit and no push');
    assert.deepEqual(writeLines(api, from).filter((l) => !l.includes('/labels')), [`PATCH /repos/${REPO}/pulls/1`, 'POST /graphql']);
    const [pull] = api.state.pulls;
    assert.equal(pull.draft, true, 'the red pull request is a draft');
    assert.deepEqual(pull.labels, [{ name: 'sync-red' }], 'the red pull request carries sync-red');
    assert.ok(pull.body.startsWith(`${markerOf(BEE, 'null', 'failed')}\n`));
    assert.ok(sectionOf(pull.body, 'Issue text for furkansarikaya/proofline').includes(FAILING), 'the failing build details are there');
    assertOnlySyncBranch(world, api, before);
  });
});

// A body without a marker, a body that records an unknown build and a body of another target all ask for a new build of the same target.
const UNMARKED_BODIES = [
  ['without a marker', 'edited by hand, no marker'],
  ['with an unknown build', `${markerOf(C174, 'v0.0.174', 'unknown')}\nold`],
  ['with the marker of another target', `${markerOf(CEE, 'null', 'passed')}\nother target`],
];
for (const [label, body] of UNMARKED_BODIES) {
  it(`a pull request body ${label} asks for a new build of the same target`, async () => {
    await scenario(async (world, api, archive) => {
      assert.equal((await prepare(world, api, archive)).due, 'due=true');
      assert.equal((await publish(world, api, archive, 0)).status, 0);
      api.state.pulls[0].body = body;
      api.state.compare[`${C174}...${C174}`] = { status: 'identical' };
      const tip = git(world.origin, 'rev-parse', BRANCH);
      const from = api.requests.length;
      const again = await prepare(world, api, archive);
      assert.equal(again.due, 'due=true', `a body "${body.slice(0, 30)}" asks for a build`);
      assert.deepEqual(writeLines(api, from), []);
      assert.equal((await publish(world, api, archive, 0)).status, 0);
      assert.equal(git(world.origin, 'rev-parse', BRANCH), tip, 'the branch did not move');
      assert.ok(api.state.pulls[0].body.startsWith(`${markerOf(C174, 'v0.0.174', 'passed')}\n`));
    });
  });
}

it('two manual targets with the same seven-character title prefix are told apart by the full commit', async () => {
  await scenario(async (world, api, archive) => {
    const one = `abcdef0${'1'.repeat(33)}`;
    const two = `abcdef0${'2'.repeat(33)}`;
    world.archives.set(one, archiveOf(NEW_FILES, one));
    world.archives.set(two, archiveOf(NEWER_FILES, two));
    assert.equal((await prepare(world, api, archive, one)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    assert.equal((await prepare(world, api, archive, two)).due, 'due=true');
    api.state.override = (record, res, send) => { if (record.method === 'PATCH') { send(res, 500, { message: 'boom' }); return true; } return false; };
    assert.equal((await publish(world, api, archive, 0)).status, 1, 'the PATCH failed');
    api.state.override = null;
    assert.equal(api.state.pulls[0].title, prTitle({ commit: two, tag: null }), 'the stale title equals the target title');
    assert.ok(api.state.pulls[0].body.includes(markerOf(one, 'null', 'passed')), 'the body still names the first commit');
    const tip = git(world.origin, 'rev-parse', BRANCH);
    const again = await prepare(world, api, archive, two);
    assert.equal(again.status, 0, `pr-prepare exits 0: ${again.stderr}`);
    assert.equal(again.due, 'due=true', 'the body names another commit, so the build result is unknown');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    assert.equal(git(world.origin, 'rev-parse', BRANCH), tip, 'the branch did not move');
    assert.ok(api.state.pulls[0].body.startsWith(`${markerOf(two, 'null', 'passed')}\n`), 'the body names the second commit');
    assert.ok(sectionOf(api.state.pulls[0].body, 'Added documents').includes('`docs/concepts/delta.md`'));
  });
});

it('a red pull request that lost its label or its draft state is repaired by the next run', async () => {
  await scenario(async (world, api, archive) => {
    assert.equal((await prepare(world, api, archive, C174)).due, 'due=true');
    api.state.override = (record, res, send) => { if (record.method === 'POST' && /\/issues\/\d+\/labels$/.test(record.path)) { send(res, 500, { message: 'boom' }); return true; } return false; };
    const red = await publish(world, api, archive, 1, redLog());
    assert.equal(red.status, 1, `the label assignment failed: ${red.stderr}`);
    api.state.override = null;
    assert.ok(api.state.pulls[0].body.startsWith(`${markerOf(C174, 'v0.0.174', 'failed')}\n`));
    assert.deepEqual(api.state.pulls[0].labels, [], 'the pull request has no label');
    const tip = git(world.origin, 'rev-parse', BRANCH);
    const before = snapshot(world);
    let from = api.requests.length;
    const again = await prepare(world, api, archive, C174);
    assert.equal(again.status, 0, `pr-prepare exits 0: ${again.stderr}`);
    assert.equal(again.due, 'due=false');
    assert.match(again.stdout, /repaired/);
    assert.deepEqual(writeLines(api, from), [`POST /repos/${REPO}/issues/1/labels`]);
    assert.deepEqual(api.state.pulls[0].labels, [{ name: 'sync-red' }]);
    assert.equal(git(world.origin, 'rev-parse', BRANCH), tip, 'the branch did not move');
    api.state.pulls[0].draft = false;
    from = api.requests.length;
    const draft = await prepare(world, api, archive, C174);
    assert.equal(draft.due, 'due=false');
    assert.deepEqual(writeLines(api, from), ['POST /graphql'], 'the red pull request is a draft again');
    assert.equal(api.state.pulls[0].draft, true);
    from = api.requests.length;
    assert.match((await prepare(world, api, archive, C174)).stdout, /already open \(#1\)/);
    assert.deepEqual(writeLines(api, from), []);
    assertOnlySyncBranch(world, api, before);
  });
});

it('the issue text of an npm-only red log still names the failing path', async () => {
  const oldPin = { commit: MAIN, tag: 'v0.0.173' };
  const newPin = { commit: C174, tag: 'v0.0.174' };
  const log = 'npm error code E404\nnpm error 404 Not Found\nnpm error path /repo/package.json\n';
  const body = prBody({ oldPin, newPin, diff: { added: [], removed: [], changed: [], inputs: [] }, build: { status: 1, log } });
  const issue = sectionOf(body, 'Issue text for furkansarikaya/proofline');
  assert.ok(issue.includes('npm error path /repo/package.json') && issue.includes('npm error code E404'), 'the npm lines are the failing lines');
  assert.ok(!issue.includes('the build exited with a non-zero status'), 'no fallback sentence');
  assert.ok(issue.includes('Title: Site sync fails at v0.0.174 (d174d17): npm error code E404'));
});

it('the issue text names the failing path or sentence first, even after many generic npm lines', async () => {
  const oldPin = { commit: MAIN, tag: 'v0.0.173' };
  const newPin = { commit: C174, tag: 'v0.0.174' };
  const diff = { added: [], removed: [], changed: [], inputs: [] };
  const generic = Array.from({ length: 21 }, (_, i) => `npm error generic line ${i + 1}`);
  const npmOnly = ['npm error code ENOENT', 'npm error path /repo/package.json', ...generic].join('\n');
  const issue = sectionOf(prBody({ oldPin, newPin, diff, build: { status: 1, log: npmOnly } }), 'Issue text for furkansarikaya/proofline');
  assert.ok(issue.includes('npm error path /repo/package.json'), 'the failing path is kept');
  assert.ok(issue.includes('Title: Site sync fails at v0.0.174 (d174d17): npm error code ENOENT'), 'the title names the error');
  assert.ok(issue.includes('npm error generic line 21') && !issue.includes('npm error generic line 1\n'), 'the limit still cuts the generic lines');
  const mixed = ['build step 1', 'Error: boom in scripts/build.mjs', ...Array.from({ length: 30 }, (_, i) => `build step ${i + 2}`)].join('\n');
  const second = sectionOf(prBody({ oldPin, newPin, diff, build: { status: 1, log: mixed } }), 'Issue text for furkansarikaya/proofline');
  assert.ok(second.includes('Error: boom in scripts/build.mjs'), 'an early error sentence is kept');
  assert.ok(second.includes('Title: Site sync fails at v0.0.174 (d174d17): Error: boom in scripts/build.mjs'));
  const lines = second.split('\n');
  assert.ok(lines.indexOf('Error: boom in scripts/build.mjs') < lines.indexOf('build step 31'), 'the specific line comes before the generic lines');
});

// ---------- error paths and the working tree ----------

it('a bad answer, an unknown compare status, a redirect or too many tag pages exit 1 and push nothing', async () => {
  await scenario(async (world, api, archive) => {
    const before = snapshot(world);
    api.state.compare[`${MAIN}...${C174}`] = { status: 'weird' };
    const weird = await prepare(world, api, archive);
    assert.equal(weird.status, 1, `unknown compare status: ${weird.stderr}`);
    assert.equal(weird.due, null);
    api.state.override = (record, res, send) => { if (record.path.endsWith('/tags')) { send(res, 200, { not: 'an array' }); return true; } return false; };
    assert.equal((await prepare(world, api, archive)).status, 1, 'tags answer is not an array');
    api.state.override = (record, res, send) => { if (record.path.endsWith('/tags')) { send(res, 500, { message: 'boom' }); return true; } return false; };
    const boom = await prepare(world, api, archive);
    assert.equal(boom.status, 1, 'a 500 answer');
    assert.ok(!boom.stderr.includes(TOKEN), 'the token is not printed');
    api.state.override = (record, res) => { if (record.path.endsWith('/tags')) { res.writeHead(301, { location: `${archive.url.replace('{commit}', 'leak')}` }); res.end(); return true; } return false; };
    const redirect = await prepare(world, api, archive);
    assert.equal(redirect.status, 1, 'a redirect is not followed');
    assert.equal(archive.requests.length, 0, 'the redirect target got no request, and so no token');
    api.state.override = null;
    api.state.tags = Array.from({ length: 1200 }, (_, i) => ({ name: `v0.1.${i}`, commit: { sha: C171 } }));
    const pages = api.requests.length;
    const many = await prepare(world, api, archive);
    assert.equal(many.status, 1, 'more than ten pages of tags');
    assert.equal(api.requests.slice(pages).filter((r) => r.path.endsWith('/tags')).length, 10, 'ten pages are requested, no more');
    assertOnlySyncBranch(world, api, before);
  });
});

it('publish refuses a working tree with a change outside the pin and the lock before the push', async () => {
  await scenario(async (world, api, archive) => {
    const before = snapshot(world);
    assert.equal((await prepare(world, api, archive, C174)).due, 'due=true');
    writeFileSync(join(world.clone, 'extra.txt'), 'untracked\n');
    const untracked = await publish(world, api, archive, 0);
    assert.equal(untracked.status, 1, `an untracked file: ${untracked.stderr}`);
    writeFileSync(join(world.clone, 'extra.txt'), '');
    const noExtra = join(world.clone, 'scripts', 'sync.mjs');
    writeFileSync(noExtra, `${readFileSync(noExtra, 'utf8')}\n// changed\n`);
    const modified = await publish(world, api, archive, 0);
    assert.equal(modified.status, 1, `a modified tracked file: ${modified.stderr}`);
    assert.ok(!refsOf(world.origin).includes(BRANCH), 'nothing was pushed');
    assert.equal(api.requests.filter((r) => r.method !== 'GET').length, 0, 'no pull request request');
    assertOnlySyncBranch(world, api, before);
  });
});

it('every API request carries the bearer token and no other credential', async () => {
  // The test records the requests of its own scenarios (a red publish, then a green publish and an edit of the open pull request), so it does not depend on any other test.
  const apiRequests = [];
  const archiveRequests = [];
  await scenario(async (world, api, archive) => {
    assert.equal((await prepare(world, api, archive)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 1, redLog())).status, 0);
    apiRequests.push(...api.requests);
    archiveRequests.push(...archive.requests);
  });
  await scenario(async (world, api, archive) => {
    world.archives.set(BEE, archiveOf(NEW_FILES, BEE));
    assert.equal((await prepare(world, api, archive, C174)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    assert.equal((await prepare(world, api, archive, BEE)).due, 'due=true');
    assert.equal((await publish(world, api, archive, 0)).status, 0);
    apiRequests.push(...api.requests);
    archiveRequests.push(...archive.requests);
  });
  assert.ok(apiRequests.some((r) => r.method === 'POST' && r.path === `/repos/${REPO}/issues/1/labels`), 'the red publish labelled the pull request');
  assert.ok(apiRequests.some((r) => r.method === 'PATCH'), 'the second publish edited the open pull request');
  assert.ok(apiRequests.length > 10, `requests were recorded, got ${apiRequests.length}`);
  for (const r of apiRequests) {
    assert.equal(r.authorization, `Bearer ${TOKEN}`, `${r.method} ${r.path} carries the bearer token`);
    for (const name of Object.keys(r.headers)) assert.ok(!/^(cookie|x-github-token|proxy-authorization|x-api-key)$/i.test(name), `no credential header ${name}`);
  }
  assert.ok(archiveRequests.length > 0, 'the archive server was asked');
  for (const r of archiveRequests) {
    assert.equal(r.authorization, null, 'no token to the archive host');
    assert.ok(!Object.values(r.headers).some((v) => String(v).includes(TOKEN)), 'the token is in no archive header');
  }
});
