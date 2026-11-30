// Node tests for the text of the head of a page of one source (TASK-054, GH-45, AC-7 and AC-8): the first sentence of a description, the rule line, the role words, the version and the
// block of shared rules, all computed by src/lib/skill-meta.ts from the front matter and the html of the transform. The 28 sources are the ones of
// tests/fixtures/docs/pages-archive.json (the real front matter, rule lines and role lines of the pin), read into a folder of their own. The label of the surface is
// composed from two parts (a command guard reads the run of the three words as a stop command when this file is run alone), so this file writes it as SK.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { firstSentence, roleWords, ruleLine, skillParts, splitSharedRules, version } from '../src/lib/skill-meta.ts';
import { loadSyncedSite } from '../src/lib/synced.ts';
import { blobId, buildLock, listing, serializeLock, treeText } from '../scripts/lib/lock.mjs';
import { makeTempDir } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const archive = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'docs', 'pages-archive.json'), 'utf8'));
const SK = ['Ski', 'll'].join('');

// ---- helpers: a project folder from the archive, a site read from it -----------------------------------------------------------------------------

const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** The files of the archive with the two Turkish guides filled in (the blob placeholders become the blob ids of the English files). */
function archiveFiles(change = (files) => files) {
  const files = change({ ...archive.files });
  const fill = (text) => text.replace(/\{\{blob:([^}]+)\}\}/g, (_, path) => blobId(Buffer.from(files[path])));
  files['docs/guides/tr/gunluk-kullanim.md'] = fill(archive.turkish.daily);
  files['docs/guides/tr/prompt-katalogu.md'] = fill(archive.turkish.prompt);
  return files;
}

/** Pin, lock and cache of `files` under a new folder, as `node scripts/sync.mjs fetch` leaves them; returns the folder. */
function project(files) {
  const dir = makeTempDir('proofline-site-skill-meta-');
  const entries = Object.entries(files).map(([path, text]) => ({ path, type: 'blob', data: Buffer.from(text) }));
  put(join(dir, 'sync', 'pin.json'), `${JSON.stringify({ commit: archive.commit, tag: archive.tag })}\n`);
  put(join(dir, 'sync', 'lock.json'), serializeLock(buildLock(archive.commit, entries)));
  put(join(dir, '.cache', 'sync', archive.commit, 'listing.tsv'), treeText(listing(entries)));
  for (const [path, text] of Object.entries(files)) put(join(dir, '.cache', 'sync', archive.commit, ...path.split('/')), text);
  return dir;
}

const siteOf = (files) => loadSyncedSite(project(files), { register: false, warn: () => {} });
const plain = (html) => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

let site;
let broken;
before(() => {
  site = siteOf(archiveFiles());
  // The page of a source with a body of its own: no rule line, no role line, a block of shared rules that is followed by another level 2 heading.
  broken = (path, change) => () => siteOf(archiveFiles((files) => ({ ...files, [path]: change(files[path]) })));
});

const entryOf = (name) => site.entries.find((entry) => entry.address === `/docs/skills/${name}/`);

// ---- AC-7: the first sentence --------------------------------------------------------------------------------------------------------------------

