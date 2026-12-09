# Trifold website

The Trifold marketing site: SvelteKit 3 (Svelte 5, runes) built as a fully static site with `@sveltejs/adapter-static`,
for Cloudflare Pages. Styling is Tailwind CSS v4 (CSS-first, `src/app.css`), with shadcn-svelte components where they
save work: Button, Accordion (FAQs off the homepage), Toggle Group and Slider (pricing), Sheet (mobile menu), Input,
Textarea and Label. A standalone package: its own `package.json` and `bun.lock`, not part of the repo's workspaces.

## Commands

```sh
bun install          # dependencies; run it again after changing packages/verify (see below)
bun run dev          # dev server on http://localhost:5173
bun run build        # prerender every route into build/
bun run preview      # serve build/ on http://localhost:4173
bun test             # browser verifier vs tfd's own checks; the agent files (run `bun run build` first)
bun run samples      # regenerate src/lib/samples/*.json with tfd (new demo key each run)
bun run org-demos:sync  # copy the demo orgs' dashboards into static/demo/orgs/
bun run check        # svelte-check
```

## Layout

- `src/app.css` the whole design system: brand tokens mapped onto shadcn's variables (`--background`, `--primary` =
  saffron seal, `--ring`, …) for light (`:root`, "ink and foil") and dark (`.dark`, "the vault at night"); Trifold's own
  tokens (`--proof`, `--seal`, `--ember`, `--witness`, `--alert`, `--fg-dim`, `--proof-blend`, `--seal-surface`) exposed
  through `@theme` so `text-proof`, `bg-seal`, `border-ember` work; a few `@utility` helpers (`label-mono`, `display-1..3`,
  `lede`, `num`, `container-page`); and a small effects layer for what utilities can't say (seal glow and foil, fold line,
  reveal, proof sweep, prose).
- Dark mode is the `.dark` class on `<html>`, set before first paint by the inline script in `src/app.html` (system
  default, toggle persisted in `localStorage` as `trifold-theme`). Its CSP hash is computed by `theme-script.ts`.
- `src/lib/components/ui/` shadcn-svelte components (`components.json`, alias `#lib`). They carry the brand styling as
  their defaults, and `cn` is plain `clsx` without tailwind-merge (saves ~7 KB gzip per page): add only non-conflicting
  classes (spacing, width) at call sites. bits-ui emits `data-state`/`data-orientation`, so variants are written as
  `data-[state=open]:` rather than `data-open:`.
- SvelteKit 3 removed `$lib`; this app uses Node subpath imports (`#lib/...`, see `package.json` `imports`).
- `src/routes/` pages; long-form copy lives in markdown under `src/content/` (mdsvex), so it can be edited as text.
- `src/lib/components/` header, footer, hero canvas (`HeroField`), ledger panel, receipt card, verifiers, pricing.
- `src/lib/verify/session.svelte.ts` the in-browser verifier's state and sample receipts. The checks come from
  `tfd-verify` (`packages/verify`, Apache-2.0), a line-for-line port of tfd's canonical bytes, sha256, Ed25519 (strict
  RFC 8032) and schema checks: `tfd-verify/check` runs one whole check (signature, then the books and seal) and loads on
  the first Verify, with the crypto; `tfd-verify/link` encodes `/verify?r=` links without any crypto.
  `tfd-verify` is a `file:` dependency, so bun copies it into `node_modules` at install time. **After changing anything
  in `packages/verify`, run `bun install` in `apps/trifold-site`**, or the site builds and tests the old copy;
  `tests/verify-copy.test.ts` fails while the copy differs from `packages/verify/src`.
- `src/lib/samples/` the sample receipt, a tampered copy, the demo public key, the sample school's October books and
  seal, all made by `scripts/make-samples.ts` from `packages/atm/src`. The private key is generated in memory and
  discarded; it is never written.
- `src/lib/config.ts` site constants, including `SITE_ORIGIN`, `DEMO_URL` (the live demo; every demo link reads it) and
  `PAGES` (every page; the build fails if one is missing).
- `src/lib/content/proof.ts` the verified simulator runs, try-it commands, knobs and the golden end-to-end check with
  its findings, shared by `/proof`, `/for/developers` and `llms.txt` (`proof-summary.ts` holds the part the homepage
  shows). `src/lib/verticals.ts` the verticals: five demo orgs, each with a demo dashboard (the school also has the live
  demo), and the four simulated orgs' verified preset numbers. The homepage gallery gets a compact copy inlined by `vite.config.ts` (`__GALLERY__`, `src/lib/gallery.ts`), so
  it doesn't ship the module; restart `bun run dev` after editing it.

## Licensing

The site is proprietary, all of it (`LICENSE`). The receipt verifier it runs comes from `tfd-verify` (`packages/verify`), which is Apache-2.0. The tfd engine that package ports is FSL-1.1-ALv2 (source-available; each release becomes Apache-2.0 two years after it ships), except the receipt and seal format, spec and verifier, which are Apache-2.0, and the test vectors, which are CC0-1.0. In copy, never call the engine "open source"; say "source-available" or "free to self-host". The engine is `tfd` (the `atm` command until the rename lands); keep `packages/atm/...` paths and `justbry/atm` links as they are.

## Agent files

