// Node tests for the hosting configuration and the local server parity (TASK-056, AC-1 to AC-6): vercel.json parsed as data, and the header rules of the
// file applied by scripts/serve-dist.mjs over a synthetic built tree (no .html file is committed; the tree is written to a temp directory).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { connect } from 'node:net';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../scripts/serve-dist.mjs';
import { makeTempDir } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const configPath = join(root, 'vercel.json');
const fixture = (name) => join(root, 'tests', 'fixtures', 'vercel', name);
const serverSource = readFileSync(join(root, 'scripts', 'serve-dist.mjs'), 'utf8');

const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SECURITY = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
const MARKDOWN_TYPE = 'text/markdown; charset=utf-8';
const LLMS_TYPE = 'text/plain; charset=utf-8';

const readConfig = () => JSON.parse(readFileSync(configPath, 'utf8'));
/** The rule list of the real file, or an empty list when the file has none (so a missing rule is an assertion failure, not a crash). */
const rulesOf = (config) => (Array.isArray(config.headers) ? config.headers : []);
const ruleFor = (config, source) => rulesOf(config).find((rule) => rule.source === source);
/** The headers of the rule for `source` as a map keyed by lower-case name. */
const headerMap = (config, source) => Object.fromEntries((ruleFor(config, source)?.headers ?? []).map(({ key, value }) => [key.toLowerCase(), value]));

const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** A synthetic built tree: a page, a nested page, a Markdown copy, llms.txt, an asset and the 404 page. */
function makeTree() {
  const dir = makeTempDir('proofline-site-');
  put(join(dir, 'index.html'), '<!doctype html><title>home</title>');
  put(join(dir, 'docs', 'index.html'), '<!doctype html><title>docs</title>');
  put(join(dir, 'docs', 'proof.md'), '# proof\n');
  put(join(dir, 'llms.txt'), '# proofline\n');
  put(join(dir, 'llms.txt.extra'), 'extra\n');
  put(join(dir, 'docs', 'proof.mdx'), 'mdx\n');
  put(join(dir, 'x', 'llms.txt'), '# nested\n');
  put(join(dir, 'assets', 'site.css'), 'body{margin:0}');
  put(join(dir, '404.html'), '<!doctype html><title>not found</title>');
  return dir;
}

/** One request; resolves with the status, the headers (lower-case names) and the body bytes. */
function get(base, path, method = 'GET') {
  return new Promise((done, fail) => {
    const req = request(`${base}${path}`, { method }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', fail);
    req.end();
  });
}

/** One request over a raw socket, so the request target reaches the server exactly as written (no URL normalisation); resolves with the status, the headers and the body text. */
function rawGet(base, target, method = 'GET') {
  return new Promise((done, fail) => {
    const socket = connect(Number(new URL(base).port), '127.0.0.1', () => socket.write(`${method} ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`));
    let text = '';
    socket.setEncoding('latin1');
    socket.on('data', (chunk) => { text += chunk; });
    socket.on('error', fail);
    socket.on('close', () => {
      const split = text.indexOf('\r\n\r\n');
      const head = split === -1 ? text : text.slice(0, split);
      const body = split === -1 ? '' : text.slice(split + 4);
      const [statusLine, ...lines] = head.split('\r\n');
      const headers = Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]));
      done({ status: Number(statusLine.split(' ')[1]), headers, body });
    });
  });
}

/** Writes a config object to a temp file (no fixture file is needed) and returns its path. */
function writeConfig(data) {
  const file = join(makeTempDir('proofline-site-'), 'vercel.json');
  put(file, JSON.stringify(data));
  return file;
}
const oneRule = (source, ...pairs) => ({ headers: [{ source, headers: pairs.map(([key, value]) => ({ key, value })) }] });

/** Start-up with `data` must reject with an Error naming the config file and rule 0 and matching `reason`; a server that did start is closed first. */
async function assertRejected(dir, data, reason, label) {
  const file = writeConfig(data);
  let started;
  try {
    started = await startServer({ root: dir, config: file });
  } catch (error) {
    assert.ok(error instanceof Error, `${label} rejects with an Error`);
    assert.ok(error.message.includes(file), `${label} names the config path: ${error.message}`);
    assert.ok(error.message.includes('rule 0'), `${label} names the rule: ${error.message}`);
    assert.match(error.message, reason, `${label} gives its reason`);
    return;
  }
  await started.close();
  assert.fail(`${label} was accepted at start-up`);
}

async function withServer(options, run) {
  const server = await startServer(options);
  try {
    return await run(server.url);
  } finally {
    await server.close();
  }
}

