// Node tests for the page head builders of TASK-004 and T-1 (src/lib/meta.ts): titles, descriptions, the social head values and the JSON-LD block.
// Pure functions only: no build and no file system. Warnings are recorded through the callback, never read from stderr.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOME, NAME, OG_DEFAULT_PATH, PHRASE, brand, buildHead, buildOgTitle, buildTitle, charCount, checkDescription, deriveDescription, ogImagePath, websiteJsonLd,
} from '../src/lib/meta.ts';

const EN_BRAND = 'proofline: a deterministic engineering team for Claude Code and Codex';
const TR_BRAND = 'proofline: Claude Code ve Codex için deterministik bir mühendislik ekibi';

/** A closed description of exactly `n` code points: whole words ending in a letter, then a full stop. */
function textOf(n) {
  const words = ['steady', 'proof', 'before', 'merge', 'every', 'change', 'carries', 'its', 'own', 'evidence'];
  let text = '';
  for (let i = 0; text.length < n - 1; i++) text += (i === 0 ? '' : ' ') + words[i % words.length];
  text = text.slice(0, n - 1).replace(/ $/, 'x');
  return `${text}.`;
}

/** A recorder for the warn callback. */
function recorder() {
  const calls = [];
  return { calls, warn: (message) => calls.push(message) };
}

