// Local static server for dist/, used by the browser checks (tests/axe.mjs) and the node tests. Binds 127.0.0.1 only.
//   import { startServer } from './serve-dist.mjs';  const { url, close } = await startServer({ root: 'dist' });
//   node scripts/serve-dist.mjs [root]               prints the URL and serves until stopped
// Semantics: GET and HEAD only; /x/ serves x/index.html; /x for a directory answers 308 to /x/; no other file mapping;
// a missing file answers 404 with the body of root/404.html; a path that leaves root answers 404.
// Every response (200, 308, 404, 405) carries the `headers` rules of vercel.json (option `config`, default the repository file; the `source`
// subset is described at compileSource), matched against the path that selects the file (decoded, dot segments resolved); the other keys of that file are not interpreted.
import { createServer, validateHeaderName, validateHeaderValue } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const DEFAULT_CONFIG = fileURLToPath(new URL('../vercel.json', import.meta.url));
// Headers a config rule may not set: the server owns the body length, the redirect target and Allow, and the others change the framing of the answer.
const OWNED = new Set(['content-length', 'transfer-encoding', 'connection', 'location', 'allow', 'upgrade', 'keep-alive', 'trailer', 'te']);
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The subset of the Vercel `source` syntax the header rules use: it starts with `/`; text outside a group is literal (`\x` is a literal `x`);
 * `( ... )` is a raw, non-nested regular-expression fragment (an escaped character and a `[...]` class inside it never close or nest it);
 * `: * ? + { } [ ] | ^ $` and a stray `)` outside a group are rejected, so a pattern
 * this server cannot match is never mis-matched silently. Compiled as `^...$` with the dotAll flag.
 */
function compileSource(source) {
  if (!source.startsWith('/')) throw new Error('the source does not start with /');
  let out = '';
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    if (c === '(') {
      // Find the closing parenthesis: an escaped character and the inside of a [...] class never end or nest the group.
      let j = i + 1;
      let inClass = false;
      while (j < source.length) {
        const d = source[j];
        if (d === '\\') { j += 2; continue; }
        if (inClass) {
          if (d === ']') inClass = false;
        } else if (d === ')') {
          break;
        } else if (d === '[') {
          inClass = true;
        } else if (d === '(') {
          throw new Error('a group inside a group is not supported');
        }
        j += 1;
      }
      if (j >= source.length) throw new Error('a group is not closed');
      out += source.slice(i, j + 1);
      i = j;
    } else if (c === '\\') {
      i += 1;
      if (i >= source.length) throw new Error('the source ends with a backslash');
      out += escapeRegExp(source[i]);
    } else if (':*?+{}[]|^$)'.includes(c)) {
      throw new Error(`the character ${c} outside a group is not supported`);
    } else {
      out += escapeRegExp(c);
    }
  }
  // The s (dotAll) flag: a dot in a group also matches a line break of the decoded path, so /(.*) covers every path.
  return new RegExp(`^${out}$`, 's');
}

/** Reads and validates the `headers` rules of the config file once; throws an Error naming the file (and the rule) on anything invalid. */
function loadRules(file) {
  const fail = (message) => { throw new Error(`${file}: ${message}`); };
  let data;
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch (error) { return fail(`cannot read the header rules: ${error.message}`); }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) fail('the top level is not an object');
  if (data.headers === undefined) return [];
  if (!Array.isArray(data.headers)) fail('headers is not an array');
  const seen = new Set();
  return data.headers.map((rule, index) => {
    const at = `rule ${index}`;
    if (typeof rule !== 'object' || rule === null || Array.isArray(rule)) fail(`${at} is not an object`);
    if (Object.keys(rule).sort().join(',') !== 'headers,source') fail(`${at} must hold exactly the keys source and headers`);
    if (typeof rule.source !== 'string') fail(`${at} source is not a string`);
    if (seen.has(rule.source)) fail(`${at} repeats the source ${rule.source}`);
    seen.add(rule.source);
    if (!Array.isArray(rule.headers)) fail(`${at} headers is not an array`);
    const headers = {};
    for (const header of rule.headers) {
      const shaped = typeof header === 'object' && header !== null && Object.keys(header).sort().join(',') === 'key,value' && typeof header.key === 'string' && typeof header.value === 'string';
      if (!shaped) fail(`${at} holds a header that is not a { key, value } pair of strings`);
      // The checks node itself makes in writeHead, so a value it would refuse stops start-up and never a request.
      try { validateHeaderName(header.key); validateHeaderValue(header.key, header.value); } catch (error) { fail(`${at} holds a header with an invalid name or value (${error.code})`); }
      const name = header.key.toLowerCase();
      if (name === 'set-cookie') fail(`${at} sets a cookie, which this site never does`);
      if (OWNED.has(name)) fail(`${at} sets ${name}, which this server owns or which would break its framing`);
      headers[name] = header.value;
    }
    let match;
    try { match = compileSource(rule.source); } catch (error) { return fail(`${at} source ${rule.source}: ${error.message}`); }
    return { match, headers };
  });
}

