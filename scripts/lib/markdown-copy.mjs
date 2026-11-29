// C19 Markdown copy (TASK-052, ADR 0003 point 6): the upstream text of a synced document with only the targets of its relative links and images replaced.
// The targets are found by source position (the mdast offsets of the parsed text), never by searching the text, so the frontmatter, the comments, the spacing, the
// tables and the code stay byte for byte. The text is parsed the way the transform parses it (the frontmatter masked with spaces, leading U+FEFF left out), so a
// link the page shows is a link the copy rewrites, with the same line number for `rewrite`. Pure and deterministic: no file system, clock or environment.
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { isSafeUrl } from './transform.mjs';

/** Throws the one error shape of this module: `markdown-copy: <path>[:<line>]: <message>`. */
function fail(path, line, message) {
  throw new Error(`markdown-copy: ${path}${line === null ? '' : `:${line}`}: ${message}`);
}

/** The end of the line that starts at `from`: `[end of its text, start of the next line]`. */
function lineEnd(text, from) {
  let i = from;
  while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
  const next = i < text.length ? (text[i] === '\r' && text[i + 1] === '\n' ? i + 2 : i + 1) : i;
  return [i, next];
}

/** The text with its frontmatter block masked (every character but the line breaks becomes a space), as the transform parses it. */
function maskFrontmatter(path, text) {
  const [openEnd, afterOpen] = lineEnd(text, 0);
  if (!/^---[ \t]*$/.test(text.slice(0, openEnd))) return text;
  let at = afterOpen;
  while (at < text.length) {
    const [end, next] = lineEnd(text, at);
    if (/^(?:---|\.\.\.)[ \t]*$/.test(text.slice(at, end))) return text.slice(0, next).replace(/[^\r\n]/g, ' ') + text.slice(next);
    at = next;
  }
  return fail(path, 1, 'frontmatter is not closed');
}

const isSpace = (char) => char === ' ' || char === '\t' || char === '\n' || char === '\r';

/** The destination written at `from` (after `](` or `]:`): `{ start, end, angle }` of its text without the angle brackets, or null when there is none. */
function destinationAt(body, from, limit) {
  let at = from;
  while (at < limit && isSpace(body[at])) at++;
  if (at >= limit) return null;
  if (body[at] === '<') {
    let end = at + 1;
    while (end < limit && body[end] !== '>' && body[end] !== '\n' && body[end] !== '\r') end += body[end] === '\\' ? 2 : 1;
    return body[end] === '>' ? { start: at + 1, end, angle: true, at } : null;
  }
  let end = at;
  let depth = 0;
  while (end < limit && !isSpace(body[end]) && body.charCodeAt(end) > 31) {
    if (body[end] === '\\') end += 2;
    else if (body[end] === '(') { depth++; end++; }
    else if (body[end] === ')') { if (depth === 0) break; depth--; end++; }
    else end++;
  }
  return end > at ? { start: at, end, angle: false, at } : null;
}

/** The offset of the `]` that closes the bracket opened just before `from`, or -1. */
function closingBracket(body, from, limit) {
  let depth = 1;
  for (let i = from; i < limit; i++) {
    if (body[i] === '\\') i++;
    else if (body[i] === '[') depth++;
    else if (body[i] === ']' && --depth === 0) return i;
  }
  return -1;
}

/**
 * The text of a synced document with the targets of its relative links and images replaced.
 * @param {string} path the repository path (error messages and `rewrite` only)
 * @param {string} source the file text
 * @param {(url: string, info: { path: string, line: number, kind: 'link' | 'image' }) => string} rewrite the target to write for a written target (the link map's `rewrite`)
 * @returns {string} the source, changed only where `rewrite` returned another target
 */
export function markdownCopy(path, source, rewrite) {
  if (typeof path !== 'string' || path === '') fail('(invalid path)', null, 'path must be a non-empty string');
  if (typeof source !== 'string') fail(path, null, 'source must be a string');
  if (typeof rewrite !== 'function') fail(path, null, 'rewrite must be a function');

  const bom = /^﻿*/.exec(source)[0].length;
  const body = maskFrontmatter(path, source.slice(bom));
  const tree = unified().use(remarkParse).use(remarkGfm).parse(body);

  const starts = [0];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\n' || (body[i] === '\r' && body[i + 1] !== '\n')) starts.push(i + 1);
  }
  const lineOf = (offset) => {
    let line = 0;
    while (line + 1 < starts.length && starts[line + 1] <= offset) line++;
    return line + 1;
  };

  // One pass over the tree: the inline links and images, the definitions (the first one of an identifier wins, as in the transform) and the references that use them.
  const jobs = [];
  const definitions = new Map();
  const used = new Set();
  const walk = (node) => {
    const start = node.position?.start?.offset;
    const end = node.position?.end?.offset;
    if (typeof start === 'number' && typeof end === 'number') {
      if (node.type === 'link' && body[start] === '[') {
        const last = node.children?.length > 0 ? node.children[node.children.length - 1].position?.end?.offset : undefined;
        const close = body.indexOf('](', typeof last === 'number' ? last : start + 1);
        if (close !== -1 && close < end) jobs.push({ kind: 'link', url: node.url, from: close + 2, end });
      } else if (node.type === 'image' && body[start] === '!') {
        const close = closingBracket(body, start + 2, end);
        if (close !== -1 && body[close + 1] === '(') jobs.push({ kind: 'image', url: node.url, from: close + 2, end });
      } else if (node.type === 'definition') {
        const key = String(node.identifier).toUpperCase();
        if (!definitions.has(key)) {
          const close = closingBracket(body, start + 1, end);
          if (close !== -1 && body[close + 1] === ':') definitions.set(key, { kind: 'link', url: node.url, from: close + 2, end, line: node.position.start.line });
        }
      } else if (node.type === 'linkReference' || node.type === 'imageReference') {
        used.add(String(node.identifier).toUpperCase());
      }
    }
    if (Array.isArray(node.children)) node.children.forEach(walk);
  };
  walk(tree);
  for (const key of [...definitions.keys()].sort()) if (used.has(key)) jobs.push(definitions.get(key));

  const edits = [];
  for (const job of jobs) {
    // An unsafe target is shown as text by the page and never reaches the link map; the copy keeps it as the upstream wrote it.
    if (!isSafeUrl(job.url)) continue;
    const where = destinationAt(body, job.from, job.end);
    if (where === null) continue;
    const line = job.line ?? lineOf(where.at);
    const target = rewrite(job.url, { path, line, kind: job.kind });
    if (typeof target !== 'string' || !isSafeUrl(target)) fail(path, line, 'rewrite returned an unsafe target');
    if (target === job.url) continue;
    // A target with white space, a parenthesis, an angle bracket or a backslash is written between angle brackets, so that it reads back as the same text.
    const plain = /^[^\s()<>\\]+$/.test(target);
    if (!plain && /[<>\r\n]/.test(target)) fail(path, line, 'rewrite returned a target that cannot be written');
    edits.push({ start: where.start, end: where.end, text: where.angle || plain ? target : `<${target}>` });
  }

  // Applied from the end, so the offsets of the earlier edits stay valid; the angle brackets a destination was written in stay where they were.
  let text = source.slice(bom);
  for (const edit of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  return source.slice(0, bom) + text;
}
