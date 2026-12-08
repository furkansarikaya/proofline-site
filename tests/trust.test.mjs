// Node tests for the trust pages in English and Turkish (GH-46: /trust/ and /tr/guven/).
// The `before` hook fetches the pinned documents, builds the real site once into a folder of its own under .cache (never dist/), and builds three copies of the site from fixture roots:
// two whose proof page lacks the case sentence, one trust page each (the build must fail naming that page and the pattern), and one whose proof page has another version, another figures date and a changed
// case sentence (the pages must show what the proof page says). The facts function is also called directly on fixture roots, so every missing fact is proven in turn. Every test only
// reads what the hooks produced, so the per-test budgets measure assertions only. Pin-derived text is compared with what the cached documents hold: the case sentence is cut from the
// cached proof page here by its first and last words, never read from the code under test, and the R-6 sentences are read from docs/design/DESIGN-marketing.md.
import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import YAML from 'yaml';
import { readPinFacts } from '../scripts/lib/pin-facts.mjs';
import { ENV_KEYS } from '../src/lib/indexing.ts';
import { ORIGIN } from '../src/lib/meta.ts';
import { PAIRS, alternates, contentHash, isStale, switcherTarget } from '../src/lib/translations.ts';
import { TEXT_KEYS, readTrustContent, trustFacts } from '../src/lib/trust.ts';
import { makeTempDir, removeTempDirs, sweepStale } from './temp-dirs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
sweepStale();

// ---- the strings of the task, written out here and never read from the code under test ---------------------------------------------------------------------

const PAGES = [['en', 'trust/index.html', '/trust/'], ['tr', 'tr/guven/index.html', '/tr/guven/']];
const PHRASE = {
  en: 'proofline: a deterministic engineering team for Claude Code and Codex',
  tr: 'proofline: Claude Code ve Codex için deterministik bir mühendislik ekibi',
};
const H1 = { en: 'Trust', tr: 'Güven' };
const TITLE = { en: `Trust | ${PHRASE.en}`, tr: `Güven | ${PHRASE.tr}` };
const CONTENT_FILE = { en: 'src/content/pages/en/trust.md', tr: 'src/content/pages/tr/guven.md' };
const CASE_START = 'The result is stated as a tripwire for honest mistakes';
const CASE_END = '(branch protection and the git pre-push hook).';
const PROOF_PAGE = '/docs/proof/';
const LIMITS_PAGE = '/docs/limits/';
const DNP_ID = 'what-this-does-not-prove';
const SITE_REPO = 'https://github.com/furkansarikaya/proofline-site';
const REPO = 'https://github.com/furkansarikaya/proofline';
const VERSION_SENTENCE = {
  en: (version, date) => `The figures on the proof page are from proofline ${version}, taken on ${date}.`,
  tr: (version, date) => `Proof sayfasındaki rakamlar proofline ${version} sürümünden, ${date} tarihinde alındı.`,
};
const CASE_INTRO = { en: 'From the proof page, quoted as written:', tr: 'Aşağıdaki alıntı, İngilizce kaynaktan, proof sayfasından olduğu gibi alınmıştır:' };
const MORE = {
  en: ['Proof page', 'What this does not prove', 'Limits page'],
  tr: ['Proof sayfası (İngilizce)', 'Proof sayfasında bunun neyi göstermediği (İngilizce)', 'Limits sayfası (İngilizce)'],
};
const FIXTURE_FILES = { readme: 'tests/fixtures/launch/README.pin.md', workflow: 'tests/fixtures/pin-facts/docs/concepts/workflow.md', proof: 'tests/fixtures/trust/proof.md' };
const FIXTURE_COMMIT = '0123456789abcdef0123456789abcdef01234567';
const FIXTURE_VERSION = '0.0.171';
const FIXTURE_DATE = '2026-11-19';
const CHANGED_CASE = 'The result is stated as a tripwire for honest mistakes, and this sentence was changed for the test (branch protection and the git pre-push hook).';

const squash = (text) => text.replace(/\s+/g, ' ').trim();
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const lower = (text) => text.toLocaleLowerCase('tr');

/** The frontmatter of a content file as the page imports it. */
function frontmatterOf(lang) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(read(CONTENT_FILE[lang]));
  assert.ok(match, `${CONTENT_FILE[lang]} starts with a frontmatter block`);
  return YAML.parse(match[1]);
}

