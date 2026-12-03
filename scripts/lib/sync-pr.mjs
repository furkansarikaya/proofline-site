// Decisions of the sync pull request (GH-49, ADR 0003 point 8): which proofline tag to follow, what a lock change means for the
// reader, and the text of the pull request and of the ready issue. Pure functions: no file system, no network, no clock; the
// compare call of the tag walk is injected. `scripts/sync.mjs` does the requests and the git work and calls these.
import { validatePin } from './lock.mjs';
import { roleOf } from './sync-set.mjs';

const HEX40 = /^[0-9a-f]{40}$/;
const UPSTREAM_URL = 'https://github.com/furkansarikaya/proofline';
const TAIL_LINES = 50;
const FAILURE_LINES = 20;
const LINE_LIMIT = 500;
const TITLE_LIMIT = 80;
const BODY_LIMIT = 65536;
const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------- target choice ----------

const isVersion = (name) => typeof name === 'string' && validatePin({ commit: '0'.repeat(40), tag: name }).length === 0;
const nameOf = (tag) => (typeof tag === 'string' ? tag : tag.name);

/** Order of two tag names (or objects with a `name`) by version, numerically: negative, zero or positive as `a` is lower, equal or higher. */
export function compareVersions(a, b) {
  const parts = (tag) => nameOf(tag).slice(1).split('.').map(BigInt);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/**
 * The version tags of the pages of a GitHub tags answer as [{name, commit}], highest version first. Names that are not `vX.Y.Z` are
 * ignored; a version tag without a 40-character commit sha, or an answer of the wrong shape, is an Error.
 */
export function tagsFrom(pages) {
  if (!Array.isArray(pages)) throw new Error('tags: the answer is not an array');
  const byName = new Map();
  for (const item of pages.flat()) {
    if (item === null || typeof item !== 'object' || typeof item.name !== 'string') throw new Error('tags: every entry needs a string "name"');
    if (!isVersion(item.name)) continue;
    const sha = item.commit?.sha;
    if (typeof sha !== 'string' || !HEX40.test(sha)) throw new Error(`tags: ${item.name} has no 40-character commit.sha`);
    byName.set(item.name, { name: item.name, commit: sha });
  }
  return [...byName.values()].sort((a, b) => compareVersions(b, a));
}

/** The highest tag that points at the commit, or null. */
export function tagForCommit(tags, commit) {
  const found = tags.filter((tag) => tag.commit === commit).sort((a, b) => compareVersions(b, a));
  return found.length === 0 ? null : found[0].name;
}

/** `{commit}` for an empty input (tag-follow) or a 40-character lower-case hex commit, else `{error}`. */
export function checkCommitInput(text) {
  if (text === undefined || text === '') return { commit: null };
  if (typeof text === 'string' && HEX40.test(text)) return { commit: text };
  const shown = JSON.stringify(String(text)).slice(0, 80);
  return { error: `commit must be empty or 40 lower-case hexadecimal characters, got ${shown}` };
}

/**
 * The tag-follow target: walk the tags from the highest version, ask `compare(base, tag.commit)` for each. `ahead` is the target;
 * `identical` and `behind` end the walk (no lower tag can be ahead on a linear history); `diverged` is skipped; any other answer is an Error.
 * Returns {commit, tag} or null.
 */
export async function chooseTagTarget(tags, base, compare) {
  for (const tag of [...tags].sort((a, b) => compareVersions(b, a))) {
    const status = await compare(base, tag.commit);
    if (status === 'ahead') return { commit: tag.commit, tag: tag.name };
    if (status === 'identical' || status === 'behind') return null;
    if (status !== 'diverged') throw new Error(`compare ${base}...${tag.commit} answered an unknown status ${JSON.stringify(status)}`);
  }
  return null;
}

// ---------- lock difference ----------

/**
 * What changed between two locks, as sorted path lists: the documents (role `page`) added, removed and changed (another blob or sha256),
 * and `inputs`, the paths of the other locked files (README.md) that were added, removed or changed.
 */
export function diffLocks(oldLock, newLock) {
  const index = (lock) => new Map(lock.files.map((file) => [file.path, file]));
  const [before, after] = [index(oldLock), index(newLock)];
  const roleOfFile = (file) => file.role ?? roleOf(file.path);
  const out = { added: [], removed: [], changed: [], inputs: [] };
  const put = (file, kind) => (roleOfFile(file) === 'page' ? out[kind] : out.inputs).push(file.path);
  for (const [path, file] of after) {
    const old = before.get(path);
    if (old === undefined) put(file, 'added');
    else if (old.blob !== file.blob || old.sha256 !== file.sha256) put(file, 'changed');
  }
  for (const [path, file] of before) if (!after.has(path)) put(file, 'removed');
  for (const key of Object.keys(out)) out[key].sort(byPath);
  return out;
}

// ---------- texts ----------

const short = (commit) => commit.slice(0, 7);
const label = (pin) => (pin.tag === null ? short(pin.commit) : `${pin.tag} (${short(pin.commit)})`);
const describe = (pin) => `${pin.commit} (${pin.tag ?? 'no tag'})`;
const compareUrl = (oldPin, newPin) => `${UPSTREAM_URL}/compare/${oldPin.commit}...${newPin.commit}`;

/** The title of the pull request. */
export const prTitle = (pin) => `Sync proofline to ${label(pin)}`;

const MARKER = /^<!-- proofline-sync commit=([0-9a-f]{40}) tag=(null|v[0-9]+\.[0-9]+\.[0-9]+) build=(passed|failed|unknown) -->(?:\r?\n|$)/;
const markerLine = (pin, build) => `<!-- proofline-sync commit=${pin.commit} tag=${pin.tag ?? 'null'} build=${build} -->`;

/** The marker on the first line of a pull request body as {commit, tag, build} (build is passed, failed or unknown), or null when the body has none. */
export function parseMarker(body) {
  const found = typeof body === 'string' ? MARKER.exec(body) : null;
  return found === null ? null : { commit: found[1], tag: found[2] === 'null' ? null : found[2], build: found[3] };
}

const longestRun = (text) => Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));

