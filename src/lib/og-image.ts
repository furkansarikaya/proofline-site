// The preview image template (T-1, ADR 0014): one 1200x630 card, rendered at build time. Satori turns an element tree into an SVG (text becomes paths, so no font is needed after it)
// and resvg turns that SVG into a PNG. The look is the marketing hero cut out as a still frame (docs/design: the frame ground, the 12-column hairlines, the wordmark, the
// gate drawing of PipelineDiagram.astro), every colour read from the dark rule of src/styles/tokens.css and the fonts the committed WOFF2 files of public/fonts. Nothing is
// drawn by hand per page: `renderOgImage(card)` is the only entry, the card says what to print (src/lib/og-card.ts). A glyph no loaded font holds, or a title that fits no
// size, throws and fails the build; nothing is clipped or cut with an ellipsis. Erasable TypeScript only and relative imports spelled with `.ts`.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from './meta.ts';
import type { OgCard } from './meta.ts';
import { BRAND_MARK } from './nav.ts';
import {
  SLAB_STILL, STEP, VIEW, belt, beltDash, blockX, blockY, check, crossAcross, crossAlong, exitTop, exitX, gates, slab, taskX, taskY,
} from './pipeline-geometry.ts';
import type { Box } from './pipeline-geometry.ts';

export interface DarkTokens {
  readonly frame: string;
  readonly ink: string;
  readonly muted: string;
  readonly accent: string;
  readonly block: string;
  readonly grid: string;
}

const TOKEN_NAMES = ['frame', 'ink', 'muted', 'accent', 'block', 'grid'] as const;

/** The six dark token values of a stylesheet text: the `:root[data-theme="dark"]` rule, `--name: value;` lines. A missing rule or token throws, so a renamed token fails the build. */
export function parseDarkTokens(css: string): DarkTokens {
  const rule = /:root\[data-theme="dark"\]\s*\{([^}]*)\}/.exec(css);
  if (rule === null) throw new Error('og image: tokens.css has no :root[data-theme="dark"] rule');
  const values = new Map<string, string>();
  for (const line of (rule[1] as string).matchAll(/--([a-z-]+):\s*([^;]+);/g)) values.set(line[1] as string, (line[2] as string).trim());
  const out: Record<string, string> = {};
  for (const name of TOKEN_NAMES) {
    const value = values.get(name);
    if (value === undefined) throw new Error(`og image: the dark rule of tokens.css is missing --${name}`);
    out[name] = value;
  }
  return out as unknown as DarkTokens;
}

/** The dark tokens of src/styles/tokens.css under the working folder. */
export function darkTokens(root: string = process.cwd()): DarkTokens {
  return parseDarkTokens(readFileSync(join(root, 'src', 'styles', 'tokens.css'), 'utf8'));
}

// ---- the gate drawing ---------------------------------------------------------------------------------------------------------------
// The still frame of pipeline.css with its paint resolved to the dark tokens (a class and var() are not applied by Satori or resvg), strokes raised from 1.1 to 1.8 units so the
// line art survives the scale. Only paths: the labels are Satori text (gateLabels), so resvg never draws a glyph.
const STROKE = 1.8;
const LEADER = 1.6;
const MARK = 3.2;

const rounded = (value: number): number => Math.round(value * 10) / 10;