/** The two R-6 sentences of the marketing design document, as written there. */
function limitsSentences() {
  const text = read('docs/design/DESIGN-marketing.md');
  const at = text.indexOf('## Limits and trust statement (R-6)');
  assert.ok(at !== -1, 'the design document has the R-6 section');
  const section = text.slice(at);
  const en = /^- English: "(.*)"$/m.exec(section);
  const tr = /^- Turkish: "(.*)"$/m.exec(section);
  assert.ok(en && tr, 'the R-6 section holds both sentences');
  return { en: en[1], tr: tr[1] };
}

/** The case sentence cut from the text of a proof page by its first and last words. */
function caseSentenceOf(proofText) {
  const text = squash(proofText);
  const start = text.indexOf(CASE_START);
  assert.ok(start !== -1, 'the proof page holds the start of the case sentence');
  const end = text.indexOf(CASE_END, start);
  assert.ok(end !== -1, 'the proof page holds the end of the case sentence');
  return text.slice(start, end + CASE_END.length);
}

/**
 * A repository root holding sync/pin.json and the cached documents from the fixtures. `proof` is the text of the proof page; `readmeWithout` drops every README line that holds the text.
 */
function fixtureRoot({ proof = read(FIXTURE_FILES.proof), readmeWithout = null } = {}) {
  const dir = makeTempDir('proofline-site-trust-');
  const cache = join(dir, '.cache', 'sync', FIXTURE_COMMIT);
  for (const [key, rel] of [['readme', 'README.md'], ['proof', 'docs/proof.md'], ['workflow', 'docs/concepts/workflow.md']]) {
    mkdirSync(dirname(join(cache, rel)), { recursive: true });
    let text = key === 'proof' ? proof : read(FIXTURE_FILES[key]);
    if (key === 'readme' && readmeWithout !== null) text = text.split('\n').filter((line) => !line.includes(readmeWithout)).join('\n');
    writeFileSync(join(cache, rel), text);
  }
  mkdirSync(join(dir, 'sync'), { recursive: true });
  writeFileSync(join(dir, 'sync', 'pin.json'), JSON.stringify({ commit: FIXTURE_COMMIT, tag: null }));
  return dir;
}

/** A fixture root that is also a copy of the site, so `astro build` can run in it. `drop` lists repository-relative files removed from the copy; `english` is the text that replaces the copied English trust content file. */
function buildableRoot({ drop = [], english = null, ...options } = {}) {
  const dir = fixtureRoot(options);
  for (const name of ['src', 'public', 'scripts']) cpSync(join(root, name), join(dir, name), { recursive: true });
  for (const rel of drop) rmSync(join(dir, rel));
  if (english !== null) writeFileSync(join(dir, CONTENT_FILE.en), english);
  for (const name of ['astro.config.mjs', 'package.json']) cpSync(join(root, name), join(dir, name));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
  return dir;
}

/** The environment of an indexable build: the inherited one without the indexing variables, VERCEL_ENV=production. */
function productionEnv() {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  env.VERCEL_ENV = 'production';
  return env;
}

