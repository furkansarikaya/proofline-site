# Launch checklist

The owner does every item by hand, in this order, and keeps any record outside the repository. No secret or token value is written anywhere.

- [ ] Upstream README of the proofline repository shows the heading without the "(5 minutes)" suffix and exactly one Version line.
- [ ] `sync/pin.json` on `main` holds the launch pin (tag v0.0.173, commit `b6d7f0ffc0e4177bbcbf8b135f1bc607b94823dd`) or the pin the owner chose with `npm run sync:lock` in a normal pull request, and `ci / verify` is green on it.
- [ ] PB-3 of `docs/product/site/PROBES.md` run and its result line written.
- [ ] Turkish reading of the Turkish pages, home first screen first.
- [ ] Keyboard pass on the four site pages in both languages.
- [ ] No link in the built site points at the proofline repository or at any address other than the final one, except the domain root.
- [ ] The GitHub, DNS and console items of `ops/SETTINGS.md` are done.
- [ ] The switch: the Vercel items of `ops/SETTINGS.md`, then robots.txt, the redirects, the response headers and the 404 status checked right after the first production deployment.
- [ ] Rehearsal of the way back, once, before any announcement: second production deployment, Instant Rollback to the previous one, confirm it is served, Promote the newer deployment (Deployments list, pick it, Promote; after a rollback nothing new goes live until a promote), confirm a later push to `main` goes live; the target is inside the retention.
- [ ] Old addresses: each address of `ops/old-sitemap.txt` (94), requested in its https form on the apex host, answers 404 with the bilingual not-found page; none is redirected.
- [ ] Sitemap submitted in Google Search Console and Bing Webmaster Tools, and accepted by both.
- [ ] Skills catalogue listed in one skills directory and in awesome-claude-code.