/** The static SVG of the drawing (850 by 600 units): belt, the five gates, the blocked slab at the review gate and the finished slab at the exit. No class, var(), text, gradient or filter. */
export function gatesSvg(tokens: DarkTokens): string {
  const { frame, ink, accent, block } = tokens;
  const face = (points: string): string => `<polygon points="${points}" fill="${frame}" stroke="${ink}" stroke-width="${STROKE}" stroke-linejoin="round"/>`;
  const shade = (points: string, opacity: number): string => `<polygon points="${points}" fill="${ink}" fill-opacity="${opacity}"/>`;
  const top = (points: string, fill: string, opacity?: number): string =>
    `<polygon points="${points}" fill="${fill}"${opacity === undefined ? '' : ` fill-opacity="${opacity}"`} stroke="${ink}" stroke-width="${STROKE}" stroke-linejoin="round"/>`;
  const faces = (b: Box, topFill: string = frame, topOpacity?: number): string =>
    face(b.left) + shade(b.left, 0.1) + face(b.right) + shade(b.right, 0.2) + top(b.top, topFill, topOpacity);
  const leader = (x1: number, y1: number, x2: number, y2: number): string =>
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${ink}" stroke-opacity="0.6" stroke-width="${LEADER}"/>`;
  const slabAt = (step: number): string => `translate(${rounded(step * STEP.x)} ${rounded(-step * STEP.y)})`;
  const markLine = (points: string, join: string): string => `<polyline points="${points}" fill="none" stroke="${frame}" stroke-width="${MARK}" stroke-linecap="square" stroke-linejoin="${join}"/>`;

  const parts: string[] = [];
  // Belt: its top is an ink tint over the ground, with the dashed centre line.
  parts.push(face(belt.left) + shade(belt.left, 0.1) + face(belt.right) + shade(belt.right, 0.2) + top(belt.top, ink, 0.05));
  parts.push(`<polyline points="${beltDash}" fill="none" stroke="${ink}" stroke-opacity="0.5" stroke-width="${STROKE}" stroke-dasharray="3 6"/>`);
  for (const g of gates) parts.push(faces(g.back));
  // The finished slab at the exit (accent top and a check mark), then the blocked slab at the review gate (block top and a cross).
  parts.push(`<g transform="${slabAt(SLAB_STILL.finished.step)}">${faces(slab)}${top(slab.top, accent)}${markLine(check, 'miter')}</g>`);
  parts.push(`<g transform="${slabAt(SLAB_STILL.blocked.step)}">${faces(slab)}${top(slab.top, block)}${markLine(crossAlong, 'miter')}${markLine(crossAcross, 'miter')}</g>`);
  for (const g of gates) parts.push(faces(g.front) + faces(g.lintel));
  parts.push(leader(taskX, taskY - 80, taskX, taskY - 52));
  for (const g of gates) parts.push(leader(g.leaderX, g.leaderBottom, g.leaderX, g.leaderTop));
  parts.push(leader(exitX, exitTop - 8, exitX, 52));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${VIEW.width}" height="${VIEW.height}" viewBox="0 0 ${VIEW.width} ${VIEW.height}">${parts.join('')}</svg>`;
}

// ---- the card layout (px of the 1200 by 630 image, docs of design/UI.md) ---------------------------------------------------------------
const HAIRLINES = [50, 142, 233, 325, 417, 508, 600, 692, 783, 875, 967, 1058, 1149];
const BOX = { x: 602, y: 185, scale: 0.6353 };
const COLUMN = { x: 74, width: 510, bottom: 556 };
const WORDMARK = { x: 74, y: 74, size: 34, gap: 14 };
const SECTION_SIZE = 26;
const SECTION_GAP = 20;
const LADDER = [72, 64, 56, 48, 44];
const LABEL_SIZE = 15;
/** Where the baseline of JetBrains Mono sits in a line box of its own height (ascent 1.02, descent 0.3): top of the box = baseline y - this * size. */
const MONO_BASELINE = 0.86;

const HEADLINE_FONT = 'Stack Sans Headline, Stack Sans Headline Ext';
const MONO_FONT = 'JetBrains Mono, JetBrains Mono Ext';

export interface GateLabel {
  /** The text as printed: `01 PLAN`, `TASK`, `CODE_DONE`. */
  readonly text: string;
  /** The number of a gate (`01`), drawn dimmer; null for the other labels. */
  readonly n: string | null;
  readonly word: string;
  /** The anchor point in image px: `end` labels finish at x, `middle` labels are centred on it; y is the baseline. */
  readonly x: number;
  readonly y: number;
  readonly anchor: 'end' | 'middle';
  readonly opacity: number;
}

const placeX = (x: number): number => Math.round((BOX.x + BOX.scale * x) * 10) / 10;
const placeY = (y: number): number => Math.round((BOX.y + BOX.scale * y) * 10) / 10;

