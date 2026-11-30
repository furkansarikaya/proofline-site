// The parts of the head of a skill page (TASK-054, GH-45, DESIGN-docs "Layout rules" bullet "Skill page" and "Copy"): the first sentence of the front matter description, the rule
// line, the role words and the version, taken from the front matter and from the html of the transform, and the block of shared rules cut out of the body. Pure functions over
// strings: no file is read here. src/lib/synced.ts calls `skillParts` once for each skill source and keeps the result on the entry; SkillHead.astro, SharedRules.astro and
// SyncedPage.astro print it. No source text is edited: the rule paragraph and the Role sentence leave the body because the head shows them, and every other word stays.
// Erasable TypeScript only and relative imports spelled with `.ts`, so Vite (the Astro build) and Node type stripping (`node --test`) load this file.
import type { Lang } from './meta.ts';

export interface SkillMeta {
  /** The first sentence of the description: the text up to and including its first full stop followed by a space or the end. */
  readonly sentence: string;
  /** The rule of the line `One rule: **...**` as plain text, null when the source has no such line. */
  readonly rule: string | null;
  /** The first words of the `Role:` line, null when the source has no such line. */
  readonly role: string | null;
  /** `metadata.version` of the front matter, null when it has none. */
  readonly version: string | null;
  /** The html of the body without the rule paragraph and the Role sentence; every other part is the body of the transform. */
  readonly body: string;
}

export interface SharedRules {
  /** The id of the heading `## Shared rules (proofline)`, kept on the heading inside the summary. */
  readonly id: string;
  /** The html after the heading up to the next heading of level 2 or the end: the text of the block. */
  readonly html: string;
}

export interface SkillText {
  readonly rule: string;
  readonly role: string;
  readonly version: string;
  readonly shared: string;
  readonly sharedNote: string;
}

