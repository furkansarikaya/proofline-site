// Node tests for the content components of the docs surface (TASK-053, GH-44, AC-11 to AC-14): src/lib/docs-enhance.ts rewrites the html of the transform once, so a
// fence gets a box with a copy button, a table gets a focusable region and a heading of level 2 to 4 gets an anchor. The language words of the fences come from
// src/lib/synced.ts (the transform drops them). The tests read the fixture archive tests/fixtures/docs/archive.json; the look is measured in tests/browser/docs-components.mjs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { enhance } from '../src/lib/docs-enhance.ts';
import { fenceLanguages } from '../src/lib/synced.ts';
import { transformDocument } from '../scripts/lib/transform.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const archive = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'docs', 'archive.json'), 'utf8'));

/** The html after the H1 of a Markdown source, as the page holds it, and the fence words of the same source. */
function parts(source, path = 'docs/concepts/x.md') {
  const page = transformDocument(path, source);
  const html = page.html.slice(page.html.indexOf('</h1>') + '</h1>'.length);
  return { html, fences: fenceLanguages(source) };
}
const $of = (html) => load(html, null, false);
const WORKFLOW = archive.files['docs/concepts/workflow.md'];

describe('docs enhance', () => {
  it('docs enhance: blocks, tables and headings are rewritten once', () => {
    const { html, fences } = parts(WORKFLOW);
    const out = enhance(html, { lang: 'en', fences });
    const $ = $of(out);
    assert.equal($('div.code').length, 4, 'one box for each of the four fences');
    assert.equal($('div.code > pre').length, 4, 'and each box holds its one pre');
    assert.equal($('pre').length, 4, 'no pre outside a box');
    assert.equal($('table').length, 1);
    assert.equal($('div[role="region"]').length, 1, 'one region for the one table');
    assert.equal($('div[role="region"] > table').length, 1, 'the region holds the table');
    const headings = $of(html)('h2, h3, h4').length;
    assert.equal(headings, 6, 'the fixture page holds six headings of level 2 to 4');
    assert.equal($('h2 > a.h-a, h3 > a.h-a, h4 > a.h-a').length, headings, 'one anchor for each heading of level 2 to 4');
    assert.equal($('a.h-a').length, headings, 'and no other anchor');
    assert.equal($('button.copy').length, 4, 'one copy button for each box');

    // the text of the page is the same once the texts of the buttons and the anchors are taken out
    const before = $of(html).root().text();
    $('button.copy, a.h-a').remove();
    assert.equal($.root().text(), before, 'the text content is unchanged');
    // a second look at a page with no block, no table and no heading changes nothing
    const plain = '<p>One paragraph with <code>inline code</code>.</p>\n<ul>\n<li>item</li>\n</ul>';
    assert.equal(enhance(plain, { lang: 'en', fences: [] }), plain, 'html without the three kinds is returned as it is');
  });

  it('docs enhance: a fence gets a box, a focusable pre and a copy button', () => {
    const { html, fences } = parts(WORKFLOW);
    assert.deepEqual(fences, ['', 'bash', 'json', 'sh'], 'the words in the order of the document: none, bash, json and the tilde fence sh');
    for (const [lang, name, label, done, fail] of [
      ['en', 'Copy this code', 'Copy', 'Copied', 'Could not copy; the code is selected, copy it by hand'],
      ['tr', 'Bu kodu kopyala', 'Kopyala', 'Kopyalandı', 'Kopyalanamadı; kod seçildi, elle kopyala'],
    ]) {
      const $ = $of(enhance(html, { lang, fences }));
      const boxes = $('div.code').toArray();
      assert.equal(boxes.length, 4);
      for (const box of boxes) {
        const button = $(box).children('button.copy');
        assert.equal(button.length, 1, `${lang}: one button in the box`);
        assert.equal(button.attr('type'), 'button');
        assert.equal(button.attr('aria-label'), name, `${lang}: the name of the button`);
        assert.equal(button.text(), label, `${lang}: the visible text of the button`);
        assert.equal(button.attr('data-done'), done, `${lang}: the copied message`);
        assert.equal(button.attr('data-fail'), fail, `${lang}: the refused message`);
        assert.equal(button.next().prop('tagName'), 'PRE', `${lang}: the button comes before the pre`);
        assert.equal($(box).children('pre').attr('tabindex'), '0', `${lang}: the pre is focusable`);
        assert.equal($(box).find('code').length, 1);
        assert.ok(!$(box).find('code').text().includes(label), `${lang}: the button text is not inside the code`);
      }
      // the wrapping hook: bash and the tilde sh carry it, the fence with no word and json do not
      assert.deepEqual(boxes.map((box) => $(box).hasClass('code-wrap')), [false, true, false, true], `${lang}: only the command blocks wrap`);
    }
    // the code text is the source text
    const $ = $of(enhance(html, { lang: 'en', fences }));
    const codes = $('div.code code').toArray().map((code) => $(code).text());
    assert.equal(codes[1], `${archive.files['docs/concepts/workflow.md'].split('```bash\n')[1].split('\n```')[0]}\n`, 'the text of the bash code equals the fenced source');
    assert.ok(codes[2].startsWith('{"name": "fixture"'));

    // four fences of mixed order keep their own words: bash, none, json, an unknown word
    const mixed = parts('# T\n\nText of the page.\n\n```bash\nnpm ci\n```\n\n```\nplain\n```\n\n```json\n{"a": 1}\n```\n\n```unknownlang\nnpm ci\n```\n');
    assert.deepEqual(mixed.fences, ['bash', '', 'json', 'unknownlang']);
    assert.deepEqual($of(enhance(mixed.html, { lang: 'en', fences: mixed.fences }))('div.code').toArray().map((box) => box.attribs.class.includes('code-wrap')), [true, false, false, false], 'each word stays with its own block');

    // the variants of a language word: the first word of the info string, any case, either fence mark
    const variants = parts('# T\n\nText of the page.\n\n```Bash\na\n```\n\n```bash title="x"\nb\n```\n\n~~~sh\nc\n~~~\n\n```shell\nd\n```\n\n```console\ne\n```\n\n```js\nf\n```\n\n    indented code\n');
    assert.deepEqual(variants.fences, ['bash', 'bash', 'sh', 'shell', 'console', 'js', ''], 'lower case, first word only, an indented block has none');
    assert.deepEqual($of(enhance(variants.html, { lang: 'en', fences: variants.fences }))('div.code').toArray().map((box) => box.attribs.class.includes('code-wrap')), [true, true, true, true, true, false, false]);

    // the match by order holds: a document that does not agree with its fence list stops with an error that says so
    assert.throws(() => enhance(html, { lang: 'en', fences: ['bash'] }), /4 code blocks.*1 fence/);
    // and a call without a list wraps no block
    assert.equal($of(enhance(html, { lang: 'en' }))('.code-wrap').length, 0);
  });

  it('docs enhance: a fence list reads the Markdown the way the transform does', () => {
    const skill = '---\nname: x\ndescription: >\n    Indented lines of a front matter are no code block\n    and neither is this one.\n---\n\n# x\n\nText.\n\n```bash\nrun\n```\n\n- item\n\n  ```json\n  {}\n  ```\n\n> ```sh\n> quoted\n> ```\n';
    const html = transformDocument('skills/x/SKILL.md', skill).html;
    assert.equal((html.match(/<pre>/g) ?? []).length, 3, 'the transform makes three blocks');
    assert.deepEqual(fenceLanguages(skill), ['bash', 'json', 'sh'], 'the list holds the same three, in order, none for the front matter');
    assert.deepEqual(fenceLanguages('no fence here\n'), []);
  });

  it('docs enhance: a table sits in a named focusable region', () => {
    const { html, fences } = parts(WORKFLOW);
    for (const [lang, name] of [['en', 'Table, scrolls sideways'], ['tr', 'Tablo, yana kaydırılır']]) {
      const $ = $of(enhance(html, { lang, fences }));
      const region = $('div[role="region"]');
      assert.equal(region.length, 1);
      assert.equal(region.attr('tabindex'), '0', `${lang}: the region is focusable`);
      assert.equal(region.attr('aria-label'), name, `${lang}: the accessible name`);
      assert.equal(region.children().length, 1, `${lang}: the table is the only child`);
      assert.equal(region.find('tbody tr').length, 57, `${lang}: the 57 rows are all in the region`);
      assert.equal(region.find('thead th').length, 7, `${lang}: and the 7 columns`);
      assert.ok(region.hasClass('scroll'), `${lang}: the class the sheet reads`);
    }
    // two tables, two regions
    const two = parts('# T\n\nText.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nBetween.\n\n| c |\n| - |\n| 3 |\n');
    assert.equal($of(enhance(two.html, { lang: 'en', fences: two.fences }))('div[role="region"]').length, 2);
  });

  it('docs enhance: headings 2 to 4 get distinct anchors', () => {
    const { html, fences } = parts(WORKFLOW);
    for (const [lang, name] of [['en', 'Link to this section'], ['tr', 'Bu bölüme bağlantı']]) {
      const $ = $of(enhance(html, { lang, fences }));
      const anchors = $('a.h-a').toArray();
      assert.equal(anchors.length, 6);
      for (const anchor of anchors) {
        const heading = $(anchor).parent();
        assert.match(heading.prop('tagName'), /^H[234]$/);
        assert.equal($(anchor).attr('href'), `#${heading.attr('id')}`, `${lang}: the href is the id of the heading`);
        assert.equal($(anchor).attr('aria-label'), name, `${lang}: the name of the anchor`);
        assert.equal($(anchor).text(), '#');
        assert.equal(heading.children().last()[0], anchor, `${lang}: the anchor comes after the text of the heading`);
      }
      // two headings with the same text keep two ids and both targets exist
      const ids = $('h2').toArray().map((h) => h.attribs.id);
      assert.deepEqual(ids, ['classes', 'real-output', 'real-output-1'], 'the duplicate gets its own id');
      for (const id of ids) assert.equal($(`#${id}`).length, 1, `${lang}: the target ${id} exists once`);
      assert.deepEqual($('a.h-a').toArray().map((a) => a.attribs.href).filter((href) => href.startsWith('#real-output')), ['#real-output', '#real-output-1']);
    }
    // the heading text without the anchor is the source text, odd headings included; an H1 and an H5 get no anchor
    const odd = parts('# Title\n\nText.\n\n## Heading with `code` and a [link](https://example.com/)\n\n### Çalışma düzeni ve İyi alışkanlıklar\n\n#### Party time 🎉\n\n##### Fifth\n\n## Same\n\n## Same\n\n## Same\n');
    const $ = $of(enhance(odd.html, { lang: 'tr', fences: odd.fences }));
    const before = $of(odd.html);
    $('a.h-a').remove();
    assert.equal($.root().html(), before.root().html(), 'the page is the same page once the anchors are taken out');
    assert.equal($of(enhance(odd.html, { lang: 'tr', fences: [] }))('h5 a.h-a').length, 0, 'no anchor on a heading of level 5');
    assert.equal($of(enhance(odd.html, { lang: 'tr', fences: [] }))('a.h-a').length, 6, 'one anchor for each of the six headings of level 2 to 4');
    const same = $of(enhance(odd.html, { lang: 'en', fences: [] }))('h2').toArray().filter((h) => h.attribs.id.startsWith('same')).map((h) => h.attribs.id);
    assert.deepEqual(same, ['same', 'same-1', 'same-2'], 'three equal headings, three ids');
    assert.equal($of(enhance('<h1 id="t">T</h1>', { lang: 'en', fences: [] }))('a').length, 0, 'an H1 gets no anchor');
  });
});
