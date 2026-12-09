# trifold-apex

Serves `books.trifold.app` (the site) and `trifold.app` (the site too, until the tallytribe app takes it). It is a Worker because a Worker custom domain manages its own DNS record,
and neither Cloudflare credential this project uses can edit DNS on the zone (a Pages custom domain needs a CNAME someone
adds by hand).

- `books.trifold.app` (`APEX`) and `trifold.app` (`LEGACY_APEX`): every request goes to the Pages production deploy,
  `tfd-ledger.pages.dev`, and its answer comes back as is. Redirects to the Pages host are rewritten to the host that
  was asked. Handing `trifold.app` over: delete `LEGACY_APEX` and the `trifold.app` route from
  `wrangler.jsonc`, then deploy. The site itself still deploys to Pages
  (`.github/workflows/trifold-site.yml`); this Worker rarely changes.
- Any other host that reaches it: 301 to the same path on `books.trifold.app`.
- Plain `http:` on any host: 301 to `https:` first (`books` and `trifold.app` keep their host; the rest go to `books`).
- `POST /api/early-access` on `books.trifold.app` or `trifold.app` (`src/early-access.ts`): the site's early-access
  form. Only from the origin of the host it was posted to (403 otherwise), form-encoded or multipart, at most 16 KiB, fields checked and capped; a
  filled `website` honeypot answers 200 and is dropped. Five posts a minute per IP (the `EARLY_ACCESS_LIMIT` Rate
  Limiting binding). It sends one plain-text email from `early-access@trifold.app` (`MAIL_DOMAIN`) to the `EARLY_ACCESS_TO` secret (a
  verified Email Routing destination) through the `EARLY_ACCESS_EMAIL` send_email binding, Reply-To the submitter.
  Nothing is stored; logs say only "early-access sent" or "early-access failed" and the error class. A failed send
  (an unverified destination, say) answers 503 and the page offers hello@ instead.

```sh
bun test tests
bunx wrangler@4.90.0 deploy   # with wrangler's own login; unset CLOUDFLARE_API_TOKEN if a Pages-only token is exported
bunx wrangler@4.90.0 secret put EARLY_ACCESS_TO   # once: the verified destination address
```