/** Text as a Markdown code span whose delimiter is longer than any backtick run inside it (a line break becomes a space). */
export function codeSpan(text) {
  const flat = String(text).replace(/[\r\n]+/g, ' ');
  const delimiter = '`'.repeat(longestRun(flat) + 1);
  const pad = flat.startsWith('`') || flat.endsWith('`') ? ' ' : '';
  return `${delimiter}${pad}${flat}${pad}${delimiter}`;
}

/** Text in a fenced block whose fence is longer than any backtick run inside it, so the text cannot close it. */
export function fence(text) {
  const mark = '`'.repeat(Math.max(3, longestRun(text) + 1));
  return `${mark}\n${text}\n${mark}`;
}

const ANSI = /\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** A log line without ANSI escapes and control characters, the text after the last carriage return, cut at `limit` characters. */
function cleanLine(line, limit = LINE_LIMIT) {
  const text = line.replace(ANSI, '').split('\r').filter((part) => part !== '').pop() ?? '';
  const plain = text.replace(CONTROL, '');
  if (plain.length <= limit) return plain;
  const cut = plain.slice(0, limit - 1);
  return `${/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}

function logLines(log) {
  const lines = String(log).split('\n').map((line) => cleanLine(line.replace(/\r$/, '')));
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** The last `count` lines of the log (default 50) as one text: no ANSI escapes, lines cut at 500 characters. */
export const logTail = (log, count = TAIL_LINES) => (count <= 0 ? '' : logLines(log).slice(-count).join('\n'));

const NPM_PREFIX = /^npm /;
const NPM_SPECIFIC = /^npm \S+ (?:path|code)\b/;
const NAMES_ERROR = /guard failed|\b[A-Za-z]*Error:|\berror:|\bfailed\b/;
const NAMES_PATH = /(?:^|[\s"'`(=])(?:\.{0,2}\/[\w@.+-]+|(?:[\w@.+-]+\/)+[\w@.+-]*\.[A-Za-z0-9]{1,8})(?:\/[\w@.+-]+)*/;

