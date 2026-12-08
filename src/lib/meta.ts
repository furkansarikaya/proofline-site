// Page head builders (TASK-004, ADR 0002, ADR 0014): origin, name and phrase, titles, descriptions, the social head values, the JSON-LD block.
// Erasable TypeScript only (no enum, namespace or parameter properties) and relative imports spelled with `.ts`, so Vite (the Astro build)
// and Node type stripping (`node --test`, the stamp script) load this one file. This module imports nothing from `src/`.

export type Lang = 'en' | 'tr';

export const ORIGIN = 'https://proofline.technology';
export const NAME = 'proofline';
export const PHRASE: Readonly<Record<Lang, string>> = {
  en: 'a deterministic engineering team for Claude Code and Codex',
  tr: 'Claude Code ve Codex için deterministik bir mühendislik ekibi',
};
export const HOME: Readonly<Record<Lang, string>> = { en: '/', tr: '/tr/' };

/** The size and type of every preview image (ADR 0014): og-image.ts renders this size, the head prints it. */
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const OG_IMAGE_TYPE = 'image/png';
/** The address the default image keeps (the 404 page and every link preview cached before ADR 0014 point at it): the English home card. */
export const OG_DEFAULT_PATH = '/og-default.png';
export const OG_LOCALE: Readonly<Record<Lang, string>> = { en: 'en_US', tr: 'tr_TR' };

/** What a preview image says (ADR 0014): a home card (also the default image) shows the two-tone headline, a page card its section word above its title. `alt` is the
 *  `og:image:alt` text, built with the card by src/lib/og-card.ts so the picture and its description cannot differ. */
export type OgCard =
  | { readonly kind: 'home'; readonly lang: Lang; readonly page: string; readonly muted: string; readonly ink: string; readonly alt: string }
  | { readonly kind: 'page'; readonly lang: Lang; readonly page: string; readonly section: string; readonly title: string; readonly alt: string };

export const SITE_TITLE_MAX = 40;
export const TITLE_MAX = 120;
/** The limit of `og:title` of a site-written page (ADR 0014 point 5); a synced title above it only warns. The two home pages are exempt: their `og:title` is the name and phrase. */
export const OG_TITLE_MAX = 70;
export const DESCRIPTION_MIN = 120;
export const DESCRIPTION_MAX = 160;

/** The name with the descriptive phrase of the language: the home title, the JSON-LD name and the image alternative text. */
export function brand(lang: Lang): string {
  return `${NAME}: ${PHRASE[lang]}`;
}

/** An absolute address on the site origin; `path` starts with a slash. */
export function absoluteUrl(path: string): string {
  if (!path.startsWith('/')) throw new Error(`address must start with "/": ${path}`);
  return ORIGIN + path;
}

/** Length in code points: every cap of this module counts this. */
export function charCount(text: string): number {
  return Array.from(text).length;
}

/** The one warning sink of the build: a line on stderr, the build still exits 0. */
export function warn(message: string): void {
  console.warn('[proofline] warning: ' + message);
}

export type PageTitle = { kind: 'home' } | { kind: 'site'; text: string } | { kind: 'synced'; h1: string };

/** The title element of a page. A thrown error fails the build and names the page; no branch returns the name without the phrase. */
export function buildTitle(page: string, lang: Lang, title: PageTitle, onWarn: (message: string) => void = warn): string {
  if (title.kind === 'home') {
    if (page !== HOME[lang]) throw new Error(`${page}: only the home page "${HOME[lang]}" uses the home title`);
    return brand(lang);
  }
  if (title.kind === 'site') {
    if (page === HOME[lang]) throw new Error(`${page}: the home page title is the name and phrase only`);
    if (title.text.trim() === '') throw new Error(`${page}: site-written page title is empty`);
    const length = charCount(title.text);
    if (length > SITE_TITLE_MAX) {
      throw new Error(`${page}: site-written page title is ${length} characters, the limit is ${SITE_TITLE_MAX}`);
    }
    return `${title.text} | ${brand(lang)}`;
  }
  if (title.h1.trim() === '') throw new Error(`${page}: synced page heading is empty`);
  const result = `${title.h1} | ${brand(lang)}`;
  const length = charCount(result);
  if (length > TITLE_MAX) onWarn(`${page}: title is ${length} characters, above ${TITLE_MAX}`);
  return result;
}