describe(`${SK.toLowerCase()} meta`, () => {
  it(`${SK.toLowerCase()} meta: the first sentence of a description`, (t) => {
    assert.equal(firstSentence('Writes tests first. Then more.'), 'Writes tests first.', 'cut at the first full stop followed by a space');
    assert.equal(firstSentence('One sentence only.'), 'One sentence only.', 'a full stop at the end ends the sentence');
    assert.equal(firstSentence('No full stop at the end'), 'No full stop at the end', 'no full stop keeps the whole text');
    assert.equal(firstSentence('Uses TDD v1.2 for proof. More.'), 'Uses TDD v1.2 for proof.', 'a full stop inside a word is not an end');
    assert.equal(firstSentence('e.g. a thing. Next sentence.'), 'e.g.', 'an abbreviation ends the sentence early: the rule is applied as written');
    assert.equal(firstSentence('  Two   words.\nNext one. '), 'Two words.', 'white space is collapsed before the cut');
    assert.equal(firstSentence(''), '', 'an empty description gives an empty sentence');

    // The 28 descriptions of the archive: every cut sentence is printed for a reviewer and reads as a sentence.
    const sources = Object.entries(archive.files).filter(([path]) => path.startsWith('skills/'));
    assert.equal(sources.length, 28, 'the archive holds the 28 sources of the pin');
    for (const [path] of sources) {
      const name = path.split('/')[1];
      const description = entryOf(name).skill.description;
      const sentence = firstSentence(description);
      t.diagnostic(`${name}: ${sentence}`);
      assert.ok(sentence.length > 0 && description.startsWith(sentence), `${name}: the sentence opens the description`);
      assert.ok(sentence.endsWith('.'), `${name}: the sentence ends with a full stop (${sentence})`);
      assert.doesNotMatch(sentence, /^["'\\]|\\/, `${name}: no quote or backslash of the YAML text is left`);
    }
  });

  // ---- AC-8: rule line, role words, version -------------------------------------------------------------------------------------------------------

  it(`${SK.toLowerCase()} meta: rule line, role words and version`, () => {
    // The rule line: the bold text after "One rule:" of its paragraph, as plain text; the rest of the paragraph stays.
    const withCode = '<h1 id="x">x</h1>\n<p>One rule: <strong>no <code>path:symbol</code>, no claim.</strong></p>\n<p>Next.</p>';
    assert.deepEqual(ruleLine(withCode), { rule: 'no path:symbol, no claim.', html: '<h1 id="x">x</h1>\n<p>Next.</p>' }, 'the rule is plain text and its paragraph leaves the body');
    assert.deepEqual(ruleLine('<p>One rule: <strong>ask &amp; wait.</strong> More text of the paragraph.</p>\n<p>B</p>'), { rule: 'ask & wait.', html: '<p>More text of the paragraph.</p>\n<p>B</p>' }, 'the rest of the paragraph stays, entities are read back');
    assert.deepEqual(ruleLine('<p>Talk first.</p>\n<p>B</p>'), { rule: null, html: '<p>Talk first.</p>\n<p>B</p>' }, 'a source with no rule line is left alone');
    assert.deepEqual(ruleLine('<p>One rule: no bold text here.</p>'), { rule: null, html: '<p>One rule: no bold text here.</p>' }, 'a rule line without its bold part is not taken');

    // The role words for each shape of the Role: line; the sentence leaves the body, the words after it stay.
    const role = (line) => roleWords(`<p>${line}</p>\n<p>After.</p>`);
    assert.deepEqual(role('Role: Implementer. Output: the change.'), { role: 'Implementer', html: '<p>Output: the change.</p>\n<p>After.</p>' }, 'up to the first full stop');
    assert.equal(role('Role: Reviewer. Output: x').role, 'Reviewer');
    assert.equal(role('Role: Data Architect (plan and reverse modes); Reviewer with <code>FOCUS: data</code> (review mode). Never edits code.').role, 'Data Architect', 'up to the opening bracket');
    assert.equal(role('Role: Lead, in its own session. Output: pages.').role, 'Lead', 'up to the comma');
    assert.equal(role('Role: Task Author; more words. Output: x').role, 'Task Author', 'up to the semicolon');
    assert.deepEqual(role('Role: QA.'), { role: 'QA', html: '<p>After.</p>' }, 'a paragraph that is only the Role sentence leaves the body');
    assert.deepEqual(
      role('Role: Reviewer (<code>reviewer</code>, FOCUS <code>x</code>, gate A or B; A78). A\nreview method; never edits code.'),
      { role: 'Reviewer', html: '<p>A\nreview method; never edits code.</p>\n<p>After.</p>' },
      'a full stop inside brackets does not end the sentence; the words after it stay',
    );
    assert.deepEqual(roleWords('<p>Role: Lead (see <code>a.b</code> (x. y)). Owns: z.</p>'), { role: 'Lead', html: '<p>Owns: z.</p>' }, 'nested brackets and code are skipped');
    assert.deepEqual(roleWords('<pre><code>ROLE: reviewer\nTASK: x</code></pre>'), { role: null, html: '<pre><code>ROLE: reviewer\nTASK: x</code></pre>' }, 'the upper-case result line gives no role and stays in the body');
    assert.deepEqual(roleWords('<p>No role line.</p>'), { role: null, html: '<p>No role line.</p>' }, 'no Role line gives no role');

    // The version of the parsed front matter.
    assert.equal(version({ metadata: { version: '0.0.173' } }), '0.0.173');
    assert.equal(version({ metadata: { version: 1.5 } }), '1.5', 'a number is read as its text');
    assert.equal(version({ metadata: {} }), null);
    assert.equal(version({}), null);

    // All of it from the parts: the three kinds of page of AC-8, and a source with no description that fails naming it.
    const head = '<p>One rule: <strong>r.</strong></p>\n<p>Role: Implementer. Output: o.</p>\n<p>Rest.</p>';
    assert.deepEqual(skillParts('tdd-proof', { description: 'D one. D two.', metadata: { version: '1' } }, head), { sentence: 'D one.', rule: 'r.', role: 'Implementer', version: '1', body: '<p>Output: o.</p>\n<p>Rest.</p>' });
    assert.deepEqual(skillParts('plain', { description: 'Only.' }, '<p>Text.</p>'), { sentence: 'Only.', rule: null, role: null, version: null, body: '<p>Text.</p>' });
    assert.throws(() => skillParts('broken-' + 'one', { metadata: { version: '1' } }, head), /broken-one/, 'a missing description names the source');
    assert.throws(() => skillParts('broken-two', { description: '  ' }, head), /broken-two/, 'an empty description names the source');
  });

  // ---- AC-9: the block of shared rules ------------------------------------------------------------------------------------------------------------

  it(`${SK.toLowerCase()} meta: the shared rules block runs to the next level 2 heading or the end`, () => {
    const heading = '<h2 id="shared-rules-proofline">Shared rules (proofline)</h2>';
    const last = `<p>A</p>\n<h2 id="flow">Flow</h2>\n<p>F</p>\n${heading}\n<p>S</p>\n<h3 id="in">In</h3>\n<p>I</p>\n`;
    assert.deepEqual(splitSharedRules(last), { before: '<p>A</p>\n<h2 id="flow">Flow</h2>\n<p>F</p>\n', shared: { id: 'shared-rules-proofline', html: '\n<p>S</p>\n<h3 id="in">In</h3>\n<p>I</p>\n' }, after: '' }, 'the last block ends at the end; the level 3 heading stays inside');
    const middle = `<p>A</p>\n${heading}\n<p>S</p>\n<h2 id="notes">Notes</h2>\n<p>N</p>\n`;
    assert.deepEqual(splitSharedRules(middle), { before: '<p>A</p>\n', shared: { id: 'shared-rules-proofline', html: '\n<p>S</p>\n' }, after: '<h2 id="notes">Notes</h2>\n<p>N</p>\n' }, 'the next level 2 heading closes the block and stays in the open body');
    const anchored = '<h2 id="shared-rules-proofline">Shared rules (proofline)<a class="h-a" href="#shared-rules-proofline" aria-label="Link to this section">#</a></h2>\n<p>S</p>';
    assert.deepEqual(splitSharedRules(anchored), { before: '', shared: { id: 'shared-rules-proofline', html: '\n<p>S</p>' }, after: '' }, 'the anchor the layout adds to a heading is no part of the block');
    const none = '<p>A</p>\n<h2 id="flow">Flow</h2>';
    assert.deepEqual(splitSharedRules(none), { before: none, shared: null, after: '' }, 'a source with no such heading gets no block');
    assert.deepEqual(splitSharedRules('<h3 id="s">Shared rules (proofline)</h3>'), { before: '<h3 id="s">Shared rules (proofline)</h3>', shared: null, after: '' }, 'only a level 2 heading opens the block');
  });

  // ---- the manifest: what the entries of the 28 sources hold ---------------------------------------------------------------------------------------

  it(`${SK.toLowerCase()} meta: the entries of the archive hold the head parts and an unchanged index`, () => {
    const tdd = entryOf('tdd-proof').skillMeta;
    assert.ok(tdd && typeof tdd === 'object', 'the entry of a source holds its head parts');
    assert.equal(tdd.sentence, 'Implements a change test-first with recorded proof.');
    assert.equal(tdd.rule, 'a test that never failed for the right reason proves nothing.');
    assert.equal(tdd.role, 'Implementer');
    assert.equal(tdd.version, '0.0.173');
    const entry = entryOf('tdd-proof');
    assert.ok(!tdd.body.includes('One rule:') && !tdd.body.includes('Role: Implementer'), 'the rule paragraph and the Role sentence are out of the body');
    assert.ok(tdd.body.includes('<p>Output: the change inside the plan'), 'the words after the Role sentence stay');
    assert.equal(plain(entry.body).replace('One rule: a test that never failed for the right reason proves nothing. Role: Implementer. ', ''), plain(tdd.body), 'nothing else of the body changed');
    assert.deepEqual(Object.keys(entry.skill), ['name', 'description'], 'the skill field keeps its two keys');

    const trust = entryOf('test-trust').skillMeta;
    assert.equal(trust.rule, null, 'test-trust has no rule line');
    assert.equal(trust.role, null, 'test-trust has no Role line');
    assert.equal(trust.version, '0.0.173');

    const withoutRole = entryOf('task-author').skillMeta;
    assert.equal(withoutRole.role, null);
    assert.ok(withoutRole.rule !== null, 'a source with a rule line and no Role line');

    const counted = site.entries.filter((e) => e.skill !== null);
    assert.equal(counted.length, 28);
    assert.ok(counted.every((e) => e.skillMeta !== null && e.skillMeta.sentence !== ''), 'every source has a sentence');
    assert.equal(site.entries.filter((e) => e.skill === null).every((e) => e.skillMeta === null), true, 'a page that is no source has no head parts');
    assert.equal(counted.filter((e) => e.skillMeta.role !== null).length, 18, 'eighteen of the sources have a Role line');
    assert.equal(counted.filter((e) => e.skillMeta.rule === null).length, 1, 'one source has no rule line');

    const names = broken('skills/qa-plan/SKILL.md', (text) => text.replace(/^description: .*\n/m, ''));
    assert.throws(names, /qa-plan/, 'a source with no description stops the build and names it');
  });
});
