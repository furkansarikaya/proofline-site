# Launch settings

The owner does every item by hand and keeps any record outside the repository. No secret or token value is written anywhere.

No ruleset on `main` and no required status check (owner decision, 2026-12-04).

- [ ] GitHub Actions setting "Allow GitHub Actions to create and approve pull requests" on, so `sync.yml` can open its pull request.
- [ ] DNS TXT record for ownership of the domain, added before the switch.
- [ ] Google Search Console Domain property verified.
- [ ] Bing Webmaster Tools site verified.
- [ ] Only when DNS is not possible: the verification variables set in the Vercel project (names `GOOGLE_SITE_VERIFICATION`, `BING_SITE_VERIFICATION`; values never written down).
- [x] Vercel project connected to this repository with production branch `main`.
- [ ] Vercel Deployment Protection Standard or stronger (previews closed to visitors without a login) and production deployment retention of at least 7 days.
- [ ] Vercel permanent redirect from `www` to the apex domain.