`bun run build` runs `scripts/agent-files.ts` after `vite build`. It writes a markdown mirror of every page
(`/pricing.md`, the homepage at `/index.md`) from the page's `<main>` with turndown, so a mirror can't drift from its
page; `llms-full.txt`; `llms.txt` (llmstxt.org: summary and facts from `src/lib/content/llms.ts`, then every page);
`/samples/*.json`; and a markdown, noindex block per mirror in `build/_headers`. Mark an element `data-agent="skip"` to
keep it out of the mirrors (canvas, toggles, duplicate visuals), or `data-agent-md="<name>"` to replace it with markdown
from a data module (the pricing cards, which show one toggle state, become every price). `/brand` is mirrored but left
out of llms.txt (`AGENT_EXCLUDED`). The footer's "For agents" note (`AgentNote.svelte`) is skipped in the mirrors.

## Demo dashboards

`static/demo/orgs/` holds the five demo orgs' KPI dashboards and their gallery (`index.html`): self-contained pages, one
file each, made in `plans/ledger-ui/design/mart/orgs/` (see its README). After `cd packages/atm && bun run org-demos`,
run `bun run org-demos:sync` here; `tests/org-demos.test.ts` fails while a copy differs from its source by one byte, or
while a preset's KPI hash in `src/lib/verticals.ts` is missing from its org's page. `OrgDashboard.svelte` frames a page
on the audience pages (after mount; the prerendered HTML has a link), in the site's theme, sized by the page's
`tfd-demo:height` message. `static/_headers` swaps the site's CSP and `X-Frame-Options: DENY` for a policy that lets
only this origin frame them. They are static files, not pages: no .md mirror, not in the sitemap, linked from llms.txt.

## Comparisons

`src/lib/compare/competitors.ts` holds every comparison. Add an entry to `COMPETITORS` and `/compare`,
`/compare/trifold-vs-<slug>`, the footer's Compare column, `sitemap.xml` and `llms.txt` all follow (restart `bun run
dev` to see the footer change: its links are inlined by `vite.config.ts`). Every claim about a competitor needs a page
in its `sources`; "Not stated" means its public pages don't say. Trifold's prices come from `src/lib/pricing/data.ts`,
which reads the plans, prices and limits from Trifold's tfd catalog in `catalog/trifold/` (see its README).

## Placeholders to replace before launch

- **People block** on the homepage and the founder section of `/about`: marked placeholders.
- **Legal** (`src/content/legal.md`): draft stubs, `noindex`.

## The early-access form

`/early-access` is static. It posts the form to `PUBLIC_FORM_ENDPOINT`, set at build time; CI reads the repo
variable, which is `/api/early-access` (a path, so it posts to whichever host served the page):

```sh
PUBLIC_FORM_ENDPOINT=/api/early-access bun run build
```

That endpoint is the apex Worker (`apps/trifold-apex`): it takes the form only from the host that served the page
(`https://books.trifold.app`, or `https://trifold.app` until that host is handed over), checks it,
drops it if the hidden `website` field is filled, limits each IP to five posts a minute, and emails it to the owner
through Cloudflare Email Routing, with Reply-To set to the submitter. Nothing is stored. If the send fails it answers
503, and the page asks the visitor to email `CONTACT_EMAIL`. It is same-origin, so `connect-src`/`form-action` in
`static/_headers` are `'self'`; a preview on `*.tfd-ledger.pages.dev` can't post to it (the endpoint refuses other
origins, and the CSP blocks the request).

When it is unset, submitting opens the visitor's email app with the fields filled in, addressed to `CONTACT_EMAIL`.
`?role=school|church|nonprofit|studio|saas|creator|accountant|developer|network` preselects the role; `?src=` is passed through as a hidden
`source` field for tracking outreach links.

## Deploy to Cloudflare Pages

CI deploys it (`.github/workflows/trifold-site.yml`): every pull request gets a preview at
`<branch>.tfd-ledger.pages.dev`, and every push to `dev` goes to production at https://books.trifold.app (also served
at `trifold.app` until the tallytribe app takes it, `www.trifold.app` and `tfd-ledger.pages.dev`; `SITE_ORIGIN` in
`src/lib/config.ts` sets the canonical). Setup, secrets and rollback are in
`docs/ci-and-deploy.md`.

By hand, from this directory:

```sh
bun run build
bunx wrangler pages deploy build --project-name tfd-ledger --branch main --commit-dirty=true
```

`wrangler.toml` names the project and its output. Set `PUBLIC_FORM_ENDPOINT` at build time if the form has an endpoint.

`static/_headers` sets the security headers and long-lived caching for `/_app/immutable/*`. `build/404.html` is served
for unknown paths.

## Budget

Homepage JavaScript: about 77 KB gzip, measured as every script the page preloads; the brand guide's
target is 60 KB. Where it goes: Svelte runtime ~22 KB, SvelteKit client router ~15 KB, the homepage itself ~14 KB
(Tailwind class strings live in its hydration templates), tailwind-variants + clsx + Button ~5 KB, verifier UI and
receipt card ~6 KB, the "See it live" and "Simulate your organization" sections (static markup and the inlined
gallery cards, no new behaviour) ~5 KB, the rest small. Kept off the homepage on purpose: the verifier's crypto and the sample books (load on
first Verify), the Sheet and bits-ui dialog (load on first menu open), and the Accordion (the homepage FAQ is native
`<details>`). The plain-CSS version of this site measured ~60 KB, so Tailwind plus shadcn costs about 12 KB here.