/** The address of the preview image of a page: `/og` + the page address + `index.png` (`/` is `/og/index.png`, `/tr/docs/guides/x/` is `/og/tr/docs/guides/x/index.png`). Any key that is
 *  no page address with a trailing slash (the not-found page `/404.html`) has the default image. */
export function ogImagePath(page: string): string {
  if (!page.startsWith('/') || !page.endsWith('/')) return OG_DEFAULT_PATH;
  return `/og${page}index.png`;
}

/** The name of the brand with the full stop that ends a description of the old rule (ADR 0002 point 5): no description of any page ends with it now. */
const brandSuffix = (lang: Lang): string => ` ${brand(lang)}.`;

/** The description of a page, checked (ADR 0014 point 6): 120 to 160 code points, closed by `.`, `!` or `?`, no ellipsis, no brand suffix of either language. A violation throws and names the page. */
export function checkDescription(page: string, _lang: Lang, text: string): string {
  const length = charCount(text);
  if (length < DESCRIPTION_MIN || length > DESCRIPTION_MAX) {
    throw new Error(`${page}: description is ${length} characters, expected ${DESCRIPTION_MIN} to ${DESCRIPTION_MAX}`);
  }
  if (text.includes('…')) throw new Error(`${page}: description holds an ellipsis`);
  if (!/[.!?]$/.test(text)) throw new Error(`${page}: description does not end in a full stop, "!" or "?"`);
  for (const language of ['en', 'tr'] as const) {
    if (text.endsWith(brandSuffix(language))) throw new Error(`${page}: description ends with the brand suffix`);
  }
  return text;
}

const CLAUSE_BEFORE_SPACE = /[,;:]/;
const SENTENCE_START = /[\p{Lu}\p{N}"'`(\[]/u;
/** Words a description is never cut after (a cut there leaves a sentence that stops in the middle). */
const FUNCTION_WORDS = new Set(
  ('a an and the of to in on for with by from or as at into that which whose than its their is are be when where who what how only after before not no so it this these those such then also both each ' +
    'every any all but if because while about between through over under up out can will may must should does do has have was were been being you your our ' +
    've ile veya bir için gibi da de ki ya çünkü ama fakat her bu şu o daha en kadar göre sonra önce yalnızca hem ne').split(' '),
);

/** Words a word-level cut may stand before without a check of the words kept: they open a new coordinate or attached phrase (`and`, `or`, `plus`, `of`, `per`, Turkish `ve`, `veya`). */
const PHRASE_BOUNDARY = new Set('and or plus but of per ve veya'.split(' '));
/** Words that open a new phrase or clause (prepositions, determiners, relatives): a word-level cut stands before one of them only when the words kept end a noun phrase (`NP_END`). */
const OPEN_BOUNDARY = new Set(
  ('the a an its their his her this these those each every any all with from by to through in on at into using after before when while where which that who whose because than as so then if').split(' '),
);
/** The determiners that open a noun phrase. */
const DETERMINERS = new Set('a an the its their his her our your this these those each every any all no one two three some'.split(' '));
/** A last word that is a participle, a gerund or an adverb (`written`, `existing`, `quickly`) waits for the word that follows it, so a word-level cut never ends on one. */
const OPEN_ENDING = /(?:ed|ing|ly)$/;

const bareWord = (word: string): string => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();

/**
 * Whether a word-level cut leaves a complete phrase (a cut inside a sentence has no clause mark to rest on). Complete is: the kept text ends with a closed bracket; or the next word is a
 * coordinator or `of` (`PHRASE_BOUNDARY`); or the next word opens a new phrase (`OPEN_BOUNDARY`) and one of the two words before the last kept word is a determiner, so the last words are
 * a noun phrase (`the entry points`, `a DESIGN.md design system`) and not a verb that still waits for its object (`version run`, `marks`) or an adjective that waits for its noun (`critical`).
 */
function completeCut(head: string, next: string): boolean {
  if (/[)\]]$/.test(head)) return true;
  if (PHRASE_BOUNDARY.has(next)) return true;
  if (!OPEN_BOUNDARY.has(next)) return false;
  const words = head.split(' ').map(bareWord);
  return words.slice(-3, -1).some((word) => DETERMINERS.has(word));
}