/** The eight labels of the hero drawing placed from the geometry anchors (x' = 602 + 0.6353 x, y' = 185 + 0.6353 y), in the order of the page: TASK, the five gates, CODE_DONE, BLOCKED. */
export function gateLabels(): GateLabel[] {
  const [blockStillX, blockStillY] = [blockX + SLAB_STILL.blocked.step * STEP.x, blockY + 46 - SLAB_STILL.blocked.step * STEP.y]; // the label belongs to the blocked slab group
  const label = (word: string, x: number, y: number, anchor: 'end' | 'middle', opacity = 1, n: string | null = null): GateLabel => ({
    text: n === null ? word : `${n} ${word}`, n, word, x: placeX(x), y: placeY(y), anchor, opacity,
  });
  return [
    label('TASK', taskX, taskY - 90, 'middle', 0.75),
    ...gates.map((g) => label(g.name, g.labelX, g.labelY, 'end', 1, g.n)),
    label('CODE_DONE', 842, 44, 'end'),
    label('BLOCKED', blockStillX, blockStillY, 'middle'),
  ];
}

/** The section word in capitals, uppercased with the rule of the card language (the Turkish dotted and dotless i differ), never with CSS. */
export function sectionLabel(card: { readonly lang: string; readonly section: string }): string {
  return card.section.toLocaleUpperCase(card.lang === 'tr' ? 'tr' : 'en');
}

// ---- title fitting ------------------------------------------------------------------------------------------------------------------
const WIDE = /[A-ZÇĞİÖŞÜ0-9MW]/;
/** A conservative advance of a word in em: 0.56 per character, 0.62 for capitals, digits, M and W. A space counts 0.56 too. */
const advance = (text: string): number => Array.from(text).reduce((sum, char) => sum + (WIDE.test(char) ? 0.62 : 0.56), 0);

/** The lines the estimate wraps a text into at `size`, or null when one word is wider than the column. */
function estimateLines(text: string, size: number): number | null {
  const room = COLUMN.width / size;
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter((w) => w !== '')) {
    const width = advance(word);
    if (width > room) return null;
    if (used === 0) used = width;
    else if (used + 0.56 + width <= room) used += 0.56 + width;
    else { lines += 1; used = width; }
  }
  return lines;
}

/**
 * The largest size of the ladder (72, 64, 56, 48, 44) at which every part, each starting a new line, wraps inside the column in at most `maxLines` lines in all; with `firstOneLine`
 * the first part must also stay on one line (the muted part of a home headline). No size fits: `og image: title does not fit (<page>)`, never a clipped or ellipsised title.
 */
export function fitSize(parts: readonly string[], page: string, maxLines: number, firstOneLine = false): number {
  for (const size of LADDER) {
    const lines = parts.map((part) => estimateLines(part, size));
    if (lines.some((count) => count === null)) continue;
    if (firstOneLine && lines[0] !== 1) continue;
    if ((lines as number[]).reduce((sum, count) => sum + count, 0) <= maxLines) return size;
  }
  throw new Error(`og image: title does not fit (${page})`);
}

// ---- the element tree ---------------------------------------------------------------------------------------------------------------
interface Node {
  type: string;
  props: { style?: Record<string, unknown>; children?: unknown; [key: string]: unknown };
}

const dataUri = (svg: string): string => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const el = (type: string, style: Record<string, unknown>, children?: unknown, extra: Record<string, unknown> = {}): Node => ({ type, props: { style, ...(children === undefined ? {} : { children }), ...extra } });

function labelNode(label: GateLabel, tokens: DarkTokens): Node {
  const top = Math.round((label.y - MONO_BASELINE * LABEL_SIZE) * 10) / 10;
  const base = { display: 'flex', position: 'absolute', top, height: LABEL_SIZE, fontFamily: MONO_FONT, fontWeight: 500, fontSize: LABEL_SIZE, lineHeight: `${LABEL_SIZE}px`, letterSpacing: 0.3, color: tokens.ink, whiteSpace: 'nowrap' };
  const text = label.n === null ? label.word : [el('div', { display: 'flex', opacity: 0.6, marginRight: 9.3 }, label.n), el('div', { display: 'flex' }, label.word)];
  const place = label.anchor === 'end' ? { right: Math.round((OG_IMAGE_WIDTH - label.x) * 10) / 10 } : { left: Math.round((label.x - 60) * 10) / 10, width: 120, justifyContent: 'center' };
  return el('div', { ...base, ...place, ...(label.opacity === 1 ? {} : { opacity: label.opacity }) }, text);
}

