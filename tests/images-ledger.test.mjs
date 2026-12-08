// The design image ledger (docs/design/IMAGES.md): the format of the visual-proof skill is two Markdown tables, `## Images` and `## Fonts`, one row for each file. A row is valid
// only with a non-empty file, licence and credit (images) or source (fonts). The font files are read from public/fonts, never from a list written here, so a font that is added
// without a row fails this test.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = 'docs/design/IMAGES.md';
const FONT_DIR = 'public/fonts';
/** The columns of the two tables, as the visual-proof skill reads them. */
const COLUMNS = { images: ['file', 'source_url', 'license', 'credit', 'used_in'], fonts: ['file', 'family', 'license', 'source', 'used_in'] };

const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());

/** The ledger as `{ images, fonts, text }`: the data rows of each table as objects keyed by the column names, the header and separator rows left out. */
function readLedger() {
  assert.ok(existsSync(join(root, LEDGER)), `${LEDGER} exists`);
  const text = readFileSync(join(root, LEDGER), 'utf8');
  const out = { images: [], fonts: [], headers: { images: null, fonts: null }, text };
  let section = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const name = heading[1].trim().toLowerCase();
      section = name === 'images' ? 'images' : name === 'fonts' ? 'fonts' : null;
      continue;
    }
    if (section === null || !/^\s*\|/.test(line)) continue;
    const cells = cellsOf(line);
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;
    if (out.headers[section] === null) {
      out.headers[section] = cells.map((cell) => cell.toLowerCase().replace(/[\s-]+/g, '_'));
      continue;
    }
    out[section].push(Object.fromEntries(out.headers[section].map((name, i) => [name, cells[i] ?? ''])));
  }
  return out;
}

/** The first line of a licence text names the project address between parentheses. */
function addressOf(licenceFile) {
  const first = readFileSync(join(root, FONT_DIR, licenceFile), 'utf8').split('\n')[0];
  const match = /\((https:\/\/[^)\s]+)\)/.exec(first);
  assert.ok(match, `${licenceFile}: the first line holds a project address`);
  return match[1];
}

it('the image ledger has one font row for every woff2 file with a file, OFL-1.1 licence and source', () => {
  const ledger = readLedger();
  assert.deepEqual(ledger.headers.fonts, COLUMNS.fonts, 'the ## Fonts table has the columns of the ledger format');
  const files = readdirSync(join(root, FONT_DIR)).filter((name) => name.endsWith('.woff2')).sort();
  assert.ok(files.length >= 10, `${FONT_DIR} holds the font files (${files.length})`);
  for (const name of files) {
    const rows = ledger.fonts.filter((row) => row.file === `fonts/${name}`);
    assert.equal(rows.length, 1, `${name}: exactly one font row, written as fonts/${name}`);
    const [row] = rows;
    for (const column of ['file', 'family', 'license', 'source', 'used_in']) assert.notEqual(row[column], '', `${name}: the ${column} cell is not empty`);
    assert.equal(row.license, 'OFL-1.1', `${name}: the licence is OFL-1.1`);
    const licence = `OFL-${name.replace(/-(?:latin|latin-ext)-\d+\.woff2$/, '')}.txt`;
    assert.ok(existsSync(join(root, FONT_DIR, licence)), `${name}: the licence text ${licence} exists`);
    assert.equal(row.source, addressOf(licence), `${name}: the source is the address on the first line of ${licence}`);
  }
  assert.equal(ledger.fonts.length, files.length, 'the ledger holds no font row without a file');
});

it('the ledger describes the generated preview images', () => {
  const ledger = readLedger();
  assert.deepEqual(ledger.headers.images, COLUMNS.images, 'the ## Images table has the columns of the ledger format');
  assert.deepEqual(ledger.images, [], 'no raster image is rendered on a page, so the ## Images table has no row');
  assert.match(ledger.text, /no raster image is rendered on a page/i, 'a line says that no raster image is rendered on a page');
  assert.match(ledger.text, /generated at build time by `src\/lib\/og-image\.ts`[^\n]*used only in `og:image`/, 'a line says the preview images are generated at build time and used only in og:image');
  assert.match(ledger.text, /no PNG file is committed/, 'a line says no PNG file is committed');
  assert.doesNotMatch(ledger.text, /`public\/og-default\.png`/, 'the ledger no longer names the static placeholder');
  // The four font files the generated images read are named in their rows (used_in), so a font row cannot be dropped while the image module still needs it.
  const read = ledger.fonts.filter((row) => row.used_in.includes('src/lib/og-image.ts')).map((row) => row.file).sort();
  assert.deepEqual(read, ['fonts/jetbrains-mono-latin-500.woff2', 'fonts/jetbrains-mono-latin-ext-500.woff2', 'fonts/stack-sans-headline-latin-400.woff2', 'fonts/stack-sans-headline-latin-ext-400.woff2'], 'the four font files of the preview images name src/lib/og-image.ts');
});