describe('title builder', () => {
  it('buildTitle joins page title, name and phrase in both languages', () => {
    assert.equal(brand('en'), EN_BRAND);
    assert.equal(brand('tr'), TR_BRAND);
    assert.equal(buildTitle('/get-started/', 'en', { kind: 'site', text: 'Get started' }), `Get started | ${EN_BRAND}`);
    assert.equal(buildTitle('/tr/baslarken/', 'tr', { kind: 'site', text: 'Başlarken' }), `Başlarken | ${TR_BRAND}`);
  });

  it('buildTitle rejects a 41-character site title and accepts 40', () => {
    const ok = 'a'.repeat(40);
    assert.equal(buildTitle('/forty/', 'en', { kind: 'site', text: ok }), `${ok} | ${EN_BRAND}`);
    const long = 'a'.repeat(41);
    assert.throws(() => buildTitle('/forty-one/', 'en', { kind: 'site', text: long }), (error) => {
      assert.match(error.message, /\/forty-one\//, 'the message names the page');
      assert.match(error.message, /41/, 'the message names the length');
      return true;
    });
    // The cap counts characters, not UTF-16 units: forty emoji pass, forty-one fail.
    assert.equal(charCount('😀'.repeat(40)), 40);
    assert.doesNotThrow(() => buildTitle('/emoji/', 'en', { kind: 'site', text: '😀'.repeat(40) }));
    assert.throws(() => buildTitle('/emoji/', 'en', { kind: 'site', text: '😀'.repeat(41) }), /\/emoji\//);
    assert.throws(() => buildTitle('/empty/', 'en', { kind: 'site', text: '   ' }), /\/empty\//);
  });

  it('home title is the name and phrase only', () => {
    assert.equal(buildTitle(HOME.en, 'en', { kind: 'home' }), EN_BRAND);
    assert.equal(buildTitle(HOME.tr, 'tr', { kind: 'home' }), TR_BRAND);
    assert.throws(() => buildTitle('/other/', 'en', { kind: 'home' }), /\/other\//);
    assert.throws(() => buildTitle(HOME.en, 'en', { kind: 'site', text: 'Home' }), /\//);
    const outputs = [
      buildTitle(HOME.en, 'en', { kind: 'home' }),
      buildTitle(HOME.tr, 'tr', { kind: 'home' }),
      buildTitle('/a/', 'en', { kind: 'site', text: 'A' }),
      buildTitle('/tr/a/', 'tr', { kind: 'site', text: 'A' }),
      buildTitle('/b/', 'en', { kind: 'synced', h1: 'Ship it' }),
      buildTitle('/tr/b/', 'tr', { kind: 'synced', h1: 'Gönder' }),
    ];
    for (const title of outputs) {
      assert.ok(!title.endsWith(NAME), `${title} does not end with the name alone`);
      const lang = title.endsWith(PHRASE.tr) ? 'tr' : 'en';
      assert.ok(title.endsWith(PHRASE[lang]), `${title} ends with the phrase of its language`);
    }
  });

  it('synced titles keep the full H1 and warn only above 120', () => {
    const h1 = 'x'.repeat(48);
    const kept = recorder();
    assert.equal(buildTitle('/synced/', 'en', { kind: 'synced', h1 }, kept.warn), `${h1} | ${EN_BRAND}`);
    assert.equal(charCount(`${h1} | ${EN_BRAND}`), 120);
    assert.deepEqual(kept.calls, [], 'exactly 120 characters prints no warning');

    const tr = recorder();
    assert.equal(buildTitle('/tr/synced/', 'tr', { kind: 'synced', h1 }, tr.warn), `${h1} | ${TR_BRAND}`);
    assert.equal(tr.calls.length, 1, 'the Turkish suffix is longer, so 123 characters warn once');

    const over = recorder();
    const long = 'y'.repeat(49);
    assert.equal(buildTitle('/synced-121/', 'en', { kind: 'synced', h1: long }, over.warn), `${long} | ${EN_BRAND}`, 'the H1 is never cut');
    assert.equal(over.calls.length, 1);
    assert.match(over.calls[0], /\/synced-121\//);
    assert.match(over.calls[0], /121/);
    assert.throws(() => buildTitle('/blank/', 'en', { kind: 'synced', h1: ' ' }), /\/blank\//);
  });
});

describe('og title builder', () => {
  it('buildOgTitle uses the page title and the name, and leaves the title element alone', () => {
    assert.equal(buildOgTitle('/', 'en', { kind: 'home' }), EN_BRAND);
    assert.equal(buildOgTitle('/tr/', 'tr', { kind: 'home' }), TR_BRAND);
    assert.equal(buildOgTitle('/get-started/', 'en', { kind: 'site', text: 'Get started' }), 'Get started · proofline');
    assert.equal(buildOgTitle('/tr/guven/', 'tr', { kind: 'site', text: 'Güven' }), 'Güven · proofline');
    assert.equal(buildOgTitle('/docs/guides/daily-use/', 'en', { kind: 'synced', h1: 'Daily use' }), 'Daily use · proofline');
    // The title element is the old one, for the same inputs.
    assert.equal(buildTitle('/get-started/', 'en', { kind: 'site', text: 'Get started' }), `Get started | ${EN_BRAND}`);
    assert.equal(buildTitle('/', 'en', { kind: 'home' }), EN_BRAND);
    // A home title belongs to the home page only; an empty title throws; a site title above 70 characters throws and a synced one only warns.
    assert.throws(() => buildOgTitle('/x/', 'en', { kind: 'home' }), /\/x\//);
    assert.throws(() => buildOgTitle('/blank/', 'en', { kind: 'synced', h1: ' ' }), /\/blank\//);
    assert.throws(() => buildOgTitle('/long/', 'en', { kind: 'site', text: 'x'.repeat(59) }), /\/long\/: og:title is 71 characters, the limit is 70/);
    assert.equal(buildOgTitle('/long/', 'en', { kind: 'site', text: 'x'.repeat(58) }).length, 70, 'a site title of exactly 70 characters passes');
    const warned = recorder();
    assert.equal(buildOgTitle('/synced/', 'en', { kind: 'synced', h1: 'y'.repeat(60) }, warned.warn), `${'y'.repeat(60)} · proofline`);
    assert.equal(warned.calls.length, 1);
    assert.match(warned.calls[0], /\/synced\/.*72/);
  });
});

describe('description rules', () => {
  it('checkDescription enforces 120 to 160 characters, a closing mark and no brand suffix', () => {
    for (const n of [120, 121, 159, 160]) {
      const text = textOf(n);
      assert.equal(charCount(text), n);
      assert.equal(checkDescription('/p/', 'en', text), text, `${n} characters pass and come back unchanged`);
    }
    for (const n of [119, 161, 20, 300]) assert.throws(() => checkDescription('/p/', 'en', textOf(n)), new RegExp(`^Error: /p/: description is ${n} characters, expected 120 to 160$`), `${n} characters throw`);
    for (const mark of ['!', '?']) assert.doesNotThrow(() => checkDescription('/p/', 'tr', textOf(130).slice(0, -1) + mark));
    assert.throws(() => checkDescription('/p/', 'en', textOf(130).slice(0, -1) + '…'), /\/p\/: description holds an ellipsis/);
    assert.throws(() => checkDescription('/p/', 'en', textOf(130).replace('proof', 'proof…')), /ellipsis/, 'an ellipsis anywhere in the text throws');
    assert.throws(() => checkDescription('/p/', 'en', textOf(130).slice(0, -1) + 'x'), /does not end in a full stop/);
    assert.throws(() => checkDescription('/p/', 'en', textOf(130).slice(0, -1) + ','), /does not end in a full stop/);
    // The closing mark is the last character: a mark inside the text does not close it, and each message is the whole line the build prints.
    for (const mark of ['.', '!', '?']) assert.throws(() => checkDescription('/p/', 'en', `${textOf(60).slice(0, -1)}${mark}${textOf(60).slice(0, -1)}x`), /^Error: \/p\/: description does not end in a full stop, "!" or "\?"$/, `a "${mark}" inside the text`);
    assert.throws(() => checkDescription('/p/', 'en', textOf(130).slice(0, -1) + ';'), /^Error: \/p\/: description does not end in a full stop, "!" or "\?"$/);
    assert.throws(() => checkDescription('/p/', 'en', textOf(130).slice(0, -1) + '…'), /^Error: \/p\/: description holds an ellipsis$/);
    // The old brand suffix, of either language, is no longer part of a description (ADR 0014 point 6).
    for (const lang of ['en', 'tr']) {
      const suffix = ` ${brand(lang)}.`;
      const text = textOf(150 - suffix.length) + suffix;
      assert.equal(charCount(text) >= 120 && charCount(text) <= 160, true, `${lang}: the fixture is inside the range, so only the suffix can fail it`);
      for (const asked of ['en', 'tr']) assert.throws(() => checkDescription('/p/', asked, text), /\/p\/: description ends with the brand suffix/, `${lang} suffix, asked as ${asked}`);
    }
    // Length is counted in code points: 160 astral characters are 160, not 320.
    const astral = '😀'.repeat(159) + '.';
    assert.equal(astral.length, 319);
    assert.equal(checkDescription('/p/', 'en', astral), astral);
    assert.throws(() => checkDescription('/p/', 'en', '😀'.repeat(160) + '.'), /description is 161 characters/);
  });

  it('deriveDescription takes whole sentences, then a clause mark, then a content word', () => {
    // Step 1: whole sentences in order, stopping as soon as the text holds 120 characters; the third sentence is not read.
    const one = 'A script stops a claim that has no proof before the change is merged.';
    const two = 'Every gate is a command that exits non zero, never a prompt.';
    const three = 'A third sentence that would not fit anymore.';
    assert.equal(deriveDescription('/p/', [one, two, three]), `${one} ${two}`);
    // The sentences of the paragraphs after the lead are read only when the lead runs out below 120 characters.
    const lead = 'One short lead sentence about the page.';
    const more = 'The next paragraph adds the missing detail about what the page covers and how to use the commands it shows.';
    assert.equal(deriveDescription('/p/', [lead, more]), `${lead} ${more}`);
    assert.equal(deriveDescription('/p/', [`${one} ${two}`, more]), `${one} ${two}`, 'a lead that holds 120 characters alone ignores the later text');
    // A last sentence with no full stop of its own is closed with one.
    assert.equal(deriveDescription('/p/', [one, 'Every gate is a command that exits non zero and never a prompt']), `${one} Every gate is a command that exits non zero and never a prompt.`);

    // Step 2: the sentence that crosses 160 is closed early at a clause mark: the longest clause cut of 120 to 160 characters, with a full stop.
    const long = 'The review gate reads the diff, the tests and the evidence of the run, then it records one verdict for the exact content, and a fix round starts only after a failing verdict names what to change.';
    assert.equal(deriveDescription('/p/', [long]), 'The review gate reads the diff, the tests and the evidence of the run, then it records one verdict for the exact content.');
    // Step 3: no clause mark in range: before a phrase boundary ("and", "or", "of"), never after a function word such as "that" or "only", closed with a full stop.
    const plain = 'The review gate reads the diff and the tests and the evidence of the run and records one verdict for the exact content of the change and a fix round starts only when a failing verdict names what to change';
    const word = deriveDescription('/p/', [plain]);
    assert.equal(word, 'The review gate reads the diff and the tests and the evidence of the run and records one verdict for the exact content of the change.');
    assert.ok(charCount(word) >= 120 && charCount(word) <= 160);
    assert.ok(!/\b(?:a|the|that|only|and|of)\.$/.test(word), 'the text does not stop after a function word');
    assert.ok(!word.includes('…'));
  });

  it('deriveDescription closes a bracket, keeps a backtick span whole and reads Turkish', () => {
    // A cut inside a bracket closes it; a clause inside the bracket outranks a cut after a word outside it.
    const bracket = 'The skill writes the plan for a task (the scope, the criteria and the tests that prove each criterion and every risk of the change, in the order the gates read them) before any worker touches the code.';
    assert.equal(deriveDescription('/p/', [bracket]), 'The skill writes the plan for a task (the scope, the criteria and the tests that prove each criterion and every risk of the change).');
    // No cut falls inside a backtick span, so the span is whole or absent.
    const code = 'The command `proofline run TASK-001 --resume after a blocked gate` starts the same run again from the gate that stopped it and keeps every record of the earlier rounds in the run folder.';
    const cut = deriveDescription('/p/', [code]);
    assert.equal(cut, 'The command `proofline run TASK-001 --resume after a blocked gate` starts the same run again from the gate that stopped it and keeps every record.');
    assert.equal((cut.match(/`/g) ?? []).length % 2, 0, 'the backticks stay in pairs');
    const inside = 'Run `a b c d e f g h i j k l m n o p q r s t u v w x y z a b c d e f g h i j k l m n o p q r s t u v w x y z a b c d e f g h i j k l m n o` to see the state of every task of the project.';
    const spanned = deriveDescription('/p/', [inside]);
    assert.equal((spanned.match(/`/g) ?? []).length % 2, 0, 'the backticks stay in pairs, so no cut falls inside the code span');
    assert.ok(spanned.includes('to see the state'), 'the text after the span is kept');
    // Turkish text: the Turkish function words ("ve", "için") are never the last word.
    const turkish = 'proofline, kodlama ajanları için deterministik bir mühendislik ekibidir; her kapı bir komuttur ve bir model onu konuşarak aşamaz, çünkü kapı yalnızca kanıta bakar ve gerisini yok sayar ve devam eder.';
    const derived = deriveDescription('/tr/x/', [turkish]);
    assert.equal(derived, 'proofline, kodlama ajanları için deterministik bir mühendislik ekibidir; her kapı bir komuttur ve bir model onu konuşarak aşamaz.');
    assert.ok(!/\b(?:ve|için|bir|ile)\.$/.test(derived));
  });

  it('deriveDescription never ends a description on a dangling word of a cut phrase', () => {
    // Each case is the lead of a real synced page whose description once ended on the quoted word (a participle, an adjective or a verb that still waits for its object).
    // `[page, bad ending, source text, expected description]`: the cut now stands before `and`, `or` or `of`, or after a noun phrase or a closed bracket.
    const cases = [
    ["concurrency-proof", "critical.", "Concurrency review of a change (working tree, branch, pull request or proofline run) that reports only proven problems. Finds the shared state and critical sections the diff touches (races, deadlock, lost update, double processing, idempotency, retry side effects, message ordering and",
      "Concurrency review of a change (working tree, branch, pull request or proofline run) that reports only proven problems. Finds the shared state."],
    ["product-discovery", "written.", "Discovers a product problem with the user in the main session before a PRD exists - frames the problem and its limits, researches the market from a written search plan and sources, runs and synthesises user interviews, profiles competitors beyond a feature table, and lists and ranks",
      "Discovers a product problem with the user in the main session before a PRD exists - frames the problem and its limits, researches the market."],
    ["ui-design", "existing.", "Designs UI work. Reverse-engineers a DESIGN.md design system (tokens, typography, spacing, colour roles, components, accessibility baseline) from the existing UI when it is absent, and writes the per-task UI spec (screens, flows, every state including empty, loading, error, success, partial and",
      "Designs UI work. Reverse-engineers a DESIGN.md design system (tokens, typography, spacing, colour roles, components, accessibility baseline)."],
    ["exploit-proof", "diff.", "Defensive security review of a change in the user's own repository (working tree, branch or pull request) before merge. Enumerates the entry points the diff touches, follows untrusted data to sensitive sinks (SQL and query builders, shell, filesystem paths, HTML output, outbound URL fetches,",
      "Defensive security review of a change in the user's own repository (working tree, branch or pull request) before merge. Enumerates the entry points."],
    ["product-assess", "marks.", "Tests the assumptions behind a product plan with the user in the main session - lists the assumptions with risk type, importance and evidence level and marks the riskiest, designs probes whose success and failure thresholds are locked before they run, runs a premortem, has an independent strategy",
      "Tests the assumptions behind a product plan with the user in the main session - lists the assumptions with risk type, importance and evidence level."],
    ["visual-proof", "headless).", "Visual proof of a UI change with the browser tooling the project or machine already has (a project browser-test dependency or an installed headless Chromium-family browser; a runtime browser tool only as an adapter). Measures, per changed screen, state and viewport, overflow, invisible or",
      "Visual proof of a UI change with the browser tooling the project or machine already has (a project browser-test dependency)."],
    ["failover", "switches.", "This page explains what happens when a runtime runs out of limit or fails mid-run: how the lead resumes in another runtime and when a specialist switches runtime. It is for users who run proofline with Claude Code and Codex",
      "This page explains what happens when a runtime runs out of limit or fails mid-run: how the lead resumes in another runtime."],
    ["proofline", "run.", "The user-facing /proofline entry point. `$ARGUMENTS` is the subcommand: init, upgrade, doctor, status (default), queue, clean and version run through the proofline CLI (`bin/proofline`); run, resume, task, design, review, audit, debug, knowledge and deliver hand the session to the",
      "The user-facing /proofline entry point. `$ARGUMENTS` is the subcommand: init, upgrade, doctor, status (default), queue, clean."],
    ];
    for (const [page, bad, source, expected] of cases) {
      const derived = deriveDescription(`/docs/${page}/`, [source]);
      assert.equal(derived, expected, `${page}: the description of the lead`);
      assert.ok(!derived.endsWith(bad), `${page}: the description must not end with "${bad}", got "${derived.slice(-40)}"`);
      assert.ok(charCount(derived) >= 120 && charCount(derived) <= 160, `${page}: ${charCount(derived)} characters`);
    }
    // A cut stands only before a phrase boundary: the text below is cut before "and then", never after a verb, and a text with no boundary in range has no description (the build names the page).
    const bare = 'The skill reads the plan and the diff and the tests and the evidence of the run and records every claim that the change makes about the work and then checks each one against the record.';
    assert.equal(deriveDescription('/p/', [bare]), 'The skill reads the plan and the diff and the tests and the evidence of the run and records every claim that the change makes about the work.');
    assert.throws(() => deriveDescription('/p/', ['Reproduces failing schedules recording interleavings tracing shared mutable state through concurrent workers verifying release ordering reporting unproven risks separately listing remaining defects']), /\/p\/: no description/);
  });

  it('deriveDescription fails and names the page when no description can be made', () => {
    assert.throws(() => deriveDescription('/short/', ['Short text.', 'Another short one.']), /^Error: \/short\/: no description of 120 to 160 characters can be derived$/);
    assert.throws(() => deriveDescription('/empty/', ['']), /\/empty\//);
    assert.throws(() => deriveDescription('/one-word/', ['x'.repeat(200)]), /\/one-word\/: no description/, 'one 200 character word has no cut');
  });
});

describe('description rules, one rule at a time', () => {
  // The words and neutral filler below are test data: the filler is made of words that are no function word, no determiner and no phrase boundary and never end in ed, ing or ly,
  // so that the one word under test decides whether a cut is allowed. `LONG` is one word too long to cut inside, so the text always crosses 160 characters at one cut point.
  const FILL = ['proof', 'gate', 'record', 'verdict', 'check', 'claim', 'ledger', 'review'];
  /** Neutral filler of exactly `n` characters; its last word is cut to end in `zzk`-like letters, never in ed, ing or ly and never a function word. */
  function filler(n) {
    let out = '';
    for (let i = 0; out.length < n; i++) out += (i === 0 ? '' : ' ') + FILL[i % FILL.length];
    out = out.slice(0, n);
    if (out.endsWith(' ')) out = `${out.slice(0, -1)}x`;
    out = out.replace(/\s\S{1,2}$/, (m) => `${m.slice(0, 1)}zzk`);
    while (out.length < n) out += 'k';
    return out.slice(0, n);
  }
  const LONG = 'z'.repeat(50);
  const sentence = (n, mark = '.') => `${filler(n - 1)}${mark}`;
  /** A sentence of `n` characters that starts with a capital. */
  const capped = (n) => `C${filler(n - 2)}.`;
  const derive = (...texts) => deriveDescription('/p/', texts);
  const NONE = /^Error: \/p\/: no description of 120 to 160 characters can be derived$/;
  const f = filler;

  /** The words a description is never cut after (the list of the rule in src/lib/meta.ts, English and Turkish). */
  const FUNCTION_WORDS = ('a an and the of to in on for with by from or as at into that which whose than its their is are be when where who what how only after before not no so it this these those such then also both each ' +
    'every any all but if because while about between through over under up out can will may must should does do has have was were been being you your our ' +
    've ile veya bir için gibi da de ki ya çünkü ama fakat her bu şu o daha en kadar göre sonra önce yalnızca hem ne').split(' ');
  /** The words a cut may stand before with no check of the words kept. */
  const PHRASE_BOUNDARY = 'and or plus but of per ve veya'.split(' ');
  /** The words that open a new phrase: a cut stands before one of them only after a noun phrase. */
  const OPEN_BOUNDARY = 'the a an its their his her this these those each every any all with from by to through in on at into using after before when while where which that who whose because than as so then if'.split(' ');
  /** The determiners that open a noun phrase. */
  const DETERMINERS = 'a an the its their his her our your this these those each every any all no one two three some'.split(' ');
  const cap = (word) => `${word[0].toUpperCase()}${word.slice(1)}`;

  it('a cut is never made after a function word, in any case, but after a content word it is', () => {
    // The only cut in range is the comma after the last word: a function word there leaves a sentence that stops in the middle, so the text has no description;
    // a phrase boundary word ("and", "of", "ve") also offers the cut before it, which is a different, allowed cut.
    for (const word of FUNCTION_WORDS) {
      for (const shown of [word, cap(word)]) {
        const text = `${f(125)} ${shown}, ${LONG}`;
        if (PHRASE_BOUNDARY.includes(word)) assert.equal(derive(text), `${f(125)}.`, `${shown}: the cut stands before the boundary word`);
        else assert.throws(() => derive(text), NONE, `no cut after "${shown}"`);
      }
    }
    assert.equal(derive(`${f(125)} gate, ${LONG}`), `${f(125)} gate.`, 'a content word before the comma is a good cut');
    assert.equal(derive(`${f(125)} Gate, ${LONG}`), `${f(125)} Gate.`);
    // The same words end a clause when they are not the last word.
    assert.equal(derive(`${f(120)} the gate, ${LONG}`), `${f(120)} the gate.`);
  });

  it('a cut before a phrase boundary word stands with no check of the words kept, in any case and with a mark after the word', () => {
    for (const word of PHRASE_BOUNDARY) {
      for (const shown of [word, cap(word), word.toUpperCase(), `${word}..`]) {
        assert.equal(derive(`${f(125)} ${shown} ${LONG}`), `${f(125)}.`, `before "${shown}"`);
      }
    }
    // A word that only holds a boundary word, a digit, or opens with a mark is no boundary word.
    for (const shown of ['and1', '1and', 'andy', 'ands', '"and', "'and", '*and', 'a*nd']) assert.throws(() => derive(`${f(125)} ${shown} ${LONG}`), NONE, shown);
    // The last word of the text before the cut may not be a function word, which ends the sentence in the middle.
    assert.throws(() => derive(`${f(120)} the and ${LONG}`), NONE);
  });

  it('a cut before an opening word stands only after a noun phrase (a determiner two or three words back)', () => {
    for (const word of OPEN_BOUNDARY) {
      for (const shown of [word, cap(word)]) {
        assert.equal(derive(`${f(110)} the entry points ${shown} ${LONG}`), `${f(110)} the entry points.`, `after a noun phrase, before "${shown}"`);
        assert.throws(() => derive(`${f(110)} sturdy entry points ${shown} ${LONG}`), NONE, `after no noun phrase, before "${shown}"`);
      }
    }
    // Every determiner counts at the second place and at the third place from the end of the kept words, never at the fourth, in any case and with marks around it.
    for (const determiner of DETERMINERS) {
      const third = `${f(125 - determiner.length - 14)} ${determiner} entry points`;
      const second = `${f(125 - determiner.length - 8)} ${determiner} points`;
      const fourth = `${f(125 - determiner.length - 18)} ${determiner} sturdy entry points`;
      assert.equal(derive(`${third} with ${LONG}`), `${third}.`, `${determiner} three words back`);
      assert.equal(derive(`${second} with ${LONG}`), `${second}.`, `${determiner} two words back`);
      assert.throws(() => derive(`${fourth} with ${LONG}`), NONE, `${determiner} four words back`);
      const capped = `${f(125 - determiner.length - 14)} ${cap(determiner)} entry points`;
      assert.equal(derive(`${capped} with ${LONG}`), `${capped}.`, `${cap(determiner)} counts too`);
      const quoted = `${f(125 - determiner.length - 16)} "${determiner}" entry points`;
      assert.equal(derive(`${quoted} with ${LONG}`), `${quoted}.`, `"${determiner}" counts too`);
      const opened = `${f(125 - determiner.length - 16)} (${determiner} entry points`;
      assert.equal(derive(`${opened} with ${LONG}`), `${opened}).`, `(${determiner} counts too, and the bracket is closed`);
    }
    for (const shown of ['""the', "''the", 'the""', 'the,"', '"the",', '..the', 'the..']) {
      const head = `${f(110)} ${shown} entry points`;
      assert.equal(derive(`${head} with ${LONG}`), `${head}.`, `${shown} is the determiner with its marks taken off`);
    }
    // A word that only contains a determiner (a digit or an inner mark in it) is no determiner.
    for (const shown of ["it's", 'th.e', '2the', 'the2', '1one', 'one1']) assert.throws(() => derive(`${f(110)} ${shown} entry points with ${LONG}`), NONE, shown);
    // A closed bracket needs no noun phrase: the kept text ends with the bracket.
    assert.equal(derive(`${f(110)} sturdy (entry) with ${LONG}`), `${f(110)} sturdy (entry).`);
    assert.equal(derive(`${f(110)} sturdy [entry] with ${LONG}`), `${f(110)} sturdy [entry].`);
    assert.throws(() => derive(`${f(110)} sturdy entry) with ${LONG}`.replace(') with', ' with')), NONE);
  });

  it('a cut never ends on a participle, a gerund or an adverb that waits for the word after it', () => {
    for (const end of ['ed', 'ing', 'ly']) {
      for (const next of ['and', 'with']) assert.throws(() => derive(`${f(110)} the entry point${end} ${next} ${LONG}`), NONE, `point${end} before ${next}`);
      assert.equal(derive(`${f(110)} the entry point${end}s and ${LONG}`), `${f(110)} the entry point${end}s.`, `point${end}s is a noun`);
      assert.equal(derive(`${f(110)} the entry pointed, ${LONG}`), `${f(110)} the entry pointed.`, 'a clause cut has no such check');
    }
    // The ending is the end of the last word only.
    assert.equal(derive(`${f(110)} gate recording check and ${LONG}`), `${f(110)} gate recording check.`);
    assert.equal(derive(`${f(110)} gate lyric check and ${LONG}`), `${f(110)} gate lyric check.`);
    assert.equal(derive(`${f(110)} gate edit check and ${LONG}`), `${f(110)} gate edit check.`);
    assert.equal(derive(`${f(110)} gate ingot check and ${LONG}`), `${f(110)} gate ingot check.`);
  });

  it('sentences end at a full stop, "!" or "?" and white space before a capital, a digit, a bracket, a quote or a backtick, and nowhere else', () => {
    // The first sentence alone holds 120 characters: when the text splits there the description is that sentence, otherwise the text runs on past 160 and has no cut.
    for (const mark of ['.', '!', '?']) {
      const first = `${f(124)}${mark}`;
      for (const [start, end] of [['A', ''], ['Ö', ''], ['İ', ''], ['1', ''], ['"', '"'], ["'", "'"], ['`', '`'], ['(', ')'], ['[', ']']]) {
        assert.equal(derive(`${first} ${start}${f(60)}${end}.`), first, `a sentence ends at "${mark} ${start}"`);
      }
      for (const start of ['a', 'ö', '-', '*', '{', '<']) assert.throws(() => derive(`${first} ${start}${f(60)}.`), NONE, `no end at "${mark} ${start}"`);
    }
    // White space of any kind and amount is one space; the text is trimmed.
    assert.equal(derive(`  ${f(60)}.\n\n  ${f(40)}.\t${f(30)}.  `), `${f(60)}. ${f(40)}. ${f(30)}.`);
    assert.equal(derive(`${f(60)}. ${f(59)}`), `${f(60)}. ${f(59)}.`, 'a last sentence with no mark is closed with a full stop');
    // No space after the mark: no end (a version number, an address), also before a capital or a digit.
    for (const glued of ['.A1', '.1', '!Ö', '?"']) assert.equal(derive(`${f(121)}${glued}${f(30)}.`), `${f(121)}${glued}${f(30)}.`, `no end at "${glued}"`);
    // A mark inside a backtick span ends nothing; after the span it does again.
    assert.equal(derive(`Run \`${f(116)}. B${f(10)}\` ${f(10)}.`), `Run \`${f(116)}. B${f(10)}\` ${f(10)}.`);
    assert.equal(derive(`${f(60)} \`${f(60)}. B${f(10)}\` ${f(10)}. ${capped(30)}`), `${f(60)} \`${f(60)}. B${f(10)}\` ${f(10)}.`);
    assert.equal(derive(`${f(100)}. ${f(30)} \`a. B\` ${f(10)}. ${capped(30)}`), `${f(100)}. ${f(30)} \`a. B\` ${f(10)}.`);
    assert.equal(derive(`\`${f(118)}. B${f(10)}\` ${f(10)}.`), `\`${f(118)}. B${f(10)}\` ${f(10)}.`, 'a text that opens with a span');
    // An empty or blank text between the others adds no sentence and no space.
    assert.equal(derive(sentence(119), '', sentence(30)), `${sentence(119)} ${sentence(30)}`);
    assert.equal(derive(sentence(119), '   ', sentence(30)), `${sentence(119)} ${sentence(30)}`);
    assert.equal(derive('', sentence(130)), sentence(130));
  });

  it('whole sentences are taken while the text stays within 160 characters and stops at 120', () => {
    assert.equal(derive(sentence(90), sentence(69)), `${sentence(90)} ${sentence(69)}`, '160 characters in all');
    assert.throws(() => derive(sentence(90), sentence(70)), NONE, '161 characters in all, and no cut in range');
    assert.equal(derive(sentence(120), sentence(30)), sentence(120), 'the text stops as soon as it holds 120');
    assert.equal(derive(sentence(119), sentence(30)), `${sentence(119)} ${sentence(30)}`, '119 is not enough');
    assert.equal(derive(sentence(160)), sentence(160));
    assert.throws(() => derive(sentence(161)), NONE);
    // The closing full stop counts: 160 characters with no mark close to 161 and are no description; 159 close to 160.
    assert.equal(derive(f(159)), `${f(159)}.`);
    assert.equal(derive(f(158)), `${f(158)}.`);
    assert.throws(() => derive(f(160)), NONE);
    assert.equal(derive(f(120)), `${f(120)}.`);
    assert.throws(() => derive(f(119)), NONE);
    // The mark that closes the text is a full stop, "!" or "?"; anything else after it stays, and a clause mark, a dash or an open bracket at the end is replaced.
    for (const mark of ['.', '!', '?']) assert.equal(derive(`${f(130)}${mark}`), `${f(130)}${mark}`, `"${mark}" closes the text`);
    for (const tail of [',', ';', ':', ' -', ' —', ' –', '-', '—', '–', '(', '[', ' (', ' [', ', ', ' ,', ',,', ';:']) assert.equal(derive(`${f(130)}${tail}`), `${f(130)}.`, `${JSON.stringify(tail)} is replaced by a full stop`);
    assert.equal(derive(`${f(130)}..`), `${f(130)}..`);
    assert.equal(derive(`${f(130)},!`), `${f(130)},!`);
    assert.equal(derive(`${f(70)}.`, `${f(60)}${','}`), `${f(70)}. ${f(60)}.`);
    assert.equal(derive(`${f(60)}:${f(70)}`), `${f(60)}:${f(70)}.`, 'a mark inside the text stays');
  });

  it('a long sentence is cut at a clause mark, a spaced dash or the space before a bracket, never inside a backtick span', () => {
    for (const mark of [',', ';', ':']) {
      assert.equal(derive(`${f(130)}${mark} ${f(50)}`), `${f(130)}.`, `a "${mark}" ends the text`);
      assert.throws(() => derive(`${f(130)}${mark}${f(50)}`), NONE, `a "${mark}" with no space after it is no cut`);
      assert.equal(derive(`${f(125)}${mark} ${f(15)} and ${LONG}`), `${f(125)}.`, `a clause cut outranks a longer cut before "and" (${mark})`);
      assert.equal(derive(`${f(100)}${mark} ${f(20)}${mark} ${f(50)}`), `${f(100)}${mark} ${f(20)}.`, 'the longest of two clause cuts wins');
    }
    for (const dash of ['-', '—', '–']) {
      assert.equal(derive(`${f(130)} ${dash} ${f(50)}`), `${f(130)}.`, `a spaced "${dash}" ends the text`);
      for (const glued of [`${f(130)} ${dash}${f(50)}`, `${f(130)}${dash} ${f(50)}`, `${f(130)}${dash}${f(50)}`]) assert.throws(() => derive(glued), NONE, `"${dash}" with no space on one side is no cut`);
      assert.equal(derive(`${f(60)} (${f(40)} ${dash} ${f(40)} and ${LONG}`), `${f(60)} (${f(40)} ${dash} ${f(40)}).`, 'a dash inside a bracket closes the bracket');
    }
    // The space before a bracket is a cut of its own, whatever the bracket holds.
    assert.equal(derive(`${f(125)} (${f(30)}) ${f(30)}`), `${f(125)}.`);
    assert.equal(derive(`${f(125)} [${f(50)}]`), `${f(125)}.`);
    // A bracket that is open at the cut is closed after it; a closed bracket needs nothing.
    assert.equal(derive(`${f(60)} (${f(60)}, ${f(50)}`), `${f(60)} (${f(60)}).`);
    assert.equal(derive(`${f(60)} [${f(60)}, ${f(50)}`), `${f(60)} [${f(60)}].`);
    assert.equal(derive(`${f(60)} (${f(30)}) ${f(40)}, ${f(50)}`), `${f(60)} (${f(30)}) ${f(40)}.`);
    assert.equal(derive(`${f(60)} [${f(30)}] ${f(40)}, ${f(50)}`), `${f(60)} [${f(30)}] ${f(40)}.`);
    // Brackets nest, close in the order they were opened last-first, and a closing mark that matches nothing is ignored.
    assert.equal(derive(`${f(35)} (${f(45)} [${f(44)}, ${f(70)}`), `${f(35)} (${f(45)} [${f(44)}]).`);
    assert.equal(derive(`${f(35)} (${f(45)} [${f(45)}, ${f(70)}`), `${f(35)} (${f(45)} [${f(45)}]).`);
    assert.equal(derive(`${f(35)} (${f(45)} [${f(46)}, ${f(70)}`), `${f(35)} (${f(45)} [${f(46)}]).`);
    assert.equal(derive(`${f(35)} [${f(45)} (${f(44)}, ${f(70)}`), `${f(35)} [${f(45)} (${f(44)})].`);
    assert.equal(derive(`${f(35)} [${f(45)} (${f(45)}, ${f(70)}`), `${f(35)} [${f(45)} (${f(45)})].`);
    assert.equal(derive(`${f(35)} [${f(45)} (${f(46)}, ${f(70)}`), `${f(35)} [${f(45)} (${f(46)})].`);
    assert.equal(derive(`${f(35)} (${f(30)} [${f(15)}] ${f(35)}, ${f(70)}`), `${f(35)} (${f(30)} [${f(15)}] ${f(35)}).`);
    assert.equal(derive(`${f(35)} [${f(30)} (${f(15)}) ${f(35)}, ${f(70)}`), `${f(35)} [${f(30)} (${f(15)}) ${f(35)}].`);
    assert.equal(derive(`${f(35)} (${f(45)} [${f(45)} and ${f(70)}`), `${f(35)} (${f(45)} [${f(45)}]).`, 'a cut before "and" inside two brackets closes both');
    assert.equal(derive(`${f(35)} (${f(45)} [${f(45)} - ${f(70)}`), `${f(35)} (${f(45)} [${f(45)}]).`);
    assert.equal(derive(`${f(60)} ) ${f(60)}, ${f(60)}`), `${f(60)} ) ${f(60)}.`, 'a closing bracket with no opening one is ignored');
    // A cut inside a backtick span is never made, and a bracket mark inside a span opens or closes nothing.
    for (const inside of [`${f(30)}, ${f(30)}`, `${f(30)} and ${f(30)}`, `${f(30)} - ${f(30)}`, `${f(30)} (${f(30)}`]) assert.throws(() => derive(`${f(60)} \`${inside}\` ${LONG}`), NONE, inside);
    assert.throws(() => derive(`${f(60)} \`${f(30)}, ${f(30)} ${LONG}`), NONE, 'an unclosed span covers the rest');
    assert.equal(derive(`${f(60)} (${f(30)} \`)${f(30)}\` ${f(10)}, ${LONG}`), `${f(60)} (${f(30)} \`)${f(30)}\` ${f(10)}).`);
    assert.equal(derive(`Run \`${f(110)}, ${f(8)}\` ${f(10)}, ${f(60)}`), `Run \`${f(110)}, ${f(8)}\` ${f(10)}.`);
    assert.equal(derive(`\`${f(30)}, x\` ${f(30)} \`${f(30)} y\` ${f(30)}, ${f(60)}`), `\`${f(30)}, x\` ${f(30)} \`${f(30)} y\` ${f(30)}.`);
    // Marks beside a bracket or a dash that sit inside a cut head are dropped from its end.
    assert.equal(derive(`${f(118)} ( and ${LONG}`), `${f(118)}).`);
    assert.equal(derive(`${f(118)} [ and ${LONG}`), `${f(118)}].`);
    assert.throws(() => derive(`${f(118)},, and ${LONG}`), NONE);
    // The marks at the end of a cut head are dropped before the text is counted: a head of 118 characters and a mark makes 119, one short, in every form of the mark.
    for (const tail of [',', ';', ':', '-', '—', '–', ',,', ' -', ' —', ' –']) {
      assert.throws(() => derive(`${f(118)}${tail} and ${LONG}`), NONE, `${JSON.stringify(tail)} after 118 characters`);
      assert.equal(derive(`${f(119)}${tail} and ${LONG}`), `${f(119)}.`, `${JSON.stringify(tail)} after 119 characters`);
    }
    assert.equal(derive(`${f(118)}( and ${LONG}`), `${f(118)}).`);
    assert.equal(derive(`${f(118)}[ and ${LONG}`), `${f(118)}].`);
  });

  it('the cut kept is the highest ranked and then the longest: a clause outside a bracket, a clause inside, a word outside, a word inside', () => {
    // clause outside a bracket (122) beats a longer clause inside a bracket (156)
    assert.equal(derive(`${f(121)}, (${f(30)}, ${LONG}`), `${f(121)}.`);
    assert.equal(derive(`${f(121)}, [${f(30)}, ${LONG}`), `${f(121)}.`);
    // a clause inside a bracket (125) beats a longer word cut outside (153)
    assert.equal(derive(`${f(60)} (${f(60)}, ${f(5)}) ${f(20)} and ${LONG}`), `${f(60)} (${f(60)}).`);
    assert.equal(derive(`${f(60)} [${f(60)}, ${f(5)}] ${f(20)} and ${LONG}`), `${f(60)} [${f(60)}].`);
    // a word cut outside a bracket (122) beats a longer word cut inside one (154)
    assert.equal(derive(`${f(121)} and (${f(25)} and ${LONG}`), `${f(121)}.`);
    assert.equal(derive(`${f(121)} and [${f(25)} and ${LONG}`), `${f(121)}.`);
    // a clause cut beats a longer word cut, whether the clause cut is inside a bracket or not
    assert.equal(derive(`${f(121)}, ${f(30)} and ${LONG}`), `${f(121)}.`);
    assert.equal(derive(`${f(60)} (${f(60)}, ${f(25)} and ${LONG}`), `${f(60)} (${f(60)}).`);
    // among cuts of one rank the longest wins
    assert.equal(derive(`${f(125)}, ${f(5)}, ${f(5)}, ${LONG}`), `${f(125)}, ${f(5)}, ${f(5)}.`);
    assert.equal(derive(`${f(125)} and ${f(5)} and ${f(5)} and ${LONG}`), `${f(125)} and ${f(5)} and ${f(5)}.`);
    assert.equal(derive(`${f(120)}, ${f(10)}; ${f(5)}: ${LONG}`), `${f(120)}, ${f(10)}; ${f(5)}.`);
    // the text of a cut is 120 to 160 characters with the full stop and any closing bracket, counting the sentences before it
    assert.equal(derive(`${f(119)}, ${LONG}`), `${f(119)}.`);
    assert.throws(() => derive(`${f(118)}, ${LONG}`), NONE);
    assert.equal(derive(`${f(159)}, ${LONG}`), `${f(159)}.`);
    assert.throws(() => derive(`${f(160)}, ${LONG}`), NONE);
    assert.equal(derive(`${f(119)} and ${LONG}`), `${f(119)}.`);
    assert.throws(() => derive(`${f(118)} and ${LONG}`), NONE);
    assert.equal(derive(`${f(159)} and ${LONG}`), `${f(159)}.`);
    assert.throws(() => derive(`${f(160)} and ${LONG}`), NONE);
    assert.equal(derive(`${f(60)}. ${f(57)}, ${LONG}`), `${f(60)}. ${f(57)}.`);
    assert.throws(() => derive(`${f(60)}. ${f(56)}, ${LONG}`), NONE);
    assert.equal(derive(`${f(60)}. ${f(97)}, ${LONG}`), `${f(60)}. ${f(97)}.`);
    assert.throws(() => derive(`${f(60)}. ${f(98)}, ${LONG}`), NONE);
    assert.equal(derive(`${f(30)}.`, `${f(40)}.`, `${f(60)}, ${LONG}`), `${f(30)}. ${f(40)}. ${f(60)}.`);
  });
});

describe('json-ld and head', () => {
  it('websiteJsonLd names the brand of the page language', () => {
    for (const [lang, path, expected] of [['en', '/', EN_BRAND], ['tr', '/tr/', TR_BRAND]]) {
      const text = websiteJsonLd(path, lang);
      assert.ok(text.startsWith('{') && text.endsWith('}'), `a JSON object for ${path}, got "${text}"`);
      const parsed = JSON.parse(text);
      assert.equal(parsed['@context'], 'https://schema.org');
      assert.equal(parsed['@type'], 'WebSite');
      assert.equal(parsed.name, expected);
      assert.equal(parsed.url, `https://proofline.technology${path}`);
      assert.deepEqual(Object.keys(parsed), ['@context', '@type', 'name', 'url'], 'fixed key order');
    }
  });

  it('websiteJsonLd escapes every less-than sign so the block cannot close its script element', () => {
    const text = websiteJsonLd('/<x>/', 'en');
    assert.ok(text.startsWith('{') && text.endsWith('}'), `a JSON object, got "${text}"`);
    assert.ok(!text.includes('<'));
    assert.equal(JSON.parse(text).url, 'https://proofline.technology/<x>/');
  });

  it('buildHead returns every social value for home, site and docs pages', () => {
    const description = textOf(140);
    const homeCard = { kind: 'home', lang: 'en', page: '/', muted: 'A script blocks', ink: 'a claim with no proof.', alt: 'proofline: A script blocks a claim with no proof.' };
    const home = buildHead({ page: '/', lang: 'en', title: { kind: 'home' }, description, card: homeCard, canonical: 'https://proofline.technology/', paired: true });
    assert.deepEqual({ ...home, jsonLd: undefined }, {
      title: EN_BRAND, description, ogTitle: EN_BRAND, ogUrl: 'https://proofline.technology/', ogType: 'website', ogSiteName: 'proofline', ogLocale: 'en_US', ogLocaleAlternate: 'tr_TR',
      ogImage: 'https://proofline.technology/og/index.png', ogImageWidth: 1200, ogImageHeight: 630, ogImageType: 'image/png', ogImageAlt: homeCard.alt,
      twitterCard: 'summary_large_image', twitterTitle: EN_BRAND, twitterDescription: description, twitterImage: 'https://proofline.technology/og/index.png', twitterImageAlt: homeCard.alt, jsonLd: undefined,
    });
    assert.equal(JSON.parse(home.jsonLd).name, EN_BRAND);

    // A Turkish site page, no canonical (a closed build), no pair: no og:url and no alternate locale; the title element keeps the old form.
    const card = { kind: 'page', lang: 'tr', page: '/tr/x/', section: 'Site', title: 'Başlarken', alt: 'Site: Başlarken' };
    const inner = buildHead({ page: '/tr/x/', lang: 'tr', title: { kind: 'site', text: 'Başlarken' }, description, card, canonical: null, paired: false });
    assert.equal(inner.title, `Başlarken | ${TR_BRAND}`);
    assert.equal(inner.ogTitle, 'Başlarken · proofline');
    assert.equal(inner.twitterTitle, inner.ogTitle);
    assert.equal(inner.ogUrl, null);
    assert.equal(inner.ogLocale, 'tr_TR');
    assert.equal(inner.ogLocaleAlternate, null);
    assert.equal(inner.ogImage, 'https://proofline.technology/og/tr/x/index.png');
    assert.equal(inner.ogImageAlt, 'Site: Başlarken');
    assert.equal(inner.jsonLd, null);

    // Docs pages are articles, English and Turkish; a paired Turkish page names the English locale.
    const guide = { kind: 'page', lang: 'tr', page: '/tr/docs/guides/gunluk-kullanim/', section: 'Kılavuzlar', title: 'Günlük kullanım', alt: 'Kılavuzlar: Günlük kullanım' };
    const tr = buildHead({ page: '/tr/docs/guides/gunluk-kullanim/', lang: 'tr', title: { kind: 'synced', h1: 'Günlük kullanım' }, description, card: guide, canonical: 'https://proofline.technology/tr/docs/guides/gunluk-kullanim/', paired: true });
    assert.equal(tr.ogType, 'article');
    assert.equal(tr.ogLocaleAlternate, 'en_US');
    assert.equal(tr.ogUrl, 'https://proofline.technology/tr/docs/guides/gunluk-kullanim/');
    const docs = buildHead({ page: '/docs/', lang: 'en', title: { kind: 'site', text: 'Documentation' }, description, card: { ...card, lang: 'en', page: '/docs/' }, canonical: null, paired: true });
    assert.equal(docs.ogType, 'article');
    assert.equal(buildHead({ page: '/trust/', lang: 'en', title: { kind: 'site', text: 'Trust' }, description, card: { ...card, lang: 'en', page: '/trust/' }, canonical: null, paired: true }).ogType, 'website');
    // The not-found page has the default image address.
    assert.equal(buildHead({ page: '/404.html', lang: 'en', title: { kind: 'site', text: 'Page not found' }, description, card: homeCard, canonical: null, paired: false }).ogImage, 'https://proofline.technology/og-default.png');
    // A description outside the rule fails the build and names the page.
    assert.throws(() => buildHead({ page: '/bad/', lang: 'en', title: { kind: 'site', text: 'Bad' }, description: textOf(119), card, canonical: null, paired: false }), /\/bad\/: description is 119 characters/);
  });

  it('ogImagePath maps a page address to its image and every other key to the default image', () => {
    assert.equal(ogImagePath('/'), '/og/index.png');
    assert.equal(ogImagePath('/tr/'), '/og/tr/index.png');
    assert.equal(ogImagePath('/docs/'), '/og/docs/index.png');
    assert.equal(ogImagePath('/tr/docs/guides/gunluk-kullanim/'), '/og/tr/docs/guides/gunluk-kullanim/index.png');
    assert.equal(ogImagePath('/404.html'), OG_DEFAULT_PATH);
    assert.equal(OG_DEFAULT_PATH, '/og-default.png');
  });
});
