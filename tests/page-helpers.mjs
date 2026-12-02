// Helpers that the page tests share (GH-52, TASK-061): the stylesheet reader (`splitTop`, `statementsOf`, `styleRules`), the size reader (`sizeAt`, `sizeCanExceed`), the selector match
// (`reaches`), the reader of the props of an Astro element (`propsOf`) and the readers of a content file (`frontmatterOf`, `leaves`). They were written twice, with identical text, in
// tests/contact.test.mjs and tests/get-started.test.mjs. The file name matches none of the patterns of the test runner (like tests/temp-dirs.mjs), so `node --test` never runs it as a test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const squash = (text) => text.replace(/\s+/g, ' ').trim();

/** The frontmatter of a content file (a path relative to the repository root) as the page imports it. */
export function frontmatterOf(contentFile) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(join(root, contentFile), 'utf8'));
  assert.ok(match, `${contentFile} starts with a frontmatter block`);
  return YAML.parse(match[1]);
}

/** The leaf key paths of a parsed frontmatter. */
export const leaves = (value, prefix = '') => Object.entries(value).flatMap(([k, v]) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? leaves(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

/** The props of every `<tag ...>` element of an Astro source, one object per element: the name of each prop and its text as written (white space squeezed, quotes and braces kept). */
export function propsOf(source, tag) {
  const found = [];
  const open = new RegExp(`<${tag}(?=\\s)`, 'g');
  for (let match = open.exec(source); match !== null; match = open.exec(source)) {
    const props = {};
    let i = match.index + match[0].length;
    for (;;) {
      while (/\s/.test(source[i])) i += 1;
      if (source[i] === '>' || (source[i] === '/' && source[i + 1] === '>')) break;
      const name = /^[\w:-]+/.exec(source.slice(i))?.[0];
      assert.ok(name, `${tag}: a prop name at offset ${i}`);
      i += name.length;
      assert.equal(source[i], '=', `${tag}: ${name} has a value`);
      i += 1;
      const start = i;
      if (source[i] === '"') {
        i = source.indexOf('"', i + 1) + 1;
      } else {
        assert.equal(source[i], '{', `${tag}: ${name} is a string or an expression`);
        for (let depth = 0; ; i += 1) {
          if (source[i] === '{') depth += 1;
          if (source[i] === '}') depth -= 1;
          if (depth === 0) break;
          if (source[i] === "'" || source[i] === '"') i = source.indexOf(source[i], i + 1);
        }
        i += 1;
      }
      props[name] = squash(source.slice(start, i));
    }
    found.push(props);
  }
  return found;
}

const SKIPPED_AT_RULES = /^@(?:-\w+-)?(?:font-face|keyframes|property|page|counter-style|font-feature-values|view-transition)\b/i;

/** The parts of a text between top-level `separator` characters: a separator inside a bracket, a parenthesis or a quote does not split. */
export function splitTop(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (c === separator && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter((part) => part !== '');
}

/** The statements of a block body: `{ head, block }`, where `block` is the text between the braces of a statement that has them and null for one that ends with a semicolon. */
export function statementsOf(text) {
  const found = [];
  let start = 0;
  let quote = '';
  let parens = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') parens += 1;
    else if (c === ')') parens -= 1;
    else if (c === ';' && parens === 0) {
      found.push({ head: text.slice(start, i).trim(), block: null });
      start = i + 1;
    } else if (c === '{') {
      let depth = 0;
      let inner = '';
      let j = i;
      for (; j < text.length; j += 1) {
        const d = text[j];
        if (inner) {
          if (d === '\\') j += 1;
          else if (d === inner) inner = '';
        } else if (d === '"' || d === "'") inner = d;
        else if (d === '{') depth += 1;
        else if (d === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      found.push({ head: text.slice(start, i).trim(), block: text.slice(i + 1, j) });
      i = j;
      start = j + 1;
    }
  }
  if (text.slice(start).trim() !== '') found.push({ head: text.slice(start).trim(), block: null });
  return found;
}

/**
 * Every style rule of a stylesheet, in source order, as `{ selectors, declarations, context }`: the rules inside any conditional at-rule (media, supports, layer, container)
 * and the rules and conditional blocks nested inside a rule are all returned, `context` lists the at-rules around a rule, and a declaration is `{ property, value, important }`
 * with the property and the value in lower case and `!important` taken off the value. Keyframes, font faces and the other at-rules without a style rule are left out.
 */
export function styleRules(css) {
  const rules = [];
  const walk = (body, rule, context) => {
    for (const { head, block } of statementsOf(body)) {
      if (block === null) {
        if (rule === null || !head.includes(':')) continue;
        const value = head.slice(head.indexOf(':') + 1).trim();
        rule.declarations.push({
          property: head.slice(0, head.indexOf(':')).trim().toLowerCase(),
          value: value.replace(/\s*!\s*important\s*$/i, '').trim().toLowerCase(),
          important: /!\s*important\s*$/i.test(value),
        });
      } else if (head.startsWith('@')) {
        if (SKIPPED_AT_RULES.test(head)) continue;
        const inner = rule === null ? null : { selectors: rule.selectors, declarations: [], context: [...context, head] };
        if (inner !== null) rules.push(inner);
        walk(block, inner, [...context, head]);
      } else {
        const own = {
          selectors: splitTop(head, ',').flatMap((selector) => (rule === null ? [selector] : rule.selectors.map((parent) => (selector.includes('&') ? selector.replaceAll('&', parent) : `${parent} ${selector}`)))),
          declarations: [],
          context,
        };
        rules.push(own);
        walk(block, own, context);
      }
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''), null, []);
  return rules;
}

/** The properties that set the inline size of a box; `max-width` is not one of them, it can only make a box narrower. */
export const SIZE_PROPERTIES = ['width', 'min-width', 'inline-size', 'min-inline-size'];
/**
 * The width of the reading column at the viewports a size is read at: the page width less two 20px gutters up to 820px (the narrowest phone is 320px), six of twelve columns from 821px, and
 * 680px from the 1400px wrap on. A size is a straight line of the viewport between these, so the ends of the stretches are read; 820px is not one, a size cannot jump between 820px and 821px.
 */
const SIZE_SAMPLES = [
  { column: 280, viewport: 320 },
  { column: 390, viewport: 821 },
  { column: 680, viewport: 1400 },
  { column: 680, viewport: 3840 },
];
/** Sizes that never exceed the column, whatever the column is. */
const SAFE_SIZES = new Set(['auto', 'initial', 'unset', 'inherit', 'revert', 'revert-layer', 'min-content', 'none']);
/** Pixels in one unit; the font based units are an upper bound for the 16px root and the monospace face of the page. */
const LENGTH_UNITS = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, em: 16, rem: 16, ch: 10, ex: 8, cap: 11, ic: 16, lh: 28, rlh: 28 };
/**
 * The viewport units, and the container query units read the same way: no stylesheet of the site sets a query container, so a `cq` unit has no container and falls back to the small viewport unit of its axis
 * (cqw and cqi as vw, cqh and cqb as vh, cqmin and cqmax as vmin and vmax). A page that does declare a container is read the same way, on purpose: a `cq` unit is never read as a share of the column.
 */
const VIEWPORT_WIDTH_UNITS = /^(?:(?:d|s|l)?v(?:w|i)|cq(?:w|i))$/;
const VIEWPORT_OTHER_UNITS = /^(?:(?:d|s|l)?v(?:h|b|min|max)|cq(?:h|b|min|max))$/;

/**
 * The size, in pixels, that a value of `width` and its kin takes when the column and the viewport are as in `sample`: a number with a unit, a percentage of the column, `calc`, `min`, `max` and
 * `clamp` of those. It throws for what it cannot work out (a custom property, an unknown unit, a keyword in an expression) and gives Infinity for a viewport height.
 */
export function sizeAt(text, { column, viewport }) {
  const tokens = text.match(/[a-z-]+\(|[(),+*/]|-?\d*\.?\d+(?:e[+-]?\d+)?[a-z%]*|-?[a-z][a-z-]*|\S/g) ?? [];
  let at = 0;
  const unreadable = () => { throw new SyntaxError(`cannot work out the size ${text}`); };
  const closed = () => { if (tokens[at] !== ')') unreadable(); at += 1; };
  const args = () => {
    const found = [sum()];
    while (tokens[at] === ',') { at += 1; found.push(sum()); }
    closed();
    return found;
  };
  const factor = () => {
    const token = tokens[at];
    at += 1;
    if (token === undefined) return unreadable();
    if (token === '-') return -factor();
    if (token === '+') return factor();
    if (token === '(') { const inner = sum(); closed(); return inner; }
    if (token.endsWith('(')) {
      const name = token.slice(0, -1);
      if (!['calc', 'min', 'max', 'clamp'].includes(name)) return unreadable();
      const found = args();
      if (name === 'calc') return found.length === 1 ? found[0] : unreadable();
      if (name === 'min') return Math.min(...found);
      if (name === 'max') return Math.max(...found);
      return found.length === 3 ? Math.max(found[0], Math.min(found[1], found[2])) : unreadable();
    }
    const m = /^(-?\d*\.?\d+(?:e[+-]?\d+)?)([a-z%]*)$/.exec(token);
    if (m === null) return unreadable();
    const [, digits, unit] = m;
    const n = Number(digits);
    if (unit === '') return n;
    if (unit === '%') return (n / 100) * column;
    if (VIEWPORT_WIDTH_UNITS.test(unit)) return (n / 100) * viewport;
    if (VIEWPORT_OTHER_UNITS.test(unit)) return n === 0 ? 0 : Math.sign(n) * Infinity;
    return Object.hasOwn(LENGTH_UNITS, unit) ? n * LENGTH_UNITS[unit] : unreadable();
  };
  const product = () => {
    let value = factor();
    while (tokens[at] === '*' || tokens[at] === '/') {
      const operator = tokens[at];
      at += 1;
      const next = factor();
      value = operator === '*' ? value * next : value / next;
    }
    return value;
  };
  const sum = () => {
    let value = product();
    while (tokens[at] === '+' || tokens[at] === '-') {
      const operator = tokens[at];
      at += 1;
      const next = product();
      value = operator === '+' ? value + next : value - next;
    }
    return value;
  };
  const value = sum();
  if (at !== tokens.length) unreadable();
  return value;
}

/** Whether a value of `width`, `min-width`, `inline-size` or `min-inline-size` can make a box wider than the reading column at one of the viewports; a value the check cannot work out (`max-content`, `fit-content`, a custom property) is read as one that can. */
export function sizeCanExceed(value) {
  if (SAFE_SIZES.has(value)) return false;
  try {
    return SIZE_SAMPLES.some((sample) => !(sizeAt(value, sample) <= sample.column));
  } catch {
    return true;
  }
}

/** The pseudo-classes that depend on a state of the page: a rule for one of them still styles the element, so the state is dropped before the match. */
const STATE_PSEUDO = /:(?:hover|focus|focus-visible|focus-within|active|visited|link|any-link|target|target-within)(?![\w-])/g;
const PSEUDO_ELEMENT = /::|:(?:before|after|first-line|first-letter)(?![\w-])/;

/** Whether a selector styles one of the elements; `unreadable` is the answer for a selector the engine cannot read, and the check passes true, so an unknown selector is read as a match and never skipped. */
export function reaches($, elements, selector, unreadable) {
  if (PSEUDO_ELEMENT.test(selector)) return false;
  const stateless = selector.replace(STATE_PSEUDO, ':not(.never-matched)');
  try {
    return elements.some((el) => $(el).is(stateless));
  } catch {
    return unreadable;
  }
}