/** The element tree of a card: hairlines, wordmark, the text column, the gate drawing and its labels. Plain objects (no JSX, no React). */
export function cardTree(card: OgCard, tokens: DarkTokens = darkTokens()): Node {
  const children: Node[] = [];
  for (const x of HAIRLINES) children.push(el('div', { position: 'absolute', left: x, top: 0, width: 1, height: OG_IMAGE_HEIGHT, backgroundColor: tokens.grid }));

  const mark = `<svg xmlns="http://www.w3.org/2000/svg" width="${WORDMARK.size}" height="${WORDMARK.size}" viewBox="0 0 22 22"><path d="${BRAND_MARK}" fill="none" stroke="${tokens.ink}" stroke-width="1.6"/></svg>`;
  children.push(el('img', { position: 'absolute', left: WORDMARK.x, top: WORDMARK.y }, undefined, { src: dataUri(mark), width: WORDMARK.size, height: WORDMARK.size }));
  children.push(el('div', {
    display: 'flex', position: 'absolute', left: WORDMARK.x + WORDMARK.size + WORDMARK.gap, top: WORDMARK.y, height: WORDMARK.size, alignItems: 'center',
    fontFamily: HEADLINE_FONT, fontWeight: 400, fontSize: WORDMARK.size, lineHeight: `${WORDMARK.size}px`, letterSpacing: -0.01 * WORDMARK.size, color: tokens.ink, whiteSpace: 'nowrap',
  }, 'proofline'));

  const column = { display: 'flex', flexDirection: 'column', position: 'absolute', left: COLUMN.x, bottom: OG_IMAGE_HEIGHT - COLUMN.bottom, width: COLUMN.width };
  const text = (size: number, color: string, value: string): Node =>
    el('div', { display: 'flex', fontFamily: HEADLINE_FONT, fontWeight: 400, fontSize: size, lineHeight: 1.08, letterSpacing: -0.028 * size, color }, value);
  if (card.kind === 'home') {
    const size = fitSize([card.muted, card.ink], card.page, 4, true);
    children.push(el('div', column, [text(size, tokens.muted, card.muted), text(size, tokens.ink, card.ink)]));
  } else {
    const size = fitSize([card.title], card.page, 3);
    const section = el('div', {
      display: 'flex', fontFamily: MONO_FONT, fontWeight: 500, fontSize: SECTION_SIZE, lineHeight: `${SECTION_SIZE}px`, letterSpacing: 0.12 * SECTION_SIZE, color: tokens.muted, marginBottom: SECTION_GAP,
    }, sectionLabel(card));
    children.push(el('div', column, [section, text(size, tokens.ink, card.title)]));
  }

  const width = Math.round(VIEW.width * BOX.scale * 10) / 10;
  const height = Math.round(VIEW.height * BOX.scale * 10) / 10;
  children.push(el('img', { position: 'absolute', left: BOX.x, top: BOX.y }, undefined, { src: dataUri(gatesSvg(tokens)), width, height }));
  for (const label of gateLabels()) children.push(labelNode(label, tokens));

  return el('div', { display: 'flex', position: 'relative', width: OG_IMAGE_WIDTH, height: OG_IMAGE_HEIGHT, backgroundColor: tokens.frame }, children);
}

// ---- fonts, cache and render --------------------------------------------------------------------------------------------------------
const FONT_FILES = [
  { name: 'Stack Sans Headline', file: 'stack-sans-headline-latin-400.woff2', weight: 400 },
  { name: 'Stack Sans Headline Ext', file: 'stack-sans-headline-latin-ext-400.woff2', weight: 400 },
  { name: 'JetBrains Mono', file: 'jetbrains-mono-latin-500.woff2', weight: 500 },
  { name: 'JetBrains Mono Ext', file: 'jetbrains-mono-latin-ext-500.woff2', weight: 500 },
] as const;

interface Loaded {
  readonly fonts: { name: string; data: Buffer; weight: 400 | 500; style: 'normal' }[];
  readonly fingerprint: string;
}

let loaded: { root: string; value: Loaded } | null = null;