export async function startServer({ root = 'dist', port = 0, config = DEFAULT_CONFIG } = {}) {
  const base = resolve(root);
  const rules = loadRules(resolve(config));

  /** The headers of every rule that matches the pathname, in file order; the later rule wins for one name. */
  const headersFor = (pathname) => Object.assign({}, ...rules.filter((rule) => rule.match.test(pathname)).map((rule) => rule.headers));

  // Precedence: the Content-Type of the extension, then the rule headers, then the headers this server owns (length, redirect target, Allow).
  function send(res, method, status, type, body, extra = {}, rule = {}) {
    const owned = Object.fromEntries(Object.entries(extra).map(([name, value]) => [name.toLowerCase(), value]));
    res.writeHead(status, { 'content-type': type, ...rule, 'content-length': body.length, ...owned });
    res.end(method === 'HEAD' ? undefined : body);
  }

  function notFound(res, method, rule) {
    const page = join(base, '404.html');
    send(res, method, 404, TYPES['.html'], existsSync(page) ? readFileSync(page) : Buffer.from('Not found'), {}, rule);
  }

  /**
   * The one place a decoded path is resolved: `target` is the file system path (dot segments resolved) and `key` is the path the rules see.
   * Both come from the same resolution, so the rules match the path that selects the file; a path that leaves root keeps the decoded path as typed.
   */
  function locate(path) {
    const target = resolve(base, `.${path}`);
    const inside = target === base || target.startsWith(base + sep);
    const rel = relative(base, target).split(sep).join('/');
    const key = !inside ? path : rel === '' ? '/' : `/${rel}${path.endsWith('/') ? '/' : ''}`;
    return { target, inside, key };
  }

  /** The address of a resolved path with its trailing slash, percent-encoded so a name with a line break or a non-ASCII character is still a valid header value. */
  const slashed = (key) => (key === '/' ? '/' : `${key.split('/').map(encodeURIComponent).join('/')}/`);

  const server = createServer((req, res) => {
    const method = req.method ?? 'GET';
    const rawPath = (req.url ?? '/').split('?')[0].split('#')[0];
    // The rules see the path that picks the file (percent-decoded, dot segments resolved); a malformed escape answers 404, and its rules are those of the raw path.
    let path = null;
    try { path = decodeURIComponent(rawPath); } catch { /* answered 404 below */ }
    const located = path !== null && path.startsWith('/') ? locate(path) : null;
    const matched = located ? located.key : (path ?? rawPath);
    const rule = headersFor(matched.startsWith('/') ? matched : '/');
    if (method !== 'GET' && method !== 'HEAD') return send(res, method, 405, TYPES['.txt'], Buffer.from('Method not allowed'), { Allow: 'GET, HEAD' }, rule);
    if (located === null || path.includes('\0') || !located.inside) return notFound(res, method, rule);
    const { target } = located;
    let file = target;
    if (existsSync(target) && statSync(target).isDirectory()) {
      if (!path.endsWith('/')) return send(res, method, 308, TYPES['.txt'], Buffer.alloc(0), { Location: slashed(located.key) }, rule);
      file = join(target, 'index.html');
    } else if (path.endsWith('/')) {
      return notFound(res, method, rule);
    } else if (!existsSync(target) && extname(target) === '') {
      // trailingSlash: true of vercel.json: the host answers an extensionless path without a slash with the redirect to its slash form before it looks for a file (a path with an extension keeps its 404).
      return send(res, method, 308, TYPES['.txt'], Buffer.alloc(0), { Location: slashed(located.key) }, rule);
    }
    if (!existsSync(file) || !statSync(file).isFile()) return notFound(res, method, rule);
    send(res, method, 200, TYPES[extname(file)] ?? 'application/octet-stream', readFileSync(file), {}, rule);
  });

  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', done);
  });
  const { port: bound } = server.address();
  return {
    url: `http://127.0.0.1:${bound}`,
    close: () => new Promise((done) => {
      server.close(() => done());
      server.closeAllConnections();
    }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { url } = await startServer({ root: process.argv[2] ?? 'dist' });
  console.log(url);
}