describe('vercel.json', () => {
  it('vercel.json holds the build keys and no redirect, rewrite or git key', () => {
    const config = readConfig();
    assert.deepEqual(Object.keys(config).sort(), ['buildCommand', 'headers', 'outputDirectory', 'trailingSlash']);
    assert.equal(config.buildCommand, 'npm run build');
    assert.equal(config.outputDirectory, 'dist');
    assert.equal(config.trailingSlash, true);
  });

  it('the all-paths rule holds the four header values and no cookie or no-referrer policy', () => {
    const config = readConfig();
    assert.deepEqual(headerMap(config, '/(.*)'), SECURITY);
    assert.equal(rulesOf(config).filter((rule) => rule.source === '/(.*)').length, 1, 'one all-paths rule');
    const text = readFileSync(configPath, 'utf8').toLowerCase();
    assert.ok(!text.includes('set-cookie'), 'the file holds no Set-Cookie header');
    assert.ok(!/"no-referrer"/.test(text), 'the file holds no no-referrer policy');
  });

  it('csp value and header rules match the decided search result', () => {
    // TASK-057 (AC-5): the search was run under this file (tests/search.mjs): the component needs 'wasm-unsafe-eval' (the same run without it finds nothing) and raises no style-src
    // violation, so the file keeps the CSP of ADR 0006 unchanged and holds no docs-only rule. The pinned value and the rule list below are that decision; tests/search.mjs proves both
    // "if and only if" statements against the browser, this test pins the file.
    const config = readConfig();
    assert.deepEqual(rulesOf(config).map((rule) => rule.source), ['/(.*)', '/(.*)\\.md', '/llms.txt'], 'the three rules and no rule for the docs paths');
    const values = rulesOf(config).flatMap((rule) => rule.headers.filter((header) => header.key.toLowerCase() === 'content-security-policy').map((header) => header.value));
    assert.deepEqual(values, [CSP], 'one CSP value in the file, equal to the pinned string');
    assert.ok(CSP.includes("script-src 'self' 'wasm-unsafe-eval';"), 'script-src keeps wasm-unsafe-eval (Pagefind compiles WebAssembly)');
    assert.ok(CSP.includes("style-src 'self';") && !/unsafe-inline|unsafe-eval(?!')/.test(CSP.replace("'wasm-unsafe-eval'", '')), "no 'unsafe-inline' and no 'unsafe-eval' anywhere");
  });

  it('one rule per source sets the markdown and llms content types', () => {
    const config = readConfig();
    assert.deepEqual(headerMap(config, '/(.*)\\.md'), { 'content-type': MARKDOWN_TYPE });
    assert.deepEqual(headerMap(config, '/llms.txt'), { 'content-type': LLMS_TYPE });
    const sources = rulesOf(config).map((rule) => rule.source);
    assert.ok(sources.length >= 3, 'the file holds the three rules');
    assert.equal(new Set(sources).size, sources.length, 'no source appears twice');
  });
});

describe('local server header parity', () => {
  it('the local server answers every kind of request with the four headers read from the config', async () => {
    const expected = headerMap(readConfig(), '/(.*)');
    assert.deepEqual(Object.keys(expected).sort(), Object.keys(SECURITY).sort(), 'the real file holds the four headers');
    const dir = makeTree();
    const kinds = [['/', 200], ['/docs/', 200], ['/docs/proof.md', 200], ['/llms.txt', 200], ['/docs', 308], ['/missing/', 404]];
    await withServer({ root: dir }, async (url) => {
      for (const method of ['GET', 'HEAD']) {
        for (const [path, status] of kinds) {
          const res = await get(url, path, method);
          assert.equal(res.status, status, `${method} ${path} keeps its status`);
          for (const [name, value] of Object.entries(expected)) assert.equal(res.headers[name], value, `${method} ${path} carries ${name}`);
        }
      }
    });

    // The value of a custom header follows the file read at start-up.
    const seen = [];
    for (const name of ['x-test-a.json', 'x-test-b.json']) {
      const value = JSON.parse(readFileSync(fixture(name), 'utf8')).headers[0].headers[0].value;
      await withServer({ root: dir, config: fixture(name) }, async (url) => {
        for (const path of ['/', '/docs/proof.md', '/docs', '/missing/']) {
          assert.equal((await get(url, path)).headers['x-test-header'], value, `${name} sets X-Test-Header on ${path}`);
        }
        const res = await get(url, '/');
        assert.equal(res.headers['content-security-policy'], undefined, `${name} replaces the real rules`);
      });
      seen.push(value);
    }
    assert.notEqual(seen[0], seen[1], 'the two fixtures differ');

    // No header value of the real file or of a fixture is written into the server source.
    const values = [...Object.values(SECURITY), ...seen, 'text/x-fixture-a-md', 'text/x-fixture-b-md', 'text/x-fixture-a-llms', 'text/x-fixture-b-llms'];
    for (const value of values) assert.ok(!serverSource.includes(value), `scripts/serve-dist.mjs does not hold ${value}`);
    assert.ok(!serverSource.includes(MARKDOWN_TYPE), 'no Markdown content type in the server source');

    // An invalid config rejects start-up before a port is bound.
    for (const name of ['set-cookie.json', 'duplicate-source.json', 'unsupported-source.json']) {
      await assert.rejects(startServer({ root: dir, config: fixture(name) }), (error) => error instanceof Error && error.message.includes(name), `${name} rejects start-up`);
    }
    await assert.rejects(startServer({ root: dir, config: fixture('missing-file.json') }), Error, 'a missing config rejects start-up');

    // Several matching rules apply in file order; the later rule wins for one header name.
    await withServer({ root: dir, config: fixture('merge-order.json') }, async (url) => {
      assert.equal((await get(url, '/')).headers['x-merge'], 'merge-first');
      assert.equal((await get(url, '/docs/proof.md')).headers['x-merge'], 'merge-second');
    });

    // The query string does not hide the path from the rules.
    await withServer({ root: dir }, async (url) => {
      assert.equal((await get(url, '/docs/proof.md?x=1')).headers['content-type'], MARKDOWN_TYPE);
      // a missing extensionless path is the redirect to its slash form; the llms rule does not decide its type
      const lookalike = await get(url, '/llmsXtxt');
      assert.equal(lookalike.status, 308, '/llmsXtxt is a missing path, not the llms file');
      assert.equal(lookalike.headers.location, '/llmsXtxt/', '/llmsXtxt leads to its slash form');
    });
  });

  it('the markdown and llms content types come from the config', async () => {
    const dir = makeTree();
    await withServer({ root: dir }, async (url) => {
      assert.equal((await get(url, '/docs/proof.md')).headers['content-type'], MARKDOWN_TYPE);
      assert.equal((await get(url, '/llms.txt')).headers['content-type'], LLMS_TYPE);
      assert.equal((await get(url, '/')).headers['content-type'], 'text/html; charset=utf-8');
    });
    for (const [name, md, llms] of [['x-test-a.json', 'text/x-fixture-a-md; charset=utf-8', 'text/x-fixture-a-llms; charset=utf-8'], ['x-test-b.json', 'text/x-fixture-b-md; charset=utf-8', 'text/x-fixture-b-llms; charset=utf-8']]) {
      await withServer({ root: dir, config: fixture(name) }, async (url) => {
        const markdown = await get(url, '/docs/proof.md');
        assert.equal(markdown.headers['content-type'], md, `${name} sets the Markdown type`);
        assert.equal(markdown.body.toString(), '# proof\n', 'the bytes of the file are unchanged');
        assert.equal((await get(url, '/llms.txt')).headers['content-type'], llms, `${name} sets the llms.txt type`);
      });
    }
  });

  it('redirect, not found and method errors keep their status and set no cookie', async () => {
    const dir = makeTree();
    await withServer({ root: dir }, async (url) => {
      const redirect = await get(url, '/docs');
      assert.equal(redirect.status, 308);
      assert.equal(redirect.headers.location, '/docs/');
      const missing = await get(url, '/missing/');
      assert.equal(missing.status, 404);
      assert.equal(missing.body.toString(), readFileSync(join(dir, '404.html'), 'utf8'), 'the 404 body is the 404 page');
      const post = await get(url, '/', 'POST');
      assert.equal(post.status, 405);
      assert.equal(post.headers.allow, 'GET, HEAD');
      for (const [name, value] of Object.entries(SECURITY)) assert.equal(post.headers[name], value, `the 405 carries ${name}`);

      const list = [['/', 'GET'], ['/assets/site.css', 'GET'], ['/docs/proof.md', 'GET'], ['/docs', 'GET'], ['/missing/', 'GET'], ['/', 'POST'], ['/docs/proof.md', 'HEAD']];
      let cookies = 0;
      for (const [path, method] of list) {
        const res = await get(url, path, method);
        if (res.headers['set-cookie'] !== undefined) cookies += 1;
      }
      assert.equal(cookies, 0, '0 responses carry a Set-Cookie header');
    });
  });
});

describe('local server path decoding', () => {
  it('a rule is matched against the percent-decoded path that selects the file, and the raw path when it does not decode', async () => {
    const dir = makeTree();
    await withServer({ root: dir }, async (url) => {
      // An encoded dot still reaches docs/proof.md and /llms.txt, so the rules of those paths apply.
      for (const method of ['GET', 'HEAD']) {
        const markdown = await get(url, '/docs/proof%2Emd', method);
        assert.equal(markdown.status, 200, `${method} /docs/proof%2Emd serves the file`);
        assert.equal(markdown.headers['content-type'], MARKDOWN_TYPE, `${method} /docs/proof%2Emd gets the Markdown type`);
        const llms = await get(url, '/llms%2Etxt', method);
        assert.equal(llms.status, 200, `${method} /llms%2Etxt serves the file`);
        assert.equal(llms.headers['content-type'], LLMS_TYPE, `${method} /llms%2Etxt gets the llms type`);
        for (const [name, value] of Object.entries(SECURITY)) assert.equal(markdown.headers[name], value, `${method} /docs/proof%2Emd carries ${name}`);
      }
      assert.equal((await get(url, '/docs/proof%2Emd')).body.toString(), '# proof\n', 'the bytes of the file are unchanged');
      assert.equal((await get(url, '/docs/proof%2Emdx')).headers['content-type'], 'application/octet-stream', 'a decoded .mdx path still gets no Markdown type');

      // A malformed escape answers 404 and still carries the headers of the raw path.
      for (const method of ['GET', 'HEAD']) {
        const bad = await get(url, '/%E0%A4%A', method);
        assert.equal(bad.status, 404, `${method} a malformed escape answers 404`);
        for (const [name, value] of Object.entries(SECURITY)) assert.equal(bad.headers[name], value, `${method} the malformed escape carries ${name}`);
      }
      const badMarkdown = await get(url, '/docs/proof%E0%A4%A.md');
      assert.equal(badMarkdown.status, 404);
      assert.equal(badMarkdown.headers['content-type'], MARKDOWN_TYPE, 'the raw path still matches the .md rule when it does not decode');

      // The match is computed before the method check: a 405 for an encoded path keeps the headers of the decoded path.
      const post = await get(url, '/docs/proof%2Emd', 'POST');
      assert.equal(post.status, 405);
      assert.equal(post.headers.allow, 'GET, HEAD');
      assert.equal(post.headers['content-type'], MARKDOWN_TYPE, 'the 405 carries the headers of the decoded path');
      for (const [name, value] of Object.entries(SECURITY)) assert.equal(post.headers[name], value, `the 405 carries ${name}`);
      const badPost = await get(url, '/%E0%A4%A', 'POST');
      assert.equal(badPost.status, 405);
      for (const [name, value] of Object.entries(SECURITY)) assert.equal(badPost.headers[name], value, `the 405 of a malformed escape carries ${name}`);
    });
  });
});

describe('local server dot segments and request targets', () => {
  it('a rule is matched against the path after dot segments are resolved, the way the file is chosen', async () => {
    const dir = makeTree();
    await withServer({ root: dir }, async (url) => {
      // The file is chosen from the resolved path, so the rules must see that path (the raw socket keeps the dot segments as typed).
      const cases = [
        ['/docs/proof.md/.', MARKDOWN_TYPE, '/docs/proof.md/. serves the Markdown file with the Markdown type'],
        ['/docs/x/../proof.md', MARKDOWN_TYPE, '/docs/x/../proof.md serves the Markdown file with the Markdown type'],
        ['/docs/./proof.md', MARKDOWN_TYPE, '/docs/./proof.md serves the Markdown file with the Markdown type'],
        ['/docs/%2E%2E/docs/proof%2Emd', MARKDOWN_TYPE, 'an encoded .. segment is resolved too'],
        ['/llms.txt/.', LLMS_TYPE, '/llms.txt/. serves llms.txt with the llms type'],
        ['/x/../llms.txt', LLMS_TYPE, '/x/../llms.txt serves llms.txt with the llms type'],
      ];
      for (const method of ['GET', 'HEAD']) {
        for (const [target, type, label] of cases) {
          const res = await rawGet(url, target, method);
          assert.equal(res.status, 200, `${method} ${label}: status`);
          assert.equal(res.headers['content-type'], type, `${method} ${label}: type`);
          for (const [name, value] of Object.entries(SECURITY)) assert.equal(res.headers[name], value, `${method} ${target} carries ${name}`);
        }
      }
      // A resolved path that is .mdx or a literal-dot mismatch still gets no Markdown rule.
      assert.equal((await rawGet(url, '/docs/proof.mdx/.')).headers['content-type'], 'application/octet-stream', '/docs/proof.mdx/. gets no Markdown type');
      assert.equal((await rawGet(url, '/docs/x/../proof.mdx')).headers['content-type'], 'application/octet-stream', '/docs/x/../proof.mdx gets no Markdown type');
      // A path that leaves root answers 404 and still carries the four headers.
      for (const method of ['GET', 'HEAD']) {
        for (const target of ['/..', '/../proof.md', '/docs/../../llms.txt', '/%2E%2E/%2E%2E/llms.txt']) {
          const res = await rawGet(url, target, method);
          assert.equal(res.status, 404, `${method} ${target} answers 404`);
          for (const [name, value] of Object.entries(SECURITY)) assert.equal(res.headers[name], value, `${method} ${target} carries ${name}`);
        }
      }
    });
  });

  it('a path that leaves the root folder for a sibling folder whose name starts with the root name answers 404 without the file', async () => {
    // parent/dist is the root; parent/dist-evil sits next to it and holds a file. A root check that only compares the name prefix would serve it.
    const parent = makeTempDir('proofline-site-');
    put(join(parent, 'dist', 'index.html'), '<!doctype html><title>home</title>');
    put(join(parent, 'dist', 'docs', 'index.html'), '<!doctype html><title>docs</title>');
    put(join(parent, 'dist', '404.html'), '<!doctype html><title>not found</title>');
    put(join(parent, 'dist-evil', 'secret.txt'), 'SIBLING-SECRET\n');
    put(join(parent, 'dist-evil', 'index.html'), '<!doctype html><title>SIBLING-SECRET</title>');
    await withServer({ root: join(parent, 'dist') }, async (url) => {
      const targets = [
        '/../dist-evil/secret.txt',
        '/%2E%2E/dist-evil/secret.txt',
        '/%2e%2e%2fdist-evil%2fsecret.txt',
        '/docs/../../dist-evil/secret.txt',
        '/docs/%2E%2E/%2E%2E/dist-evil/secret.txt',
        '/../dist-evil/',
        '/../dist-evil',
      ];
      for (const method of ['GET', 'HEAD']) {
        for (const target of targets) {
          const res = await rawGet(url, target, method);
          assert.equal(res.status, 404, `${method} ${target} answers 404`);
          assert.ok(!res.body.includes('SIBLING-SECRET'), `${method} ${target} does not return the sibling file`);
          for (const [name, value] of Object.entries(SECURITY)) assert.equal(res.headers[name], value, `${method} ${target} carries ${name}`);
        }
      }
      const page = await rawGet(url, '/../dist-evil/secret.txt');
      assert.equal(page.body, '<!doctype html><title>not found</title>', 'the body is the 404 page of the root');
      // The root folder itself and a path that resolves back into it are still served (the root check keeps its equality branch).
      for (const target of ['/', '/docs/../','/../dist/', '/../dist/docs/']) {
        const res = await rawGet(url, target);
        assert.equal(res.status, 200, `${target} is inside the root and is served`);
        assert.ok(res.body.includes('<title>'), `${target} serves a page`);
      }
      assert.ok((await rawGet(url, '/docs/../')).body.includes('<title>home</title>'), '/docs/../ resolves to the root index');
    });
  });

  it('a path with a trailing slash that names a file answers 404 and gets the rules of the path with its slash', async () => {
    const dir = makeTree();
    await withServer({ root: dir }, async (url) => {
      for (const method of ['GET', 'HEAD']) {
        for (const path of ['/docs/proof.md/', '/llms.txt/', '/docs/x/../proof.md/']) {
          for (const res of [await get(url, path, method), await rawGet(url, path, method)]) {
            assert.equal(res.status, 404, `${method} ${path} answers 404`);
            assert.equal(res.headers['content-type'], 'text/html; charset=utf-8', `${method} ${path} is the 404 page, not Markdown or llms text`);
            for (const [name, value] of Object.entries(SECURITY)) assert.equal(res.headers[name], value, `${method} ${path} carries ${name}`);
          }
        }
        // The same files without the slash keep their rule types.
        assert.equal((await get(url, '/docs/proof.md', method)).headers['content-type'], MARKDOWN_TYPE, `${method} /docs/proof.md keeps the Markdown type`);
        assert.equal((await get(url, '/llms.txt', method)).headers['content-type'], LLMS_TYPE, `${method} /llms.txt keeps the llms type`);
      }
    });
  });

  it('serve-dist: a missing path without a slash or extension redirects to its slash form', async () => {
    // trailingSlash: true makes the host redirect an extensionless path to its slash form (308) before it looks for a file; a path with an extension keeps its 404.
    const dir = makeTree();
    await withServer({ root: dir }, async (url) => {
      for (const method of ['GET', 'HEAD']) {
        const redirect = await get(url, '/docs/missing', method);
        assert.equal(redirect.status, 308, `${method} /docs/missing answers 308`);
        assert.equal(redirect.headers.location, '/docs/missing/', `${method} /docs/missing leads to its slash form`);
        for (const [name, value] of Object.entries(SECURITY)) assert.equal(redirect.headers[name], value, `${method} /docs/missing carries ${name}`);
        const extension = await get(url, '/docs/missing.md', method);
        assert.equal(extension.status, 404, `${method} /docs/missing.md keeps its 404`);
        for (const [name, value] of Object.entries(SECURITY)) assert.equal(extension.headers[name], value, `${method} /docs/missing.md carries ${name}`);
        const directory = await get(url, '/docs', method);
        assert.equal(directory.status, 308, `${method} /docs still answers 308`);
        assert.equal(directory.headers.location, '/docs/', `${method} /docs leads to /docs/`);
        // the slash form of the missing path is a plain 404 (no second redirect)
        assert.equal((await get(url, '/docs/missing/', method)).status, 404, `${method} /docs/missing/ answers 404`);
      }
    });
  });

  it('serve-dist: a dotted directory path redirects to the resolved slash form', async () => {
    const dir = makeTree();
    await withServer({ root: dir }, async (url) => {
      for (const method of ['GET', 'HEAD']) {
        for (const target of ['/docs/.', '/docs/x/..']) {
          const res = await rawGet(url, target, method);
          assert.equal(res.status, 308, `${method} ${target} answers 308`);
          assert.equal(res.headers.location, '/docs/', `${method} ${target} leads to the resolved /docs/, without the dot segment`);
          for (const [name, value] of Object.entries(SECURITY)) assert.equal(res.headers[name], value, `${method} ${target} carries ${name}`);
        }
        // a path that leaves the root still answers 404 with the four headers
        for (const target of ['/..', '/docs/../../llms.txt', '/../missing']) {
          const res = await rawGet(url, target, method);
          assert.equal(res.status, 404, `${method} ${target} answers 404`);
          for (const [name, value] of Object.entries(SECURITY)) assert.equal(res.headers[name], value, `${method} ${target} carries ${name}`);
        }
      }
    });
  });

  it('a request target that does not start with a slash is matched as the root path', async () => {
    const dir = makeTree();
    await withServer({ root: dir }, async (url) => {
      const get404 = await rawGet(url, '*', 'GET');
      assert.equal(get404.status, 404, 'GET * answers 404');
      for (const [name, value] of Object.entries(SECURITY)) assert.equal(get404.headers[name], value, `GET * carries ${name}`);
      const options = await rawGet(url, '*', 'OPTIONS');
      assert.equal(options.status, 405, 'OPTIONS * answers 405');
      assert.equal(options.headers.allow, 'GET, HEAD');
      for (const [name, value] of Object.entries(SECURITY)) assert.equal(options.headers[name], value, `OPTIONS * carries ${name}`);
    });
  });
});

describe('local server paths with a line break', () => {
  it('the all-paths rule covers a decoded path that holds a line break, and a literal source stays literal', async () => {
    const dir = makeTree();
    await withServer({ root: dir }, async (url) => {
      // LF, CR, U+2028 and U+2029 are the characters a dot does not match without the dotAll flag.
      for (const path of ['/%0A', '/%0D', '/a%0Ab', '/%E2%80%A8', '/%E2%80%A9']) {
        for (const method of ['GET', 'HEAD']) {
          // the path has no extension and names nothing, so the host answers 308 to its slash form; the rule still applies to the decoded path
          const res = await get(url, path, method);
          assert.equal(res.status, 308, `${method} ${path} answers 308`);
          for (const [name, value] of Object.entries(SECURITY)) assert.equal(res.headers[name], value, `${method} ${path} carries ${name}`);
        }
      }
      // A group that holds a dot also spans the line break: the .md rule applies to /a<LF>b.md.
      assert.equal((await get(url, '/a%0Ab.md')).headers['content-type'], MARKDOWN_TYPE, 'the .md rule matches across a line break');
    });

    // A source without a group is literal: the line break does not make it match.
    const config = writeConfig({ headers: [{ source: '/a', headers: [{ key: 'X-Literal', value: 'one' }] }] });
    await withServer({ root: dir, config }, async (url) => {
      assert.equal((await get(url, '/a')).headers['x-literal'], 'one', 'the literal source matches its own path');
      for (const path of ['/a%0A', '/a%0D', '/a%E2%80%A8', '/%0Aa']) {
        assert.equal((await get(url, path)).headers['x-literal'], undefined, `${path} does not match the literal source /a`);
      }
    });
  });
});

describe('local server config validation', () => {
  it('a header the server cannot send is rejected at start-up with the config path and rule', async () => {
    const dir = makeTree();
    const invalid = /invalid name or value/;
    const values = [['above U+00FF', 'Ā'], ['U+2028', 'a b'], ['a lone surrogate', '\ud800'], ['a line feed', 'a\nb'], ['a NUL', 'a\u0000b'], ['a DEL', 'a\u007fb']];
    for (const [label, value] of values) await assertRejected(dir, oneRule('/(.*)', ['X-Test-Header', value]), invalid, `a value with ${label}`);
    for (const key of ['Bad Name', 'X-Café', 'X:Y', '']) await assertRejected(dir, oneRule('/(.*)', [key, 'one']), invalid, `the name ${JSON.stringify(key)}`);

    // A valid value above the ASCII range (Latin-1) and with a tab still starts and is sent.
    await withServer({ root: dir, config: writeConfig(oneRule('/(.*)', ['X-Test-Header', 'café\tone'])) }, async (url) => {
      assert.equal((await get(url, '/')).status, 200);
    });
  });

  it('a rule or header of the wrong shape is rejected at start-up, and a config without headers starts with no rules', async () => {
    const dir = makeTree();
    const pair = { key: 'X-Test-Header', value: 'one' };
    // A rule holds exactly the keys source and headers.
    await assertRejected(dir, { headers: [{ source: '/(.*)', has: [], headers: [pair] }] }, /exactly the keys source and headers/, 'a rule with an extra key');
    await assertRejected(dir, { headers: [{ source: '/(.*)' }] }, /exactly the keys source and headers/, 'a rule without headers');
    await assertRejected(dir, { headers: ['/(.*)'] }, /is not an object/, 'a rule that is a string');
    await assertRejected(dir, { headers: [{ source: 1, headers: [pair] }] }, /source is not a string/, 'a rule whose source is a number');
    // The headers of a rule are an array of { key, value } pairs of strings.
    await assertRejected(dir, { headers: [{ source: '/(.*)', headers: '' }] }, /headers is not an array/, 'a rule whose headers is an empty string');
    await assertRejected(dir, { headers: [{ source: '/(.*)', headers: { key: 'X-Test-Header', value: 'one' } }] }, /headers is not an array/, 'a rule whose headers is an object');
    const shape = /not a \{ key, value \} pair of strings/;
    await assertRejected(dir, oneRule('/(.*)', ['X-Test-Header', 1]), shape, 'a header whose value is a number');
    await assertRejected(dir, oneRule('/(.*)', [7, 'one']), shape, 'a header whose key is a number');
    await assertRejected(dir, { headers: [{ source: '/(.*)', headers: [{ ...pair, extra: 'x' }] }] }, shape, 'a header with an extra key');
    await assertRejected(dir, { headers: [{ source: '/(.*)', headers: [{ key: 'X-Test-Header' }] }] }, shape, 'a header without a value');
    await assertRejected(dir, { headers: [{ source: '/(.*)', headers: ['X-Test-Header: one'] }] }, shape, 'a header that is a string');
    await assertRejected(dir, { headers: [{ source: '/(.*)', headers: [null] }] }, shape, 'a header that is null');

    // The top level is an object whose headers, when present, is an array.
    for (const [label, data, reason] of [['an array at the top level', [], /top level is not an object/], ['a headers value that is not an array', { headers: {} }, /headers is not an array/]]) {
      const file = writeConfig(data);
      await assert.rejects(startServer({ root: dir, config: file }), (error) => error instanceof Error && error.message.includes(file) && reason.test(error.message), `${label} rejects start-up`);
    }

    // A config without a headers key is valid: zero rules, so no rule header is sent and the type of the file stays.
    await withServer({ root: dir, config: writeConfig({ buildCommand: 'npm run build' }) }, async (url) => {
      for (const [path, status, type] of [['/', 200, 'text/html; charset=utf-8'], ['/docs/proof.md', 200, 'application/octet-stream'], ['/missing/', 404, 'text/html; charset=utf-8']]) {
        const res = await get(url, path);
        assert.equal(res.status, status, `${path} keeps its status with no rules`);
        assert.equal(res.headers['content-type'], type, `${path} keeps the type of its extension with no rules`);
        for (const name of Object.keys(SECURITY)) assert.equal(res.headers[name], undefined, `${path} carries no ${name} with no rules`);
      }
    });
    // An empty headers array is zero rules as well.
    await withServer({ root: dir, config: writeConfig({ headers: [] }) }, async (url) => {
      assert.equal((await get(url, '/')).headers['content-security-policy'], undefined);
    });
  });

  it('a header the server owns or that breaks its framing is rejected at start-up', async () => {
    const dir = makeTree();
    const owned = ['Content-Length', 'Transfer-Encoding', 'Connection', 'Location', 'Allow', 'Upgrade', 'Keep-Alive', 'Trailer', 'TE'];
    for (const key of owned) {
      await assertRejected(dir, oneRule('/(.*)', [key.toUpperCase(), 'chunked']), /owns/, `the header ${key.toUpperCase()}`);
      await assertRejected(dir, oneRule('/(.*)', [key.toLowerCase(), 'chunked']), /owns/, `the header ${key.toLowerCase()}`);
    }
    // The rules still apply to every other name, Content-Type included, and the framing stays the server's own.
    await withServer({ root: dir, config: writeConfig(oneRule('/(.*)', ['Content-Type', 'text/x-own'], ['X-Test-Header', 'one'])) }, async (url) => {
      const res = await get(url, '/');
      assert.equal(res.headers['content-type'], 'text/x-own');
      assert.equal(res.headers['x-test-header'], 'one');
      assert.equal(res.headers['transfer-encoding'], undefined);
      assert.equal(res.headers['content-length'], String(res.body.length));
    });
  });
});

describe('local server source matching', () => {
  it('a source matches the whole path: no suffix, no prefix, literal dots', async () => {
    const dir = makeTree();
    await withServer({ root: dir }, async (url) => {
      assert.equal((await get(url, '/llms.txt')).headers['content-type'], LLMS_TYPE);
      assert.equal((await get(url, '/llms.txt.extra')).headers['content-type'], 'application/octet-stream', '/llms.txt.extra only starts with /llms.txt');
      assert.equal((await get(url, '/docs/proof.mdx')).headers['content-type'], 'application/octet-stream', '/docs/proof.mdx only starts like a .md path');
      assert.equal((await get(url, '/docs/proofXmd')).headers['content-type'], LLMS_TYPE, 'the dot of the .md rule is literal (the redirect of a missing path, not Markdown)');
    });
    // With distinct rule types a rule that wrongly applies shows in the type of the answer.
    await withServer({ root: dir, config: fixture('x-test-a.json') }, async (url) => {
      assert.equal((await get(url, '/llms.txt')).headers['content-type'], 'text/x-fixture-a-llms; charset=utf-8');
      assert.equal((await get(url, '/x/llms.txt')).headers['content-type'], 'text/plain; charset=utf-8', 'the llms rule does not apply to /x/llms.txt, which only contains /llms.txt');
      assert.equal((await get(url, '/llms.txt.extra')).headers['content-type'], 'application/octet-stream', 'the llms rule does not apply to /llms.txt.extra');
      assert.equal((await get(url, '/docs/proof.mdx')).headers['content-type'], 'application/octet-stream', 'the markdown rule does not apply to .mdx');
      assert.notEqual((await get(url, '/llmsXtxt')).headers['content-type'], 'text/x-fixture-a-llms; charset=utf-8', 'the dot of /llms.txt is literal: the llms rule does not apply to /llmsXtxt');
    });
  });

  it('a group is read as a regular expression that may hold a character class and an escape', async () => {
    const dir = makeTree();
    const config = writeConfig({
      headers: [
        { source: '/([)])', headers: [{ key: 'X-Paren', value: 'close' }] },
        { source: '/([(])', headers: [{ key: 'X-Open', value: 'open' }] },
        { source: '/([\\])])', headers: [{ key: 'X-Bracket', value: 'bracket' }] },
        { source: '/(a\\)b)', headers: [{ key: 'X-Escaped', value: 'escaped' }] },
        { source: '/a\\:b', headers: [{ key: 'X-Colon', value: 'colon' }] },
      ],
    });
    await startServer({ root: dir, config }).then((started) => started.close(), (error) => assert.fail(`a valid config was rejected at start-up: ${error.message}`));
    await withServer({ root: dir, config }, async (url) => {
      const seen = async (path) => {
        const { headers } = await get(url, path);
        return ['x-paren', 'x-open', 'x-bracket', 'x-escaped', 'x-colon'].filter((name) => headers[name] !== undefined).join(',');
      };
      assert.equal(await seen('/)'), 'x-paren,x-bracket');
      assert.equal(await seen('/('), 'x-open');
      assert.equal(await seen('/]'), 'x-bracket');
      assert.equal(await seen('/a)b'), 'x-escaped');
      assert.equal(await seen('/a:b'), 'x-colon');
      assert.equal(await seen('/'), '');
      assert.equal(await seen('/x'), '');
    });
  });

  it('a source this server cannot match is rejected at start-up', async () => {
    const dir = makeTree();
    const rejected = [
      ['does not start with a slash', 'docs', /does not start with/],
      ['ends with a backslash', '/a\\', /backslash/],
      ['holds a group inside a group', '/((a))', /group inside a group/],
      ['holds a group that is not closed', '/(a', /not closed/],
      ['holds a character class that is not closed', '/([a)', /not closed/],
      ['holds an escape that ends the source inside a group', '/(a\\', /not closed/],
      ['holds a group that is not a valid expression', '/(*)', /source \/\(\*\):/],
    ];
    for (const [label, source, reason] of rejected) await assertRejected(dir, oneRule(source, ['X-Test-Header', 'one']), reason, `a source that ${label}`);
    for (const c of ':*?+{}[]|^$)') await assertRejected(dir, oneRule(`/a${c}b`, ['X-Test-Header', 'one']), /outside a group is not supported/, `a source with ${c} outside a group`);
  });
});
