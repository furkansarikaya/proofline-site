// Helpers of the trust pages (GH-46): the page addresses, the facts the pages read from the pinned documents and the check of the content files. The case sentence is never typed
// in a content file: `trustFacts` cuts it from the cached proof page by a pattern, and the version, the figures date and the id of the does-not-prove heading come from the pin
// facts (ADR 0003 point 7). A fact that is not found fails the build with the page address in front of the message, which holds the pattern. Erasable TypeScript only and relative
// imports spelled with `.ts` or `.mjs`, as agents.ts does.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPinFacts } from '../../scripts/lib/pin-facts.mjs';
import type { Lang } from './meta.ts';

/** The address of the page in each language (ADR 0002 point 1); the pair is registered in translations.ts. */
export const TRUST_PAGE: Readonly<Record<Lang, string>> = { en: '/trust/', tr: '/tr/guven/' };

/** The proof page and the limits page of the docs surface; both are English only. */
export const PROOF_PAGE = '/docs/proof/';
export const LIMITS_PAGE = '/docs/limits/';

/**
 * The sentence of the A293 record of the proof page: from "The result is stated as a tripwire for honest mistakes" to "(branch protection and the git pre-push hook).". It says
 * what the script-level tripwire is and what it is not. It is matched in the proof page with its white space collapsed.
 */
export const CASE_PATTERN: RegExp = /The result is stated as a tripwire for honest mistakes[^.]*\(branch protection and the git pre-push hook\)\./;

/** The facts the trust pages read. */
export interface TrustFacts {
  readonly case_sentence: string;
  readonly version: string;
  readonly figures_date: string;
  readonly does_not_prove_id: string;
  readonly commit: string;
}

/**
 * The facts of the repository under `root` (sync/pin.json and the cached documents). Every failure, of the pin facts or of the case sentence, is thrown as `<page>: <message>`, so
 * the failed build names the trust page and the pattern.
 */
export function trustFacts(page: string, root: string = process.cwd()): TrustFacts {
  let pin;
  try {
    pin = readPinFacts(join(root, 'sync', 'pin.json'), join(root, '.cache', 'sync'));
  } catch (error) {
    throw new Error(`${page}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  let proof: string;
  try {
    proof = readFileSync(join(root, '.cache', 'sync', pin.commit, 'docs', 'proof.md'), 'utf8');
  } catch (error) {
    throw new Error(`${page}: docs/proof.md cannot be read (${error instanceof Error ? error.message : String(error)})`, { cause: error });
  }
  const found = CASE_PATTERN.exec(proof.replace(/\s+/g, ' '));
  if (found === null) throw new Error(`${page}: case sentence not found in docs/proof.md: ${CASE_PATTERN.source}`);
  return { case_sentence: found[0], version: pin.version, figures_date: pin.figures_date, does_not_prove_id: pin.does_not_prove_id, commit: pin.commit };
}

export interface TrustContent {
  readonly title: string;
  readonly lead: string;
  /** The meta description (ADR 0014 point 6): hand-written, 120 to 160 characters. */
  readonly description: string;
  readonly case: { readonly heading: string; readonly intro: string; readonly link: string };
  readonly limits: { readonly heading: string; readonly before: string; readonly site: string; readonly middle: string; readonly readme: string; readonly after: string };
  readonly version: { readonly before: string; readonly middle: string; readonly after: string };
  readonly more: { readonly heading: string; readonly proof: string; readonly dnp: string; readonly limits: string };
}

/** The keys of the content file of every language. */
export const TEXT_KEYS: readonly string[] = [
  'title', 'lead', 'description', 'case.heading', 'case.intro', 'case.link', 'limits.heading', 'limits.before', 'limits.site', 'limits.middle', 'limits.readme', 'limits.after',
  'version.before', 'version.middle', 'version.after', 'more.heading', 'more.proof', 'more.dnp', 'more.limits',
];

const at = (frontmatter: unknown, path: string): unknown => path.split('.').reduce<unknown>((value, key) => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined), frontmatter);

/** Checks that every key of a content file is text that is not empty or only white space, so a typo can never print an empty paragraph; throws `trust content: missing <key>`. */
export function readTrustContent(frontmatter: unknown): TrustContent {
  for (const key of TEXT_KEYS) {
    const value = at(frontmatter, key);
    if (typeof value !== 'string' || value.trim() === '') throw new Error(`trust content: missing ${key}`);
  }
  return frontmatter as TrustContent;
}