/** The labels of the skill page in each language (the Copy table of docs/design/DESIGN-docs.md). The rule label is the text of the source line, so it is English in both. */
export const SKILL_TEXT: Readonly<Record<Lang, SkillText>> = {
  en: { rule: 'One rule', role: 'Role', version: 'Version', shared: 'Shared rules', sharedNote: 'The same in every skill' },
  tr: { rule: 'One rule', role: 'Rol', version: 'Sürüm', shared: 'Ortak kurallar', sharedNote: "Her skill'de aynı" },
};

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The plain text of a fragment of the transform's html: the tags removed, the entities read back. */
export function plainText(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/gi, (match: string, hex?: string, dec?: string, name?: string) => {
    if (hex !== undefined || dec !== undefined) {
      const code = hex !== undefined ? parseInt(hex, 16) : parseInt(dec as string, 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[(name as string).toLowerCase()] ?? match;
  });
}

/** The first sentence of a description: its white space collapsed, then the text up to and including the first full stop followed by a space or the end (the whole text when it has none). */
export function firstSentence(description: string): string {
  const text = description.replace(/\s+/g, ' ').trim();
  const cut = /^(.*?\.)(?: |$)/.exec(text);
  return cut === null ? text : (cut[1] as string);
}

const RULE_PARAGRAPH = /<p>One rule: <strong>([\s\S]*?)<\/strong>([\s\S]*?)<\/p>\n?/;

/**
 * The rule line of a body: the bold text after `One rule:` at the start of a paragraph, as plain text. The paragraph leaves the returned html; text that follows the bold part in
 * the same paragraph stays as a paragraph of its own. A body with no such paragraph is returned as it is.
 */
export function ruleLine(html: string): { rule: string | null; html: string } {
  const found = RULE_PARAGRAPH.exec(html);
  if (found === null) return { rule: null, html };
  const rest = (found[2] as string).trim();
  const kept = rest === '' ? '' : `<p>${rest}</p>\n`;
  return { rule: plainText(found[1] as string).trim(), html: html.slice(0, found.index) + kept + html.slice(found.index + found[0].length) };
}

/** The index just after the full stop that ends the sentence of a paragraph, or its length: a full stop inside brackets or inside a `code` element is no end. */
function sentenceEnd(inner: string): number {
  let depth = 0;
  let at = 0;
  while (at < inner.length) {
    const char = inner[at] as string;
    if (char === '<') {
      if (inner.startsWith('<code>', at)) {
        const close = inner.indexOf('</code>', at);
        at = close === -1 ? inner.length : close + '</code>'.length;
      } else {
        const close = inner.indexOf('>', at);
        at = close === -1 ? inner.length : close + 1;
      }
      continue;
    }
    if (char === '&') {
      const entity = /^&(?:#x[0-9a-f]+|#[0-9]+|[a-z]+);/i.exec(inner.slice(at, at + 12));
      if (entity !== null) {
        at += entity[0].length;
        continue;
      }
    }
    if (char === '(') depth += 1;
    else if (char === ')') depth = Math.max(0, depth - 1);
    else if (char === '.' && depth === 0 && (at + 1 >= inner.length || /\s/.test(inner[at + 1] as string))) return at + 1;
    at += 1;
  }
  return inner.length;
}

/**
 * The role words of a body: the text after `Role:` at the start of a paragraph up to the first full stop, opening bracket, comma or semicolon, trimmed. The Role sentence (the
 * paragraph up to its first full stop outside brackets) leaves the returned html and the words after it stay; the upper-case `ROLE:` line of a result header is no Role line.
 * A body with no such paragraph is returned as it is.
 */
export function roleWords(html: string): { role: string | null; html: string } {
  const start = html.indexOf('<p>Role: ');
  const close = start === -1 ? -1 : html.indexOf('</p>', start);
  if (start === -1 || close === -1) return { role: null, html };
  const inner = html.slice(start + '<p>'.length, close);
  const words = plainText(inner.slice('Role:'.length)).split(/[.(,;]/)[0]?.trim() ?? '';
  const rest = inner.slice(sentenceEnd(inner)).replace(/^\s+/, '');
  const after = html.slice(close + '</p>'.length);
  const kept = rest === '' ? (after.startsWith('\n') ? after.slice(1) : after) : `<p>${rest}</p>${after}`;
  return { role: words === '' ? null : words, html: html.slice(0, start) + kept };
}

/** The version of the parsed front matter (`metadata.version`), as text; null when it has none. */
export function version(frontmatter: Record<string, unknown>): string | null {
  const metadata = frontmatter.metadata;
  if (typeof metadata !== 'object' || metadata === null) return null;
  const value = (metadata as Record<string, unknown>).version;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

const SHARED_HEADING = /<h2 id="([^"]+)">Shared rules \(proofline\)(?:<a class="h-a"[^>]*>#<\/a>)?<\/h2>/;

/**
 * Cuts the block of shared rules out of a body: from the heading `Shared rules (proofline)` of level 2 to the next heading of level 2 or the end. `before` is the html ahead of the
 * heading, `after` the html from the next level 2 heading on; a heading of level 3 stays inside the block. The anchor the layout adds to a heading is no part of it. A body with no
 * such heading is returned as `before`.
 */
export function splitSharedRules(html: string): { before: string; shared: SharedRules | null; after: string } {
  const found = SHARED_HEADING.exec(html);
  if (found === null) return { before: html, shared: null, after: '' };
  const from = found.index + found[0].length;
  const next = html.indexOf('<h2 ', from);
  const end = next === -1 ? html.length : next;
  return { before: html.slice(0, found.index), shared: { id: found[1] as string, html: html.slice(from, end) }, after: html.slice(end) };
}

/** The parts of the head of one skill page; a skill with no description stops the build and names the skill. */
export function skillParts(name: string, frontmatter: Record<string, unknown>, bodyHtml: string): SkillMeta {
  const description = frontmatter.description;
  if (typeof description !== 'string' || description.trim() === '') throw new Error(`skill-meta: ${name}: the skill has no frontmatter description`);
  const rule = ruleLine(bodyHtml);
  const role = roleWords(rule.html);
  return { sentence: firstSentence(description), rule: rule.rule, role: role.role, version: version(frontmatter), body: role.html };
}