/** Whether a log line names a path or an error sentence; a generic npm line (`npm error line 3`) does not unless it is the path or the code. */
const namesFailure = (line) => (NPM_PREFIX.test(line) ? NPM_SPECIFIC.test(line) || NAMES_ERROR.test(line) : NAMES_PATH.test(line) || NAMES_ERROR.test(line));

/**
 * The failing lines of a log, at most 20: the lines that name a path or an error sentence come first, then the last of the others. The
 * banner lines of npm itself (they start with `npm `) count as others only when no other line is left, so the issue text always names
 * the failing path or sentence however many generic lines follow it.
 */
export function failureLines(log) {
  const lines = logLines(log).filter((line) => line.trim() !== '');
  const own = lines.filter((line) => !NPM_PREFIX.test(line));
  const named = lines.filter(namesFailure).slice(-FAILURE_LINES);
  const rest = (own.length > 0 ? own : lines).filter((line) => !namesFailure(line));
  return [...named, ...rest.slice(Math.max(0, rest.length - (FAILURE_LINES - named.length)))];
}

const firstFailure = (log) => cleanLine(failureLines(log)[0] ?? 'the build exited with a non-zero status', TITLE_LIMIT);

/** The ready text of an issue for the proofline repository: a title line, then the pinned commit, the target and the failing lines. */
export function issueText({ oldPin, newPin, log }) {
  return [
    `Title: Site sync fails at ${label(newPin)}: ${firstFailure(log)}`,
    '',
    'The proofline site build fails after moving the synced documents to the target below.',
    '',
    `- Pinned commit: ${describe(oldPin)}`,
    `- Target: ${describe(newPin)}`,
    `- Compare: ${compareUrl(oldPin, newPin)}`,
    '',
    'Failing lines of the build log:',
    '',
    fence(failureLines(log).join('\n')),
  ].join('\n');
}

const issueSearch = (log) => `${UPSTREAM_URL}/issues?q=${encodeURIComponent(firstFailure(log))}`;

/**
 * The body of the pull request: a marker line that names the target by its full commit, the move, the compare link, the documents
 * added, removed and changed (README.md and other inputs apart), the build result and, for a red build, the log tail and the ready
 * issue text. `build` is {status, log}. At most 65,536 characters: the log tail is
 * cut first, then the lists.
 */
export function prBody({ oldPin, newPin, diff, build }) {
  const red = build.status !== 0;
  const render = (listCap, tailCount) => {
    const list = (items) => {
      if (items.length === 0) return ['- none'];
      const shown = items.slice(0, listCap).map((path) => `- ${codeSpan(path)}`);
      return items.length > listCap ? [...shown, `- … and ${items.length - listCap} more`] : shown;
    };
    const lines = [
      markerLine(newPin, red ? 'failed' : 'passed'), '',
      `Moves the pinned proofline commit from ${describe(oldPin)} to ${describe(newPin)}.`,
      '',
      compareUrl(oldPin, newPin),
      '',
      '### Added documents', ...list(diff.added), '',
      '### Removed documents', ...list(diff.removed), '',
      '### Changed documents', ...list(diff.changed), '',
    ];
    if (diff.inputs.length > 0) lines.push('### Other locked files', ...list(diff.inputs), '');
    lines.push('### Build', red ? `failed with exit status ${build.status}` : 'passed');
    if (red) {
      lines.push('', `### Build log (last ${TAIL_LINES} lines)`, fence(logTail(build.log, tailCount)));
      lines.push('', '### Issue text for furkansarikaya/proofline', fence(issueText({ oldPin, newPin, log: build.log })), '', `Search for an issue already filed: ${issueSearch(build.log)}`);
    }
    return `${lines.join('\n')}\n`;
  };
  for (const [cap, tail] of [[Infinity, TAIL_LINES], [Infinity, 25], [Infinity, 10], [Infinity, 0], [1000, 0], [250, 0], [50, 0], [0, 0]]) {
    const body = render(cap, tail);
    if (body.length <= BODY_LIMIT) return body;
  }
  return render(0, 0).slice(0, BODY_LIMIT);
}
