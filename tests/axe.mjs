// Browser accessibility check (TASK-001, TASK-060): run only by `npm run test:axe`, never by `node --test` discovery.
// Serves dist/ with scripts/serve-dist.mjs (the headers of vercel.json, including the Content-Security-Policy), drives the Playwright library's Chromium
// and scans each page with axe. The gate pages fail the run on a violation, a status other than 200 or a securitypolicyviolation event; the report-only
// pages print what they hold and never fail on it. ADR 0008 point 5 fixes the tags and the two lists, ADR 0006 point 5 the listener.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { chromium } from 'playwright';
import { startServer } from '../scripts/serve-dist.mjs';
import { makeTempDir, removeTempDirs, sweepStale } from './temp-dirs.mjs';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
const fixtures = join(here, 'fixtures', 'axe');
sweepStale();

// The pages written for the site, both languages: a violation, a status other than 200 or a CSP event on one of them fails the run.
const GATE = ['/', '/tr/', '/get-started/', '/tr/baslarken/', '/claude-code-and-codex/', '/tr/claude-code-ve-codex/', '/contact/', '/tr/iletisim/', '/trust/', '/tr/guven/'];
// Pages whose content the site does not control (synced docs, the skill catalogue): printed, never failing on a violation.
const REPORT_ONLY = ['/docs/guides/daily-use/', '/tr/docs/guides/gunluk-kullanim/', '/docs/', '/tr/docs/', '/docs/skills/', '/docs/skills/tdd-proof/'];
const EXPECTED_GATE = 10;
const EXPECTED_REPORT_ONLY = 6;
const INSTALL_TEXT = '/plugin marketplace add furkansarikaya/proofline\n/plugin install proofline@proofline';
const WIDTHS = [821, 900, 1000];

// Runs in the page before any of its scripts: collects what the browser reports about a blocked resource.
const LISTENER = () => {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (event) => {
    window.__csp.push({ directive: event.violatedDirective, blocked: event.blockedURI });
  });
};

const flatten = (violations) => violations.map((v) => ({ id: v.id, impact: v.impact ?? 'none', targets: v.nodes.map((n) => n.target.join(' ')) }));
const describeViolation = (v) => `${v.id} (${v.impact}) ${v.targets.join(', ')}`;

/** Navigate with the CSP listener installed, require status 200 (a 404 body is never scanned as a pass), then scan. */
async function scan(context, base, address) {
  const page = await context.newPage();
  try {
    await page.addInitScript(LISTENER);
    let status = 0;
    try {
      const response = await page.goto(`${base}${address}`);
      status = response ? response.status() : 0;
    } catch {
      status = 0;
    }
    if (status !== 200) return { address, status, scanned: false, violations: [], csp: [] };
    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const csp = await page.evaluate(() => window.__csp ?? []);
    return { address, status, scanned: true, violations: flatten(violations), csp };
  } finally {
    await page.close();
  }
}

const countViolations = (results) => results.reduce((n, r) => n + r.violations.length, 0);
const countCsp = (results) => results.reduce((n, r) => n + r.csp.length, 0);
const scannedCount = (results) => results.filter((r) => r.scanned).length;

// The gate, the report-only print and the summary are small functions that return or print their lines, so a test can assert the text itself.

/** The problems of a gate run, one line each: a status other than 200, a violation, a CSP event, a wrong number of scanned pages. Empty means the gate passes. */
function gateProblems(results, expected) {
  const problems = [];
  for (const r of results) {
    if (r.status !== 200) problems.push(`${r.address}: answered status ${r.status}, a gate page must answer 200`);
    for (const v of r.violations) problems.push(`${r.address}: ${describeViolation(v)}`);
    for (const e of r.csp) problems.push(`${r.address}: CSP violation of ${e.directive}, blocked ${e.blocked}`);
  }
  const scanned = scannedCount(results);
  if (scanned !== expected) problems.push(`${scanned} gate pages were scanned, ${expected} are required`);
  return problems;
}