/** `astro build` in `cwd` into `outDir`; the status and the whole output. */
function astroBuild(cwd, outDir) {
  const r = spawnSync(process.execPath, [join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build', '--outDir', outDir], { cwd, encoding: 'utf8', env: productionEnv(), timeout: 120000 });
  return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

// ---- hooks ----------------------------------------------------------------------------------------------------------------------------------------------

const built = { parent: '', outDir: '', status: -1, output: '' };
let realFacts;
let realProof;
const pages = {};
const fixtureBuilds = {};

/** The parsed pages of a build output folder, by language; a page that was not built is left out and reported by the test that needs it. */
function pagesOf(outDir) {
  const found = {};
  for (const [lang, rel] of PAGES) {
    const file = join(outDir, rel);
    if (existsSync(file)) found[lang] = load(readFileSync(file, 'utf8'));
  }
  return found;
}

before(async () => {
  const fetched = spawnSync(process.execPath, [join(root, 'scripts', 'sync.mjs'), 'fetch'], { cwd: root, encoding: 'utf8', timeout: 120000 });
  assert.equal(fetched.status, 0, `the fetch of the pinned documents exits 0: ${(fetched.stdout ?? '') + (fetched.stderr ?? '')}`.slice(-400));
  realFacts = readPinFacts(join(root, 'sync', 'pin.json'), join(root, '.cache', 'sync'));
  realProof = readFileSync(join(root, '.cache', 'sync', realFacts.commit, 'docs', 'proof.md'), 'utf8');

  mkdirSync(join(root, '.cache'), { recursive: true });
  built.parent = mkdtempSync(join(root, '.cache', 'proofline-trust-'));
  built.outDir = join(built.parent, 'dist');
  const r = astroBuild(root, built.outDir);
  built.status = r.status;
  built.output = r.output;
  if (built.status === 0) Object.assign(pages, pagesOf(built.outDir));

  // Builds of the site from fixture roots: two whose proof page lacks the case sentence (one trust page each), one with another version, another figures date and a changed sentence.
  const fixtureProof = read(FIXTURE_FILES.proof);
  assert.ok(caseSentenceOf(fixtureProof).length > 0, 'the fixture proof page holds the case sentence');
  const lacking = fixtureProof.replace(CASE_START, 'The result is stated otherwise');
  const changed = fixtureProof.replace(caseSentenceOf(fixtureProof), CHANGED_CASE);
  // Each failing build holds one trust page only, so the message that names the other page cannot come from it. The changed build also changes the English content file after the Turkish
  // page was stamped (src/lib/trust.ts reads the frontmatter only, so no page changes; the hash does), so the build prints the stale warning and still exits 0.
  const builds = [
    ['noCaseEn', { proof: lacking, drop: ['src/pages/tr/guven/index.astro'] }],
    ['noCaseTr', { proof: lacking, drop: ['src/pages/trust/index.astro'] }],
    ['changed', { proof: changed, english: `${read(CONTENT_FILE.en)}\nA changed line.\n` }],
  ];
  for (const [name, options] of builds) {
    const dir = buildableRoot(options);
    fixtureBuilds[name] = { dir, outDir: join(dir, 'dist'), ...astroBuild(dir, join(dir, 'dist')) };
  }
}, { timeout: 400000 });

after(() => {
  if (built.parent !== '') rmSync(built.parent, { recursive: true, force: true });
  removeTempDirs();
});

/** A built page of the language, failing the test when the build did not produce it. */
function page(lang) {
  assert.equal(built.status, 0, `the private build exits 0: ${built.output.slice(-400)}`);
  assert.ok(pages[lang], `${lang} page is built`);
  return pages[lang];
}

/** The page of the language from the fixture build `name`. */
function fixturePage(name, lang) {
  const build = fixtureBuilds[name];
  assert.equal(build.status, 0, `the ${name} fixture build exits 0: ${build.output.slice(-400)}`);
  const found = pagesOf(build.outDir);
  assert.ok(found[lang], `${name} ${lang}: the page is built`);
  return found[lang];
}

const mainText = ($) => squash($('main').text());

// ---- the tests ------------------------------------------------------------------------------------------------------------------------------------------

it('trust: both trust pages carry language, one h1, a clean title and no evidence word in titles or headings', () => {
  assert.equal(PAGES[0][2], '/trust/');
  for (const [lang, , address] of PAGES) {
    const $ = page(lang);
    assert.equal($('html').attr('lang'), lang, `${address}: the language attribute`);
    assert.equal($('h1').length, 1, `${address}: one H1`);
    assert.equal($('main h1').length, 1, `${address}: the H1 is in main`);
    assert.equal(squash($('h1').text()), H1[lang], `${address}: the H1 text`);
    assert.equal($('title').text(), TITLE[lang], `${address}: the title is the page title and the suffix`);
    assert.equal($('meta[property="og:title"]').attr('content'), `${TITLE[lang].split(' | ')[0]} · proofline`, `${address}: og:title is the page title and the name`);
    for (const text of [$('title').text(), $('meta[property="og:title"]').attr('content'), ...$('h1, h2, h3, h4, h5, h6').toArray().map((el) => $(el).text())]) {
      assert.doesNotMatch(lower(text), /evidence|kan[ıi]t/, `${address}: "${squash(text)}" does not hold the evidence word`);
    }
    assert.ok($('main h2').length >= 3, `${address}: the page has its h2 parts`);
    // The quoted case, the product names and the links to the English-only pages are the only places of lang="en": no span marked lang="en" sits inside the prose of either page.
    assert.equal($('main span[lang="en"]').length, 0, `${address}: no span marked lang="en" sits inside the prose`);
    for (const el of $('main [lang="en"]').toArray()) {
      const href = $(el).attr('href') ?? '';
      const allowed = el.tagName === 'blockquote' || (el.tagName === 'a' && [PROOF_PAGE, LIMITS_PAGE].includes(href.split('#')[0]));
      assert.ok(allowed, `${address}: lang="en" on <${el.tagName}${href ? ` href="${href}"` : ''}> is neither the quote nor a link to an English-only page`);
    }
    // The links to English-only pages carry hreflang="en" on both pages; the quoted case is marked lang="en" on both pages.
    assert.equal($('blockquote').attr('lang'), 'en', `${address}: the quoted case is marked lang="en"`);
    for (const href of [PROOF_PAGE, LIMITS_PAGE, `${PROOF_PAGE}#${DNP_ID}`]) {
      const links = $(`main a[href="${href}"]`);
      assert.ok(links.length > 0, `${address}: a link to ${href}`);
      links.each((_, el) => assert.equal($(el).attr('hreflang'), 'en', `${address}: the link to ${href} carries hreflang="en"`));
    }
  }
});

it('trust: the menu leads to both trust pages and the pair is wired', () => {
  assert.deepEqual(PAIRS.find((pair) => pair.en === '/trust/'), { en: '/trust/', tr: '/tr/guven/' }, 'the pair is registered');
  assert.deepEqual(Object.keys(PAIRS.find((pair) => pair.en === '/trust/')), ['en', 'tr']);
  const expected = [
    { hreflang: 'en', href: `${ORIGIN}/trust/` },
    { hreflang: 'tr', href: `${ORIGIN}/tr/guven/` },
    { hreflang: 'x-default', href: `${ORIGIN}/trust/` },
  ];
  const alternatesOf = ($) => $('link[rel="alternate"][hreflang]').toArray().map((el) => ({ hreflang: $(el).attr('hreflang'), href: $(el).attr('href') }));
  for (const [lang, , address] of PAGES) {
    assert.deepEqual(alternatesOf(page(lang)), expected, `${address}: the alternates`);
    assert.deepEqual(alternates(address), expected, `${address}: the translation index gives the same`);
  }
  assert.deepEqual(switcherTarget('/trust/'), { href: '/tr/guven/', lang: 'tr', translated: true });
  assert.deepEqual(switcherTarget('/tr/guven/'), { href: '/trust/', lang: 'en', translated: true });
  assert.equal(page('en')('a#b-lang').attr('href'), '/tr/guven/', 'the English page leads to the Turkish page');
  assert.equal(page('tr')('a#b-lang').attr('href'), '/trust/', 'the Turkish page leads back');

  // The menu of every kind of page lists the entry after Docs; the page itself marks it as the current page.
  const menuOf = (file) => {
    const $ = load(readFileSync(join(built.outDir, file), 'utf8'));
    return $('header nav a').toArray().map((el) => ({ href: $(el).attr('href'), label: squash($(el).text()), current: $(el).attr('aria-current') }));
  };
  for (const [file, lang, docs, label, address] of [['index.html', 'en', '/docs/', 'Trust', '/trust/'], ['tr/index.html', 'tr', '/tr/docs/', 'Güven', '/tr/guven/']]) {
    assert.equal(built.status, 0, 'the private build exits 0');
    const menu = menuOf(file);
    const at = menu.findIndex((entry) => entry.href === address);
    assert.ok(at > 0, `${lang} home: the menu lists ${address}`);
    assert.equal(menu[at].label, label, `${lang} home: the menu label`);
    assert.equal(menu[at - 1].href, docs, `${lang} home: the entry follows Docs`);
  }
  for (const [lang, , address] of PAGES) {
    const current = page(lang)('header nav a[aria-current="page"]');
    assert.equal(current.length, 1, `${address}: one current menu entry`);
    assert.equal(current.attr('href'), address, `${address}: it is the page itself`);
  }
  const sitemap = readFileSync(join(built.outDir, 'sitemap.xml'), 'utf8');
  for (const address of ['/trust/', '/tr/guven/']) assert.ok(sitemap.includes(`<loc>${ORIGIN}${address}</loc>`), `the sitemap lists ${address}`);

  // The Turkish file records the hash of the English file.
  const stamp = frontmatterOf('tr').translatedFrom;
  assert.equal(stamp.page, CONTENT_FILE.en, 'the stamp names the English file');
  assert.equal(stamp.hash, contentHash(read(CONTENT_FILE.en)), 'the stamp is the hash of the English file');
  assert.equal(isStale({ kind: 'site', translatedFrom: stamp }, { root }), false, 'the Turkish page is not stale');
  assert.equal(frontmatterOf('en').translatedFrom, undefined, 'the English file carries no stamp');
});

it('trust: the quoted case comes before the first evidence word and a missing or changed sentence is handled', () => {
  const sentence = caseSentenceOf(realProof);
  assert.doesNotMatch(sentence, /evidence/i, 'the case sentence holds no evidence word');
  for (const [lang, , address] of PAGES) {
    const $ = page(lang);
    const quote = $('blockquote');
    assert.equal(quote.length, 1, `${address}: one quote`);
    assert.equal(quote.attr('lang'), 'en', `${address}: the quote is marked lang="en"`);
    assert.equal(squash(quote.text()), sentence, `${address}: the sentence is shown unedited`);
    assert.equal(quote.closest('figure').length, 1, `${address}: the quote sits in a figure`);
    const source = quote.closest('figure').find('figcaption a');
    assert.equal(source.length, 1, `${address}: the figcaption holds the source link`);
    assert.equal(source.attr('href'), PROOF_PAGE, `${address}: the source link leads to the proof page`);
    // The case is before the first use of the word, in document order of the main part.
    const text = lower(mainText($));
    const quoteAt = text.indexOf(lower(sentence));
    assert.ok(quoteAt !== -1, `${address}: the sentence is in the main text`);
    const word = lang === 'en' ? /evidence/ : /kan[ıi]t/;
    const first = text.search(word);
    assert.ok(first === -1 || first >= quoteAt, `${address}: the first evidence word (${first}) is not before the case (${quoteAt})`);
  }
  // The Turkish line before the quote says it is taken as written from the English source.
  const intro = page('tr')('.trust-case-intro');
  assert.equal(squash(intro.text()), CASE_INTRO.tr, 'the Turkish intro line');
  assert.equal(intro.find('[lang]').length, 0, 'the Turkish line holds no element marked with a language: the word proof stays inside the Turkish prose');
  assert.equal(squash(page('en')('.trust-case-intro').text()), CASE_INTRO.en, 'the English intro line');
  assert.equal(intro.nextAll('figure').length, 1, 'the intro line is before the figure');

  // A proof page without the sentence: the facts function names the page and the pattern; the build fails with the same words.
  const lacking = read(FIXTURE_FILES.proof).replace(CASE_START, 'The result is stated otherwise');
  for (const [, , address] of PAGES) {
    const dir = fixtureRoot({ proof: lacking });
    assert.throws(() => trustFacts(address, dir), (error) => {
      assert.ok(error.message.startsWith(`${address}: case sentence not found in docs/proof.md: `), error.message);
      assert.ok(error.message.includes(CASE_START), 'the message holds the pattern');
      return true;
    });
  }

  // A changed sentence shows the changed text, in both languages.
  const changedDir = fixtureRoot({ proof: read(FIXTURE_FILES.proof).replace(caseSentenceOf(read(FIXTURE_FILES.proof)), CHANGED_CASE) });
  assert.equal(trustFacts('/trust/', changedDir).case_sentence, CHANGED_CASE, 'the facts hold the changed sentence');
  for (const [lang] of PAGES) assert.equal(squash(fixturePage('changed', lang)('blockquote').text()), CHANGED_CASE, `${lang}: the page shows the changed sentence`);
  // The unchanged fixture gives its own sentence.
  assert.equal(trustFacts('/trust/', fixtureRoot()).case_sentence, caseSentenceOf(read(FIXTURE_FILES.proof)), 'the fixture sentence is read by the pattern');
});

it('trust pages: each page names its own address when the case sentence is missing', () => {
  // A site copy that holds one trust page only, over a proof page without the case sentence: the build fails naming that page's address and never the other page's.
  for (const [name, own, other] of [['noCaseEn', '/trust/', '/tr/guven/'], ['noCaseTr', '/tr/guven/', '/trust/']]) {
    const build = fixtureBuilds[name];
    assert.notEqual(build.status, 0, `${own}: the build of a proof page without the sentence fails`);
    assert.ok(build.output.includes(`${own}: case sentence not found in docs/proof.md: `), `${own}: the build output names the page itself: ${build.output.slice(-400)}`);
    assert.ok(!build.output.includes(`${other}: case sentence not found`), `${own}: the build output does not name ${other}`);
    assert.ok(build.output.includes(CASE_START), `${own}: the build output holds the pattern`);
  }
});

it('trust pages: a changed English source warns that the Turkish page is stale', () => {
  const warningsOf = (output) => output.split('\n').filter((line) => line.includes('[proofline] warning:') && line.includes('/tr/guven/')).map((line) => line.trim());
  const changed = fixtureBuilds.changed;
  assert.equal(changed.status, 0, `a stale stamp does not fail the build: ${changed.output.slice(-400)}`);
  assert.deepEqual(warningsOf(changed.output), ['[proofline] warning: /tr/guven/: the English source changed since this translation'], 'the build warns once, naming the Turkish page');
  // control: the real build, whose stamp matches the English file, prints no such line
  assert.equal(built.status, 0, `the private build exits 0: ${built.output.slice(-400)}`);
  assert.deepEqual(warningsOf(built.output), [], 'the real build prints no stale warning');
});

it('trust: the version and figures date come from the pin facts and every missing fact fails naming the page', () => {
  assert.equal(squash(page('en')('.trust-version').text()), VERSION_SENTENCE.en(realFacts.version, realFacts.figures_date), 'the English sentence for the real pin');
  assert.equal(squash(page('tr')('.trust-version').text()), VERSION_SENTENCE.tr(realFacts.version, realFacts.figures_date), 'the Turkish sentence for the real pin');
  for (const [lang] of PAGES) {
    const time = page(lang)('.trust-version time');
    assert.equal(time.length, 1, `${lang}: the date is in one time element`);
    assert.equal(time.attr('datetime'), realFacts.figures_date, `${lang}: the datetime attribute`);
    assert.equal(squash(time.text()), realFacts.figures_date, `${lang}: the date text`);
    // The sentence holds the version and the date once.
    const sentence = squash(page(lang)('.trust-version').text());
    assert.equal(sentence.split(realFacts.version).length, 2, `${lang}: the version appears once`);
  }
  // Another version and another date in the proof page come through to the pages; the content files hold neither value.
  for (const [lang] of PAGES) {
    assert.equal(squash(fixturePage('changed', lang)('.trust-version').text()), VERSION_SENTENCE[lang](FIXTURE_VERSION, FIXTURE_DATE), `${lang}: the sentence for the fixture pin`);
    const text = read(CONTENT_FILE[lang]);
    for (const value of [realFacts.version, realFacts.figures_date, FIXTURE_VERSION, FIXTURE_DATE]) assert.ok(!text.includes(value), `${CONTENT_FILE[lang]} does not hold ${value}`);
  }
  const facts = trustFacts('/trust/', fixtureRoot());
  assert.equal(facts.version, FIXTURE_VERSION);
  assert.equal(facts.figures_date, FIXTURE_DATE);
  assert.equal(facts.does_not_prove_id, DNP_ID);
  assert.equal(facts.commit, FIXTURE_COMMIT);
  // The fragment link exists as an id in the built proof page; both pages link to it.
  const proofPage = load(readFileSync(join(built.outDir, 'docs', 'proof', 'index.html'), 'utf8'));
  assert.equal(proofPage(`[id="${realFacts.does_not_prove_id}"]`).length, 1, 'the built proof page has the does-not-prove id');
  for (const [lang] of PAGES) assert.equal(page(lang)(`main a[href="${PROOF_PAGE}#${realFacts.does_not_prove_id}"]`).length, 1, `${lang}: the link to the fragment`);

  // Every missing fact fails naming the trust page and the pattern.
  const proof = read(FIXTURE_FILES.proof);
  const cases = [
    ['the figures date', { proof: proof.replace('taken on 2026-11-19', 'taken on soon') }, 'Figures\\s+were\\s+taken\\s+on'],
    ['the version', { proof: proof.replace('proofline\n0.0.171', 'proofline\nlatest') }, 'Figures\\s+were\\s+taken\\s+on'],
    ['the does-not-prove heading', { proof: proof.replace('## What this does not prove', '## What this shows') }, 'heading not found: ## What this does not prove'],
    ['the README sentence', { readmeWithout: 'It is not yet proven on real projects.' }, 'It is not yet proven on real projects.'],
  ];
  for (const [name, options, pattern] of cases) {
    for (const [, , address] of PAGES) {
      assert.throws(() => trustFacts(address, fixtureRoot(options)), (error) => {
        assert.ok(error.message.startsWith(`${address}: `), `${name}: the message starts with the page: ${error.message}`);
        assert.ok(error.message.includes(pattern), `${name}: the message holds the pattern: ${error.message}`);
        return true;
      });
    }
  }
});

it('trust: the limits statement is the R-6 sentence and the pages hold no counts', () => {
  const sentences = limitsSentences();
  const readme = `${REPO}/blob/${realFacts.commit}/README.md#status`;
  for (const [lang, , address] of PAGES) {
    const $ = page(lang);
    const limits = $('.trust-limits .home-limits');
    assert.equal(limits.length, 1, `${address}: one limits paragraph under the limits part`);
    assert.equal(squash(limits.text()), sentences[lang], `${address}: the paragraph is the R-6 sentence`);
    const links = limits.find('a').toArray().map((el) => ({ text: squash($(el).text()), href: $(el).attr('href') }));
    assert.deepEqual(links, [{ text: lang === 'en' ? 'site repository' : 'site reposu', href: SITE_REPO }, { text: 'README, Status', href: readme }], `${address}: the two links`);
    // The phrase "not yet proven on real projects" never stands alone.
    assert.doesNotMatch(squash($('main').text()), /not yet proven on real projects/i, `${address}: the short limit phrase is not shown`);
    // The two English pages are linked and exist in the output; the link rows are the contact rows.
    for (const href of [PROOF_PAGE, LIMITS_PAGE]) {
      assert.ok($(`main a[href="${href}"]`).length > 0, `${address}: a link to ${href}`);
      assert.ok(existsSync(join(built.outDir, href, 'index.html')), `${href} is in the output`);
    }
    const rows = $('main .ct-links .ct-row a.ct-link').toArray().map((el) => ({ text: squash($(el).text()), href: $(el).attr('href') }));
    assert.deepEqual(rows, [
      { text: MORE[lang][0], href: PROOF_PAGE },
      { text: MORE[lang][1], href: `${PROOF_PAGE}#${realFacts.does_not_prove_id}` },
      { text: MORE[lang][2], href: LIMITS_PAGE },
    ], `${address}: the three link rows`);
    // No numeral stands next to the words task, pull request or run.
    const text = squash($('main').text());
    assert.doesNotMatch(text, /\d[\d.,]*\s*(tasks?|pull requests?|runs?|task'|pull request'|run')/i, `${address}: no number before the words`);
    assert.doesNotMatch(text, /\b(tasks?|pull requests?|runs?)\s*[:=#]?\s*\d/i, `${address}: no number after the words`);
  }
  // The headings of the Turkish page, in order.
  assert.deepEqual(page('tr')('main h2').toArray().map((el) => squash(page('tr')(el).text())), ['Bir script\'in engellediği iddia', 'Sürüm ve sınırlar', 'Daha fazlası']);
  assert.deepEqual(page('en')('main h2').toArray().map((el) => squash(page('en')(el).text())), ['A claim a script blocked', 'Version and limits', 'Read more']);
});

it('trust: a content file with a missing, empty or blank required key is refused naming the key', () => {
  for (const lang of ['en', 'tr']) {
    const real = frontmatterOf(lang);
    assert.doesNotThrow(() => readTrustContent(real),`${CONTENT_FILE[lang]} passes the check as it is`);
    for (const key of TEXT_KEYS) {
      const path = key.split('.');
      for (const [what, value] of [['missing', undefined], ['empty', ''], ['blank', ' \n\t '], ['not text', 7]]) {
        const copy = structuredClone(real);
        const parent = path.slice(0, -1).reduce((node, step) => node[step], copy);
        if (value === undefined) delete parent[path[path.length - 1]];
        else parent[path[path.length - 1]] = value;
        assert.throws(() => readTrustContent(copy), (error) => error.message === `trust content: missing ${key}`, `${lang}: a ${what} ${key} is refused naming the key`);
      }
    }
    // A whole group that is gone names its first key; a file that is no object at all is refused too.
    const noCase = structuredClone(real);
    delete noCase.case;
    assert.throws(() => readTrustContent(noCase), (error) => error.message === 'trust content: missing case.heading', `${lang}: a missing case group`);
    assert.throws(() => readTrustContent(null), (error) => error.message === 'trust content: missing title', `${lang}: no frontmatter at all`);
  }
});