/** The sentences of a text: split after `.`, `!` or `?` and white space when an upper-case letter, a digit, a bracket, a quote or a backtick follows; never inside backticks. */
function sentencesOf(text: string): string[] {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  const out: string[] = [];
  let start = 0;
  let code = false;
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i] as string;
    if (char === '`') code = !code;
    if (!code && char === ' ' && /[.!?]/.test(chars[i - 1] ?? '') && SENTENCE_START.test(chars[i + 1] ?? '')) {
      out.push(chars.slice(start, i).join(''));
      start = i + 1;
    }
  }
  const last = chars.slice(start).join('');
  if (last !== '') out.push(last);
  return out;
}

interface Cut { readonly head: string; readonly kind: 'clause' | 'word'; readonly close: string; readonly next: string }

/** Where a sentence can be closed early: at a clause mark (`,` `;` `:` before a space, a spaced dash, the space before a bracket) or at any other space; never inside backticks. `close` holds the closing brackets still open there; `next` the word that the cut leaves out. */
function cutsOf(sentence: string): Cut[] {
  const chars = Array.from(sentence);
  const cuts: Cut[] = [];
  const open: string[] = [];
  let code = false;
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i] as string;
    if (char === '`') { code = !code; continue; }
    if (code) continue;
    if (char === '(' || char === '[') open.push(char === '(' ? ')' : ']');
    else if ((char === ')' || char === ']') && open.length > 0) open.pop();
    const close = open.slice().reverse().join('');
    const head = chars.slice(0, i).join('');
    const next = (chars.slice(i + 1).join('').split(' ')[0] ?? '').replace(/[^\p{L}\p{N}]+$/u, '').toLowerCase();
    if (chars[i + 1] === ' ' && CLAUSE_BEFORE_SPACE.test(char)) cuts.push({ head, kind: 'clause', close, next });
    else if (char === ' ' && /[-—–]/.test(chars[i + 1] ?? '') && chars[i + 2] === ' ') cuts.push({ head, kind: 'clause', close, next });
    else if (char === ' ') cuts.push({ head, kind: chars[i + 1] === '(' || chars[i + 1] === '[' ? 'clause' : 'word', close, next });
  }
  return cuts;
}