/** Prints the report-only lines of every page that answered 200 and returns the problems (a status other than 200, a wrong number scanned). Never a problem for a violation. */
function printReportOnly(results, expected) {
  const problems = [];
  for (const r of results) {
    if (r.status !== 200) {
      problems.push(`${r.address}: answered status ${r.status}, a report-only page must answer 200`);
      continue;
    }
    console.log(`report-only ${r.address}: ${r.violations.length} violations`);
    for (const v of r.violations) console.log(`  ${describeViolation(v)}`);
    console.log(`report-only ${r.address}: ${r.csp.length} CSP violations`);
    for (const e of r.csp) console.log(`  CSP ${e.directive} blocked ${e.blocked}`);
  }
  const scanned = scannedCount(results);
  if (scanned !== expected) problems.push(`${scanned} report-only pages were scanned, ${expected} are required`);
  return problems;
}

/** The summary line of a run. */
const summaryLine = (gate, report) => `axe summary: gate pages scanned ${scannedCount(gate)}, gate violations ${countViolations(gate)}, report-only pages scanned ${scannedCount(report)}, `
  + `report-only violations ${countViolations(report)}, gate CSP violations ${countCsp(gate)}, report-only CSP violations ${countCsp(report)}`;

/** Prints the summary line of a run. */
function printSummary(gate, report) {
  console.log(summaryLine(gate, report));
}

/** Runs fn (which prints with console.log), keeps the lines it printed and returns them with the result of fn. With replay (the real run) the lines are printed again, so the run output is unchanged; a fixture check stays quiet. */
function captureLog(fn, replay = false) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => {
    lines.push(args.join(' '));
  };
  let result;
  try {
    result = fn();
  } finally {
    console.log = original;
  }
  if (replay) for (const line of lines) console.log(line);
  return { lines, result };
}

/** Runs fn once and hands every caller the same promise, so a test that needs a scan does not depend on another test having run first. */
const once = (fn) => {
  let promise;
  return () => (promise ??= fn());
};

