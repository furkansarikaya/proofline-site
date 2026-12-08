import type { APIRoute } from 'astro';
import { frontmatter as home } from '../content/pages/en/home.md';
import { pageCard } from '../lib/og-card.ts';
import { renderOgImage } from '../lib/og-image.ts';

// The default preview image (T-1, ADR 0014 point 1), at the address the placeholder had: the 404 page prints it and every link preview cached before this change still resolves. It is the
// English home card, so its bytes equal `/og/index.png`; the card is built from the English home content, never retyped here.
export const GET: APIRoute = async () => new Response(await renderOgImage(pageCard('/', 'en', { kind: 'home' }, home.headline)), { headers: { 'Content-Type': 'image/png' } });
