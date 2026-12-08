// Node tests for the card of a page (T-1, ADR 0014): src/lib/og-card.ts decides what a preview image says and describes it with its alt text, from a page address, a language and a
// title. Pure functions: a card is an object, a manifest is an object with `entries`, nothing is rendered and nothing is built.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cardAlt, homeCard, ogParam, ogRoutes, pageCard, syncedCards } from '../src/lib/og-card.ts';
import { OG_DEFAULT_PATH, ogImagePath } from '../src/lib/meta.ts';

const EN_HEADLINE = { muted: 'A script blocks', ink: 'a claim with no proof.' };
const TR_HEADLINE = { muted: 'Dayanaksız iddiayı', ink: 'bir script engeller.' };

describe('the card of a page', () => {
  it('page cards carry the section, title and alt of every page kind', () => {
    // The two home pages: the two-tone headline, no section, the name and the headline phrase as the alt.
    assert.deepEqual(pageCard('/', 'en', { kind: 'home' }, EN_HEADLINE), {
      kind: 'home', lang: 'en', page: '/', muted: 'A script blocks', ink: 'a claim with no proof.', alt: 'proofline: A script blocks a claim with no proof.',
    });
    assert.deepEqual(pageCard('/tr/', 'tr', { kind: 'home' }, TR_HEADLINE), {
      kind: 'home', lang: 'tr', page: '/tr/', muted: 'Dayanaksız iddiayı', ink: 'bir script engeller.', alt: 'proofline: Dayanaksız iddiayı bir script engeller.',
    });
    // A site-written page: the section word "Site" and its title.
    assert.deepEqual(pageCard('/contact/', 'en', { kind: 'site', text: 'Contact' }), { kind: 'page', lang: 'en', page: '/contact/', section: 'Site', title: 'Contact', alt: 'Site: Contact' });
    assert.deepEqual(pageCard('/tr/iletisim/', 'tr', { kind: 'site', text: 'İletişim' }), { kind: 'page', lang: 'tr', page: '/tr/iletisim/', section: 'Site', title: 'İletişim', alt: 'Site: İletişim' });
    // Docs pages: the section word of the group, in the language of the page; the docs homes and the catalogue are "Docs" / "Belgeler".
    assert.deepEqual(pageCard('/docs/', 'en', { kind: 'site', text: 'Documentation' }), { kind: 'page', lang: 'en', page: '/docs/', section: 'Docs', title: 'Documentation', alt: 'Docs: Documentation' });
    assert.equal(pageCard('/docs/skills/', 'en', { kind: 'site', text: 'Skill catalogue' }).section, 'Docs');
    assert.equal(pageCard('/tr/docs/', 'tr', { kind: 'site', text: 'Belgeler' }).section, 'Belgeler');
    // Synced pages: the H1 and the section of the address, both languages.
    const guide = pageCard('/tr/docs/guides/gunluk-kullanim/', 'tr', { kind: 'synced', h1: 'Günlük kullanım' });
    assert.deepEqual(guide, { kind: 'page', lang: 'tr', page: '/tr/docs/guides/gunluk-kullanim/', section: 'Kılavuzlar', title: 'Günlük kullanım', alt: 'Kılavuzlar: Günlük kullanım' });
    assert.equal(pageCard('/docs/skills/debug-proof/', 'en', { kind: 'synced', h1: 'debug-proof' }).alt, 'Skills: debug-proof');
    assert.equal(pageCard('/docs/proof/', 'en', { kind: 'synced', h1: 'Proof' }).section, 'Reference');
    assert.equal(pageCard('/docs/concepts/gates/', 'en', { kind: 'synced', h1: 'Gates' }).section, 'Concepts');
    // The not-found page has the default image: the English home card, with its own address.
    const lost = pageCard('/404.html', 'en', { kind: 'site', text: 'Page not found' }, EN_HEADLINE);
    assert.equal(lost.kind, 'home');
    assert.equal(lost.alt, 'proofline: A script blocks a claim with no proof.');
    assert.equal(ogImagePath('/404.html'), OG_DEFAULT_PATH);
    // A home or default card with no headline is a build error that names the page.
    assert.throws(() => pageCard('/', 'en', { kind: 'home' }), /^Error: \/: a home or default card needs the headline/);
    assert.throws(() => pageCard('/404.html', 'en', { kind: 'site', text: 'x' }), /\/404\.html/);
  });

  it('cardAlt and homeCard build the alt text from the card fields', () => {
    assert.equal(cardAlt({ kind: 'page', lang: 'en', page: '/x/', section: 'Guides', title: 'Daily use' }), 'Guides: Daily use');
    assert.equal(cardAlt({ kind: 'home', lang: 'tr', page: '/tr/', ...TR_HEADLINE }), 'proofline: Dayanaksız iddiayı bir script engeller.');
    assert.equal(homeCard('en', '/', EN_HEADLINE).alt, 'proofline: A script blocks a claim with no proof.');
  });

  it('a synced route added to the manifest gets a card and an image address', () => {
    const entry = (address, lang, h1) => ({ address, lang, h1 });
    const manifest = { entries: [entry('/docs/guides/daily-use/', 'en', 'Daily use'), entry('/tr/docs/guides/gunluk-kullanim/', 'tr', 'Günlük kullanım')] };
    const site = [{ page: '/', card: pageCard('/', 'en', { kind: 'home' }, EN_HEADLINE) }, { page: '/contact/', card: pageCard('/contact/', 'en', { kind: 'site', text: 'Contact' }) }];
    const before = ogRoutes(site, manifest).map((route) => route.path);
    assert.deepEqual(before, ['/og/index.png', '/og/contact/index.png', '/og/docs/guides/daily-use/index.png', '/og/tr/docs/guides/gunluk-kullanim/index.png']);
    // One more entry in the manifest and no change of code: it has its card, its address and its route parameter.
    const added = { entries: [...manifest.entries, entry('/docs/skills/new-skill/', 'en', 'new-skill')] };
    const routes = ogRoutes(site, added);
    const route = routes.find((r) => r.page === '/docs/skills/new-skill/');
    assert.ok(route, 'the added entry has a route');
    assert.equal(route.path, '/og/docs/skills/new-skill/index.png');
    assert.deepEqual(route.card, { kind: 'page', lang: 'en', page: '/docs/skills/new-skill/', section: 'Skills', title: 'new-skill', alt: 'Skills: new-skill' });
    assert.equal(routes.length, before.length + 1);
    assert.deepEqual(syncedCards(added).map((c) => c.page), added.entries.map((e) => e.address));
    // The route parameter of `/og/[...path].png`: the address without its leading slash and `index`.
    assert.deepEqual(['/', '/tr/', '/docs/skills/new-skill/'].map(ogParam), ['index', 'tr/index', 'docs/skills/new-skill/index']);
    // Two cards for one address are a build error.
    assert.throws(() => ogRoutes(site, { entries: [entry('/contact/', 'en', 'Contact')] }), /two cards for \/contact\//);
  });
});