/** A closed text: trailing marks and spaces removed, then a full stop unless the text already ends with `.`, `!` or `?`. */
const closed = (text: string): string => {
  const bare = text.replace(/[\s,;:\-—–([]+$/, '');
  return /[.!?]$/.test(bare) ? bare : `${bare}.`;
};

/**
 * The description of a synced page, from its lead (`texts[0]`) and the plain text of the paragraphs that follow it (ADR 0014 point 6). Whole sentences in order while the text stays at
 * most 160 characters, stopping as soon as it holds 120. When the sentence that crosses 160 cannot be taken whole it is closed early: at a clause mark first, then at a phrase boundary
 * (`completeCut`: before `and`, `or`, `of`, after a closed bracket, or after a noun phrase), never after a function word or a verb that waits for its object, with a full stop and any open bracket closed, never inside a backtick span; of the candidates of 120 to 160 characters the one cut at a clause mark outside a bracket wins, then a clause
 * mark inside one, then a word outside, then a word inside, and the longest within a rank. No candidate (or all texts together under 120 characters) throws and names the page.
 */
export function deriveDescription(page: string, texts: readonly string[]): string {
  const sentences = texts.flatMap(sentencesOf);
  let taken = '';
  let next = 0;
  for (; next < sentences.length; next++) {
    const joined = taken === '' ? (sentences[next] as string) : `${taken} ${sentences[next]}`;
    if (charCount(joined) > DESCRIPTION_MAX) break;
    taken = joined;
    if (charCount(taken) >= DESCRIPTION_MIN) {
      const whole = closed(taken);
      if (charCount(whole) <= DESCRIPTION_MAX) return whole;
    }
  }
  if (next < sentences.length) {
    const prefix = taken === '' ? '' : `${taken} `;
    const candidates = cutsOf(sentences[next] as string)
      .map((cut) => {
        const head = cut.head.replace(/[\s,;:\-—–([]+$/, '');
        const last = (head.split(' ').pop() ?? '').toLowerCase();
        return { text: `${prefix}${head}${cut.close}.`, kind: cut.kind, bracket: cut.close !== '', last, complete: completeCut(head, cut.next) };
      })
      .filter((c) => charCount(c.text) >= DESCRIPTION_MIN && charCount(c.text) <= DESCRIPTION_MAX && !FUNCTION_WORDS.has(c.last) && (c.kind === 'clause' || (c.complete && !OPEN_ENDING.test(c.last))));
    const rank = (c: { kind: string; bracket: boolean }): number => (c.kind === 'clause' ? 0 : 2) + (c.bracket ? 1 : 0);
    candidates.sort((a, b) => rank(a) - rank(b) || charCount(b.text) - charCount(a.text));
    if (candidates[0] !== undefined) return candidates[0].text;
  }
  throw new Error(`${page}: no description of ${DESCRIPTION_MIN} to ${DESCRIPTION_MAX} characters can be derived`);
}

/** The `og:title` and `twitter:title` of a page (ADR 0014 point 5): the home pages the name and phrase, every other page its title and ` · proofline`. `<title>` is `buildTitle`'s and unchanged. */
export function buildOgTitle(page: string, lang: Lang, title: PageTitle, onWarn: (message: string) => void = warn): string {
  if (title.kind === 'home') {
    if (page !== HOME[lang]) throw new Error(`${page}: only the home page "${HOME[lang]}" uses the home title`);
    return brand(lang);
  }
  const text = title.kind === 'site' ? title.text : title.h1;
  if (text.trim() === '') throw new Error(`${page}: the page title is empty`);
  const result = `${text} · ${NAME}`;
  const length = charCount(result);
  if (length > OG_TITLE_MAX) {
    if (title.kind === 'site') throw new Error(`${page}: og:title is ${length} characters, the limit is ${OG_TITLE_MAX}`);
    onWarn(`${page}: og:title is ${length} characters, above ${OG_TITLE_MAX}`);
  }
  return result;
}

/** The schema.org WebSite block of a home page; `<` is escaped so the text can never close its script element. */
export function websiteJsonLd(page: string, lang: Lang): string {
  const json = JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebSite', name: brand(lang), url: absoluteUrl(page) });
  return json.replace(/</g, '\\u003c');
}

export interface HeadMeta {
  /** The `<title>` text. */
  title: string;
  /** The checked description: `description`, `og:description` and `twitter:description` print this one string. */
  description: string;
  ogTitle: string;
  /** Equal to the canonical link and printed exactly when it is; null in a closed build. */
  ogUrl: string | null;
  ogType: 'website' | 'article';
  ogSiteName: string;
  ogLocale: string;
  /** The other locale, only when the page has a translation pair (the condition of the hreflang links). */
  ogLocaleAlternate: string | null;
  ogImage: string;
  ogImageWidth: number;
  ogImageHeight: number;
  ogImageType: string;
  ogImageAlt: string;
  twitterCard: 'summary_large_image';
  twitterTitle: string;
  twitterDescription: string;
  twitterImage: string;
  twitterImageAlt: string;
  jsonLd: string | null;
}

/** Every value the head prints, built once: the tags print these strings and nothing else computes a value. */
export function buildHead(
  input: { page: string; lang: Lang; title: PageTitle; description: string; card: OgCard; canonical: string | null; paired: boolean },
  onWarn: (message: string) => void = warn,
): HeadMeta {
  const { page, lang } = input;
  const description = checkDescription(page, lang, input.description);
  const ogTitle = buildOgTitle(page, lang, input.title, onWarn);
  const image = absoluteUrl(ogImagePath(page));
  return {
    title: buildTitle(page, lang, input.title, onWarn),
    description,
    ogTitle,
    ogUrl: input.canonical,
    ogType: page.startsWith('/docs/') || page.startsWith('/tr/docs/') ? 'article' : 'website',
    ogSiteName: NAME,
    ogLocale: OG_LOCALE[lang],
    ogLocaleAlternate: input.paired ? OG_LOCALE[lang === 'en' ? 'tr' : 'en'] : null,
    ogImage: image,
    ogImageWidth: OG_IMAGE_WIDTH,
    ogImageHeight: OG_IMAGE_HEIGHT,
    ogImageType: OG_IMAGE_TYPE,
    ogImageAlt: input.card.alt,
    twitterCard: 'summary_large_image',
    twitterTitle: ogTitle,
    twitterDescription: description,
    twitterImage: image,
    twitterImageAlt: input.card.alt,
    jsonLd: page === HOME[lang] ? websiteJsonLd(page, lang) : null,
  };
}
