// Source checks of the page stylesheets and the shared page test helpers (GH-52, TASK-061): the get-started text measure is in em, and the nine helpers that read stylesheets and
// Astro sources are defined once in tests/page-helpers.mjs. Everything is read from files; no build, no browser.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const HELPERS = ['splitTop', 'statementsOf', 'styleRules', 'sizeAt', 'sizeCanExceed', 'reaches', 'propsOf', 'leaves', 'frontmatterOf'];
const HELPER_FILE = 'tests/page-helpers.mjs';
const USERS = ['tests/contact.test.mjs', 'tests/get-started.test.mjs'];

/** How many times a source defines a name as a top-level `function` or `const`, exported or not. */
const definitions = (source, name) => [...source.matchAll(new RegExp(`^(?:export\\s+)?(?:async\\s+)?(?:function\\s*\\*?|const|let|var)\\s+${name}\\b`, 'gm'))].length;

it('get-started.css holds no 75ch and sets max-width 33em on .gs-p and .gs-measured', () => {
  const css = read('src/styles/get-started.css');
  assert.doesNotMatch(css, /75ch/, 'get-started.css holds no 75ch');
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
  for (const selector of ['.gs-p', '.gs-measured']) {
    const own = rules.filter((rule) => rule.selector.split(',').map((part) => part.trim()).includes(selector));
    assert.ok(own.length > 0, `${selector} has a rule`);
    const widths = own.flatMap((rule) => [...rule.body.matchAll(/(?:^|;)\s*max-width\s*:\s*([^;]+?)\s*(?=;|$)/g)].map((m) => m[1]));
    assert.deepEqual(widths, ['33em'], `${selector} sets max-width: 33em, once`);
  }
});

it('the nine page helpers are defined once in tests/page-helpers.mjs and not in the contact or get-started tests', () => {
  assert.ok(existsSync(join(root, HELPER_FILE)), `${HELPER_FILE} exists`);
  const helpers = read(HELPER_FILE);
  for (const name of HELPERS) {
    assert.equal(definitions(helpers, name), 1, `${name} is defined once in ${HELPER_FILE}`);
    assert.match(helpers, new RegExp(`export\\s+(?:async\\s+)?(?:function\\s*\\*?|const)\\s+${name}\\b|export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`), `${name} is exported`);
  }
  for (const file of USERS) {
    const source = read(file);
    const imported = /import\s*\{([^}]*)\}\s*from\s*'\.\/page-helpers\.mjs'/.exec(source);
    assert.ok(imported, `${file} imports from ./page-helpers.mjs`);
    const names = imported[1].split(',').map((part) => part.trim());
    for (const name of HELPERS) {
      assert.equal(definitions(source, name), 0, `${name} is not defined in ${file}`);
      if (new RegExp(`\\b${name}\\b`).test(source.replace(imported[0], ''))) assert.ok(names.includes(name), `${file} imports ${name}, which it uses`);
    }
  }
  assert.doesNotMatch(helpers, /from\s+'\.\/[\w-]+\.test\.mjs'/, `${HELPER_FILE} imports nothing from a test file`);
});

it("tests/page-helpers.mjs does not match the test runner's discovery patterns", () => {
  assert.ok(existsSync(join(root, HELPER_FILE)), `${HELPER_FILE} exists`);
  // The default patterns of the Node 24 test runner: *.test, *-test, *_test, test-*, test (each .js, .cjs or .mjs), and every script under a folder named `test`.
  const byName = [/\.test\.(?:c|m)?js$/, /-test\.(?:c|m)?js$/, /_test\.(?:c|m)?js$/, /^test-.*\.(?:c|m)?js$/, /^test\.(?:c|m)?js$/];
  const name = basename(HELPER_FILE);
  for (const pattern of byName) assert.doesNotMatch(name, pattern, `${name} does not match ${pattern}`);
  assert.ok(!dirname(HELPER_FILE).split('/').includes('test'), `${HELPER_FILE} is not under a folder named test`);
  assert.ok(!HELPER_FILE.split(sep).includes('test'), 'the path holds no test folder');
});