describe('accessibility', () => {
  let browser;
  let context;
  let site;
  let fixture;
  let fixtureDir;
  let fixtureSite;
  // Each scan runs once, on first use, whichever test asks first.
  let gateRun;
  let reportRun;
  let fixtureRun;

  before(async () => {
    site = await startServer({ root: dist });
    fixtureDir = makeTempDir('proofline-axe-');
    writeFileSync(join(fixtureDir, 'index.html'), '<!doctype html><head><meta charset="utf-8"><title>Known violation</title></head><body><main><h1>Known violation</h1><img src="x.png"></main></body>');
    fixture = await startServer({ root: fixtureDir });
    fixtureSite = await startServer({ root: fixtures });
    browser = await chromium.launch();
    context = await browser.newContext();
    gateRun = once(async () => {
      const results = [];
      for (const address of GATE) results.push(await scan(context, site.url, address));
      return results;
    });
    reportRun = once(async () => {
      const results = [];
      for (const address of REPORT_ONLY) results.push(await scan(context, site.url, address));
      return results;
    });
    fixtureRun = once(async () => ({
      tiny: await scan(context, fixtureSite.url, '/target-size/'),
      image: await scan(context, fixture.url, '/'),
      inlineScript: await scan(context, fixtureSite.url, '/inline-script/'),
    }));
  }, { timeout: 120000 });

  after(async () => {
    try {
      await context?.close();
      await browser?.close();
      await site?.close();
      await fixture?.close();
      await fixtureSite?.close();
    } finally {
      removeTempDirs();
    }
  });

  it('axe gates the 10 pages written for the site', async () => {
    const problems = gateProblems(await gateRun(), EXPECTED_GATE);
    assert.equal(problems.length, 0, `the gate found ${problems.length} problem(s):\n${problems.join('\n')}`);
  });

  it('a violation line carries the rule id, the impact and the targets', () => {
    assert.equal(describeViolation({ id: 'image-alt', impact: 'critical', targets: ['img', '#logo'] }), 'image-alt (critical) img, #logo');
  });

  it('the gate names the address, rule id, impact and targets of a violation and the address, directive and blocked URI of a CSP event', async () => {
    const { image, inlineScript } = await fixtureRun();
    const problems = gateProblems([image, inlineScript], 2);
    assert.ok(problems.includes('/: image-alt (critical) img'), `the image fixture must fail the gate with its address, rule id, impact and target, got:\n${problems.join('\n')}`);
    assert.ok(
      problems.includes('/inline-script/: CSP violation of script-src-elem, blocked inline'),
      `the inline-script fixture must fail the gate with its address, directive and blocked URI, got:\n${problems.join('\n')}`,
    );
    const unreachable = { address: '/missing/', status: 404, scanned: false, violations: [], csp: [] };
    assert.deepEqual(gateProblems([unreachable], 1), [
      '/missing/: answered status 404, a gate page must answer 200',
      '0 gate pages were scanned, 1 are required',
    ]);
    assert.deepEqual(gateProblems([], 0), [], 'a gate run with nothing to report passes');
  });

  it('the fixtures report target-size and image-alt', async () => {
    const { tiny, image } = await fixtureRun();
    assert.equal(tiny.status, 200, '/target-size/ must answer 200');
    console.log(`fixture /target-size/: ${tiny.violations.map(describeViolation).join('; ') || 'no violation'}`);
    assert.deepEqual(tiny.violations.map((v) => v.id), ['target-size'], 'the 10 by 10 px button is the only fault of the target-size fixture');
    assert.equal(image.status, 200, 'the image fixture must answer 200');
    assert.ok(image.violations.some((v) => v.id === 'image-alt'), `the image fixture must report image-alt, found: ${image.violations.map((v) => v.id).join(', ') || 'none'}`);
  });

  it('axe reports the 6 docs pages without failing', async () => {
    const results = await reportRun();
    const { lines, result: problems } = captureLog(() => printReportOnly(results, EXPECTED_REPORT_ONLY), true);
    for (const r of results) {
      assert.ok(lines.includes(`report-only ${r.address}: ${r.violations.length} violations`), `the violation line of ${r.address} is printed`);
      assert.ok(lines.includes(`report-only ${r.address}: ${r.csp.length} CSP violations`), `the CSP line of ${r.address} is printed`);
    }
    assert.equal(problems.length, 0, `the report-only scan found ${problems.length} problem(s):\n${problems.join('\n')}`);
  });

  it('a report-only page with violations is printed and does not fail', async () => {
    const { image, inlineScript } = await fixtureRun();
    assert.ok(image.violations.length > 0, 'the image fixture holds violations');
    assert.ok(inlineScript.csp.length > 0, 'the inline-script fixture records a CSP event');
    const { lines, result: problems } = captureLog(() => printReportOnly([image, inlineScript], 2));
    assert.ok(lines.includes(`report-only /: ${image.violations.length} violations`), `the violation count line is printed, got:\n${lines.join('\n')}`);
    assert.ok(lines.includes('  image-alt (critical) img'), `the line of the violation is printed, got:\n${lines.join('\n')}`);
    assert.ok(lines.includes('report-only /: 0 CSP violations'), `the CSP count line of a clean page is printed, got:\n${lines.join('\n')}`);
    assert.ok(lines.includes(`report-only /inline-script/: ${inlineScript.csp.length} CSP violations`), `the CSP count line is printed, got:\n${lines.join('\n')}`);
    assert.ok(lines.includes('  CSP script-src-elem blocked inline'), `the CSP event line is printed, got:\n${lines.join('\n')}`);
    assert.deepEqual(problems, [], 'a violation on a report-only page is never a problem');
    const unreachable = { address: '/missing/', status: 404, scanned: false, violations: [], csp: [] };
    const missing = captureLog(() => printReportOnly([unreachable], 1));
    assert.deepEqual(missing.result, ['/missing/: answered status 404, a report-only page must answer 200', '0 report-only pages were scanned, 1 are required']);
    assert.deepEqual(missing.lines, [], 'a page that did not answer 200 prints no count line');
  });

  it('a blocked inline script is reported with its directive and resource', async () => {
    const { inlineScript } = await fixtureRun();
    assert.equal(inlineScript.status, 200, '/inline-script/ must answer 200');
    for (const e of inlineScript.csp) console.log(`fixture /inline-script/: CSP violation of ${e.directive}, blocked ${e.blocked}`);
    assert.ok(
      inlineScript.csp.some((e) => e.directive === 'script-src-elem' && e.blocked === 'inline'),
      `/inline-script/ must record script-src-elem blocking inline, found: ${JSON.stringify(inlineScript.csp)}`,
    );
    assert.equal(countCsp(await gateRun()), 0, 'the gate pages record no CSP event');
  });

  it('the hero command block does not scroll sideways at 821, 900 and 1000 px', async () => {
    const problems = [];
    for (const address of ['/', '/tr/']) {
      for (const width of WIDTHS) {
        const page = await context.newPage();
        try {
          await page.setViewportSize({ width, height: 800 });
          const response = await page.goto(`${site.url}${address}`);
          const status = response ? response.status() : 0;
          if (status !== 200) {
            problems.push(`${address} at ${width}: answered status ${status}`);
            continue;
          }
          const { violations } = await new AxeBuilder({ page }).include('#cmd').withTags(TAGS).analyze();
          for (const v of flatten(violations).filter((x) => x.id === 'scrollable-region-focusable')) problems.push(`${address} at ${width}: ${describeViolation(v)}`);
          const box = await page.evaluate(() => {
            const el = document.querySelector('pre.cmd#cmd');
            return el ? { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, text: el.textContent } : null;
          });
          if (box === null) problems.push(`${address} at ${width}: pre.cmd#cmd is missing`);
          else {
            if (box.scrollWidth > box.clientWidth) problems.push(`${address} at ${width}: #cmd scrolls sideways (scrollWidth ${box.scrollWidth} > clientWidth ${box.clientWidth})`);
            if (box.text.trim() !== INSTALL_TEXT) problems.push(`${address} at ${width}: #cmd text changed: ${JSON.stringify(box.text)}`);
          }
        } finally {
          await page.close();
        }
      }
    }
    assert.equal(problems.length, 0, `the hero command block found ${problems.length} problem(s):\n${problems.join('\n')}`);
  });

  it('the run prints the summary of pages and violations', async () => {
    const gate = await gateRun();
    const report = await reportRun();
    const { lines } = captureLog(() => printSummary(gate, report), true);
    assert.equal(lines.length, 1, `one summary line is printed, got:\n${lines.join('\n')}`);
    assert.match(lines[0], /^axe summary: gate pages scanned 10, gate violations 0, report-only pages scanned 6, report-only violations \d+, gate CSP violations 0, report-only CSP violations \d+$/);
    assert.equal(lines[0], summaryLine(gate, report), 'the printed line is the summary of the run');
  });

  it('the summary line counts pages, violations and CSP events', async () => {
    const { tiny, image, inlineScript } = await fixtureRun();
    assert.equal(inlineScript.csp.length, 1, 'the inline-script fixture records one CSP event');
    assert.deepEqual([tiny.violations.length, image.violations.length, inlineScript.violations.length], [1, 2, 0], 'the fixtures hold 1, 2 and 0 violations');
    // The six counts all differ (3, 4 and 1 for the gate, 6, 5 and 2 for the report-only list), so a swap or a count read from the wrong list changes the line.
    const gate = [inlineScript, image, image];
    const report = [inlineScript, inlineScript, image, tiny, tiny, tiny];
    const { lines } = captureLog(() => printSummary(gate, report));
    assert.deepEqual(lines, [
      'axe summary: gate pages scanned 3, gate violations 4, report-only pages scanned 6, report-only violations 5, gate CSP violations 1, report-only CSP violations 2',
    ]);
  });
});