/** The four committed WOFF2 files of public/fonts (the latin and latin-ext subset of each family; Satori resolves one file for each name, so the second subset is a second family name listed after the first). */
function loadFonts(): Loaded {
  const root = process.cwd();
  if (loaded === null || loaded.root !== root) {
    const fonts = FONT_FILES.map((font) => ({ name: font.name, data: readFileSync(join(root, 'public', 'fonts', font.file)), weight: font.weight as 400 | 500, style: 'normal' as const }));
    const hash = createHash('sha256');
    for (const font of fonts) hash.update(font.data);
    loaded = { root, value: { fonts, fingerprint: hash.digest('hex') } };
  }
  return loaded.value;
}

/** The version of an installed package, read from its package.json under the working folder. */
function versionOf(name: string): string {
  return (JSON.parse(readFileSync(join(process.cwd(), 'node_modules', name, 'package.json'), 'utf8')) as { version: string }).version;
}

/** The disposable render cache: under node_modules/.astro, which `scripts/check-dist.mjs` removes before a determinism build. */
export function ogCacheDir(): string {
  return join(process.cwd(), 'node_modules', '.astro', 'proofline-og');
}

/** The cache key of a card: its element tree (every text, style and the drawing), the font files, both renderer versions, the render options and the platform. */
function cacheKey(card: OgCard): string {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(cardTree(card)));
  hash.update(loadFonts().fingerprint);
  hash.update(`satori ${versionOf('satori')} resvg ${versionOf('@resvg/resvg-js')} ${OG_IMAGE_WIDTH}x${OG_IMAGE_HEIGHT} original ${process.platform} ${process.arch}`);
  return hash.digest('hex');
}

/** The cache file of a card. */
export function cachePath(card: OgCard): string {
  return join(ogCacheDir(), `${cacheKey(card)}.png`);
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** True for a whole PNG file of exactly the image size: the signature, chunks whose lengths and CRC check, an IHDR of the image size first and an IEND that ends the file exactly. A file cut
 *  anywhere, changed in a byte or followed by other bytes is no card, so a half-written or damaged cache file is drawn again and never shipped. */
function isCard(bytes: Buffer): boolean {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(SIGNATURE)) return false;
  let at = 8;
  let first = true;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > bytes.length) return false;
    const type = bytes.subarray(at + 4, at + 8).toString('latin1');
    if (crc32(bytes.subarray(at + 4, at + 8 + length)) !== bytes.readUInt32BE(at + 8 + length)) return false;
    if (first) {
      if (type !== 'IHDR' || length !== 13 || bytes.readUInt32BE(at + 8) !== OG_IMAGE_WIDTH || bytes.readUInt32BE(at + 12) !== OG_IMAGE_HEIGHT) return false;
      first = false;
    }
    if (type === 'IEND') return length === 0 && end === bytes.length;
    at = end;
  }
  return false;
}

async function draw(card: OgCard): Promise<Buffer> {
  const missing: string[] = [];
  const svg = await satori(cardTree(card) as unknown as Parameters<typeof satori>[0], {
    width: OG_IMAGE_WIDTH,
    height: OG_IMAGE_HEIGHT,
    fonts: loadFonts().fonts,
    // Called for a character no loaded font holds: the build stops and names the segment and the page.
    loadAdditionalAsset: async (_code: string, segment: string) => {
      missing.push(segment);
      throw new Error(`og image: no font holds "${segment}" (${card.page})`);
    },
  });
  if (missing.length > 0) throw new Error(`og image: no font holds "${missing[0]}" (${card.page})`);
  return Buffer.from(new Resvg(svg, { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } }).render().asPng());
}

/**
 * The PNG of a card, 1200 by 630. With the cache on (the default) a good file of the same inputs is returned as it is and a new render is written to a temporary file and renamed,
 * so two builds at the same time never read a half-written file; a file that is no PNG of the image size is ignored and drawn again.
 */
export async function renderOgImage(card: OgCard, options: { cache?: boolean } = {}): Promise<Uint8Array> {
  if (options.cache === false) return draw(card);
  const file = cachePath(card);
  if (existsSync(file)) {
    const stored = readFileSync(file);
    if (isCard(stored)) return stored;
  }
  const bytes = await draw(card);
  mkdirSync(ogCacheDir(), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, bytes);
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  return bytes;
}
