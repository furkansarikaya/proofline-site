// The content components of the docs surface (TASK-053, DESIGN-docs "Layout rules"): the transform emits bare `pre`, `table` and headings (its allowlist has no class, no
// attribute and no button, ADR 0003 point 5), so this module rewrites its html once, after the transform and before the page is built: a fence gets a box with a copy button
// and a focusable `pre`, a table gets a focusable region that scrolls sideways, and a heading of level 2 to 4 gets an anchor. It touches the markup around the text and
// never the text: the code, the cells and the headings are copied as they are. Pure; the html is the one the transform wrote, a text of the form
// `<pre><code>...</code></pre>` (the text inside is escaped, so no tag name of this module can appear inside it).
// Erasable TypeScript only and relative imports spelled with `.ts`, so Vite (the Astro build) and Node type stripping (`node --test`) load this file.
import type { Lang } from './meta.ts';

/** The language words of a fence that is a command: below 720px such a block wraps its lines, every other block scrolls sideways (DESIGN-docs "Code block"). */
export const WRAPPING_WORDS: readonly string[] = ['sh', 'bash', 'shell', 'console'];

export interface EnhanceOptions {
  readonly lang: Lang;
  /** The language word of each code block in document order, from `fenceLanguages()` of src/lib/synced.ts; without it no block carries the wrapping hook. */
  readonly fences?: readonly string[];
}

const TEXT: Readonly<Record<Lang, { copy: string; name: string; done: string; fail: string; table: string; anchor: string }>> = {
  en: {
    copy: 'Copy', name: 'Copy this code', done: 'Copied', fail: 'Could not copy; the code is selected, copy it by hand',
    table: 'Table, scrolls sideways', anchor: 'Link to this section',
  },
  tr: {
    copy: 'Kopyala', name: 'Bu kodu kopyala', done: 'Kopyalandı', fail: 'Kopyalanamadı; kod seçildi, elle kopyala',
    table: 'Tablo, yana kaydırılır', anchor: 'Bu bölüme bağlantı',
  },
};

const BLOCK = /<pre><code>([\s\S]*?)<\/code><\/pre>|<table>[\s\S]*?<\/table>|<h([234]) id="([^"]*)">([\s\S]*?)<\/h\2>/g;
const PRE = /<pre><code>/g;

/**
 * Rewrites the html of a synced page once. A code block matches the word of the fence at its place in `fences` (the same order as the `pre` elements); a document whose
 * `pre` elements and fence list differ in number stops with an error, so a wrong match never reaches a page.
 */
export function enhance(html: string, options: EnhanceOptions): string {
  const text = TEXT[options.lang];
  const fences = options.fences;
  const blocks = (html.match(PRE) ?? []).length;
  if (fences !== undefined && fences.length !== blocks) {
    throw new Error(`docs-enhance: the html holds ${blocks} code block${blocks === 1 ? '' : 's'} but the source lists ${fences.length} fence${fences.length === 1 ? '' : 's'}`);
  }
  let at = 0;
  return html.replace(BLOCK, (match: string, code: string | undefined, level: string | undefined, id: string | undefined, inner: string | undefined) => {
    if (code !== undefined) {
      const word = fences?.[at] ?? '';
      at += 1;
      const wrap = WRAPPING_WORDS.includes(word) ? ' code-wrap' : '';
      return `<div class="code${wrap}"><button type="button" class="copy" aria-label="${text.name}" data-done="${text.done}" data-fail="${text.fail}">${text.copy}</button><pre tabindex="0"><code>${code}</code></pre></div>`;
    }
    if (level !== undefined) {
      return `<h${level} id="${id}">${inner}<a class="h-a" href="#${id}" aria-label="${text.anchor}">#</a></h${level}>`;
    }
    return `<div class="scroll" role="region" tabindex="0" aria-label="${text.table}">${match}</div>`;
  });
}
