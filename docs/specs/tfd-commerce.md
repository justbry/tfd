# tfd commerce: the `tfd/commerce` library and the `tfd catalog` CLI

> "tfd stays named tfd and becomes the commerce library and CLI. Trifold (AGPL) imports a pinned release. There is no separate tfd service." (owner, 2026-12-23; card `promos-gifts-via-trifold.md` r4 §2.0)

**r6, 2026-12-23.** Owner: the runtime key gains Subscription Schedules (write) and PaymentIntents (read), for Heirbloom's consented renewals (R-18, AC-18). The catalog stays out of its reach.

**r5, 2026-12-23.** Owner: stable lookup keys, not keys with the amount in them. A key names the current price (`tf_space_monthly`); a price change moves the key to a new price and archives the old one, for every catalog alike (R-5). `tf_shop_monthly` becomes `tf_space_shop_monthly` so that it carries the Spaces prefix.

**r4, 2026-12-23.** Owner: Books keeps its own Space, `trifold-books`, but is not listed on any pricing page. Catalogs gain `listed` (R-23, AC-20).

**r3, 2026-12-23.** Owner: "use tf_books_ and tf_space_ lookup keys". Each catalog has its own prefix (`heno_`, `hbt_`, `tf_books_`, `tf_space_`); a prefix may have two segments; `b4u_` is reserved for B4 Uni school billing; new keys carry the amount and currency (R-2, R-3, R-5, R-19, R-20, R-22).

**r2, 2026-12-23.** The owner's answers to Q1–Q3, aiming for simple and secure: two keys per Space (a runtime key that cannot change the catalog, and a publish key held only by the owner), publish and adopt only by the owner from the CLI, keys only from environment variables, and Apache-2.0 for the commerce files.

**r1, 2026-12-23. Spec only.** Nothing is built, no Stripe call is made (test or live), and nothing is released until the owner approves the card spec's mock-up (then `~/.t3/content/cards/spec/promo-gift-cards.md`; since moved to justbry/press `docs/specs/press.md`, approved at r6). This spec has no screens (`"ui": false`): it is a library and a CLI.

Sources: the card r4 §1 (the site export's `catalog` block), §2.0–2.2, §2.4 and §7; the card spec's R-22, R-26, AC-20 and AC-24; `trifold-offers.md` R-1 and R-4; and on `dev` (627b97c, tfd 0.12.1) `packages/atm/src/billing/stripe-menu.ts`, `menu.ts`, `adopt.ts`, `src/cloud.ts` (the Worker-safe entry from PR #115's line of work) and `src/cli.ts`.

## Problem

- **Trifold has agreed on tfd as its commerce engine, but tfd has no commerce surface yet.** Card r4 §2.0 names a `tfd/commerce` export and `tfd catalog` commands, and the card spec's R-22, R-26, AC-20 and AC-24 depend on them. tfd has no spec for either, so nothing says what "refuses objects outside the Space" or "a second publish is a no-op" means in code.
- **What tfd has today is shaped for one caller.** `menuToStripe`, `checkoutParams` and `portalConfigOf` in `billing/stripe-menu.ts` take buzz-school's school `Menu` (tiers, add-ons, member codes). Every lookup key is built as `b4u_<school8>_<item>_<amount>_<currency>` (`lookupKeyOf`), objects are marked with `metadata.b4u_key`, and coupons are percent-off only. A site export's `catalog` block is different: explicit lookup keys (`hbt_seed`), one-time and subscription items, amount-off coupons, and grants.
- **Nothing in tfd adopts existing Stripe objects.** `billing/adopt.ts` adopts a caller's *database rows* into tfd's grants; it never reads Stripe. Heirbloom is live (since 2026-12-10) and its cutover (§2.4) has to adopt its products, prices and coupons by lookup key without recreating anything.
- **One Stripe account holds two Spaces.** Heirbloom and B4 Uni share the Krono Works account (§2.2). A sync that archives "whatever is not in the catalog" would archive the other Space's live prices.
- **The CLI has no catalog commands**, and the one `tfd reconcile` there is compares a *school's* ledger with a folder of Stripe list dumps (`--school`, `--stripe <folder>`). It has no notion of a Space.
- **Licence mismatch.** Card §2.0 says "tfd stays Apache-2.0", but `AGENTS.md` licenses `packages/atm` as FSL-1.1-ALv2, and Trifold is AGPL. Decided in r2: `tfd/commerce` is Apache-2.0 (R-21).
- **One wide key is a big target.** Card §2.2 widens each Space's sealed key to cover the catalog as well as checkout. If Trifold's server were compromised, that key could rewrite prices on the shared Krono Works account. Decided in r2: catalog writes use a separate key that only the owner holds (R-18).

## Goals / Non-goals

**Goals**
- One importable module, `tfd/commerce`, that holds the catalog schema and turns a catalog into a Stripe plan, applies it safely, adopts existing objects, builds Checkout and portal parameters, and reduces subscription events to entitlements. It runs in Bun, in Node and in a Cloudflare Worker with `nodejs_compat`.
- CLI commands for the owner, agents and site CI: `tfd catalog check | diff | publish | adopt` and `tfd reconcile --space`.
- Hard safety on a shared Stripe account: a Space never writes to another Space's objects, and nothing archives what tfd did not create or adopt.
- Simple and secure: one way to publish (the owner, at a terminal), no catalog-write key on any server, no key on disk.
- Four example catalogs (`heno_`, `hbt_`, `tf_space_`, `tf_books_`) with placeholder prices, marked as placeholders.
- Every rule traces to the card spec (R-22, R-26, AC-20, AC-24), so the two specs line up.

**Non-goals**
- No implementation, Stripe call, release or merge in this PR.
- No separately deployed tfd service: Trifold's API stays the only commerce API (§2.0).
- No change to buzz-school's school billing in this PR: `menuToStripe`, `checkoutParams` for school menus, `lookupKeyOf` and the `b4u_` keys keep their behaviour. (#121, now on `dev`, added `menu.lookupKeyPrefix`; without it the keys are today's `b4u_` keys, unchanged.)
- No webhook handler, outbox or Space DO tables: those are Trifold's (§2.1). tfd gives it the pure reducer.
- No balance engine in `tfd/commerce` (`handleStripeEvent` stays where it is).
- No porting of Heirbloom's consented subscription schedule (`schedule: "consent-auto-renew"`) yet: the schema accepts it, and checkout refuses it until a later revision ports it (§2.4 step 4).

## Users & scenarios

1. **The owner publishes heno's sandbox catalog.** heno's build writes `/.well-known/trifold.json`. The owner runs `op run -- tfd catalog diff --space heno --export trifold.json`, and the password manager puts heno's test runtime key in `TFD_STRIPE_KEY`. It lists 3 products, 3 prices, 1 coupon and 1 promotion code to create, and the portal configuration, and writes nothing. `op run -- tfd catalog publish …` (now with the publish key in `TFD_STRIPE_PUBLISH_KEY`) prints the same plan and the account, the owner types `heno`, and the plan applies. Running publish again prints "Nothing to publish".
2. **A site's CI checks its export.** heno's pull request changes `plans.ts`. CI runs `tfd catalog check dist/.well-known/trifold.json --prices dist/trifold-prices.json` with no Stripe key. A lookup key without the `heno_` prefix, a coupon that names a missing item, or an amount that differs from the site's constants fails the build with the key named.
3. **Heirbloom adopts its live objects (after Dec 31).** On the shared Krono Works account, `tfd catalog adopt --space heirbloom` finds `hbt_seed`, `hbt_checkup_annual` and the winter coupon by lookup key and coupon id, and stamps each with `metadata.space_id=heirbloom` and `metadata.tfd_origin=adopted`. Nothing is created or recreated. B4 Uni's objects on the same account are not listed, not read into the plan and not touched.
4. **Trifold's Space DO runs checkout in a Worker.** The Spaces Worker imports `tfd/commerce` from a pinned release, builds a Checkout Session with `checkoutParams(catalog, {...})`, and feeds each webhook event to `reduceCommerce`, which returns the entitlement changes to put in Trifold's outbox.

## Before and after

| Area | Today | Expected | Screen |
|---|---|---|---|
| Catalog schema | None in tfd; the shape lives only in the card (`SiteExportSchema` v3 `catalog`) | `CatalogSchema` in `tfd/commerce`, precompiled validator, same fields as the site export's `catalog` block | – |
| Catalog → Stripe plan | `menuToStripe` for school menus only, diff against the *previous menu*, `b4u_` keys | `planCatalog(catalog, stripeState)` diffs against *what is on Stripe*, returns creates, updates, archives and conflicts | – |
| Applying a plan | The family service runs `StripeOp`s itself | `applyPlan`: idempotent, refuses any op outside the Space's prefix or without `metadata.space_id` | – |
| Adopting live objects | None (`adopt.ts` adopts database rows, not Stripe objects) | `adopt` by exact lookup key and coupon id, metadata writes only | – |
| Checkout and portal | Built for school menus (`checkoutParams`, `portalConfigOf` in `stripe-menu.ts`) | Catalog versions in `tfd/commerce`; the portal is always the Space's own named configuration | – |
| Subscription state | Only through the balance engine (`handleStripeEvent`) | `reduceCommerce`: a small pure reducer, no balance engine | – |
| Worker bundle | `tfd/cloud` entry (`src/cloud.ts`), not a package export | `tfd/commerce` package export, held to a bundle test like `cloud-bundle.test.ts` | – |
| CLI | `tfd reconcile --school` (offline, folder of Stripe dumps); no catalog commands | `tfd catalog check`, `diff`, `publish`, `adopt` and `tfd reconcile --space` (read-only); keys only from environment variables | – |
| Stripe keys | One sealed key per Space (card §2.2 would widen it to the catalog too) | Two keys per Space: a runtime key in Trifold that cannot write the catalog, and a publish key only the owner holds | – |
| Licence | `packages/atm` is FSL-1.1-ALv2 | `tfd/commerce` and every file it imports are Apache-2.0 | – |
| Example catalogs | None | `heno`, `hbt`, `tf_space` and `tf_books` fixtures with placeholder prices and `"confirmed": false` | – |

## Workflow

```mermaid
sequenceDiagram
  autonumber
  participant Site as Site repo build
  participant CI as Site CI
  participant Owner as Owner (tfd CLI)
  participant Lib as tfd/commerce
  participant Stripe as Stripe account (maybe shared)
  participant TF as Trifold Space DO (Worker)

  Site->>CI: /.well-known/trifold.json + trifold-prices.json
  CI->>Lib: tfd catalog check (no key, no network)
  Owner->>Stripe: read products, prices, coupons, promotion codes, portal configs
  Stripe-->>Lib: stripeState (whole account)
  Lib->>Lib: ownedBy(space) filter: prefix AND metadata.space_id
  Lib-->>Owner: planCatalog → creates / updates / archives / conflicts (tfd catalog diff: stop here)
  Owner->>Owner: publish: review plan, type the Space id
  Owner->>Lib: applyPlan(plan)
  Lib->>Stripe: re-read each target, re-check ownership, write with idempotency key
  Lib-->>Owner: applied; planCatalog again = empty
  TF->>Lib: checkoutParams / portalConfigOf
  TF->>Stripe: create Checkout or portal session
  Stripe-->>TF: webhook events
  TF->>Lib: reduceCommerce(state, event) → entitlement changes
```

Ownership test used by every function (R-3):

```mermaid
flowchart LR
  O["Stripe object"] --> K{"key starts with &lt;prefix&gt;_ ?"}
  K -- no --> F["foreign: read only"]
  K -- yes --> S{"metadata.space_id = this Space?"}
  S -- "yes, other tfd_prefix" --> F
  S -- "no, other Space" --> F
  S -- "absent" --> A["adoptable (adopt only), never planned"]
  S -- "yes, same tfd_prefix" --> M{"metadata.tfd_origin created / adopted?"}
  M -- no --> U["unmanaged: reported, never archived"]
  M -- yes --> W["owned: may update or archive"]
```

## Spec table

| ID | Rule | Limit | Inputs → outputs |
|---|---|---|---|
| R-1 | **Catalog schema.** `CatalogSchema` matches the site export v3 `catalog` block: `prefix`, `currency`, `menuVersion`, `items[]` (`lookupKey`, `kind` `one_time`\|`subscription`, `interval` `month`\|`year` required for and only for subscriptions, `amount` in minor units, `name`, `grants[]`, optional `schedule: "consent-auto-renew"`), `coupons[]` (`id`, exactly one of `amountOff` or `percentOff`, `duration` `once`\|`repeating`\|`forever`, `durationInMonths` only with `repeating`, `appliesTo[]` lookup keys, optional `redeemBy` date, optional `codes[]` promotion-code texts), `giftItems[]`, optional `confirmed` (default `false`), and optional `listed` (default `true`; r4). Unknown fields are refused. The validator is precompiled at build, like 0.12.1's, so no code is generated at run time. (Card R-22) | amount integer 1…99 999 999; ≤ 50 items, ≤ 20 coupons | JSON → `{ok, catalog}` or problems with JSON paths |
| R-2 | **Prefix: one per catalog (r3).** `prefix` is one or two segments of lowercase letters and digits joined by `_`, each 2–8 characters (`^[a-z][a-z0-9]{1,7}(_[a-z][a-z0-9]{1,7})?$`): `heno`, `hbt`, `tf_space`, `tf_books`. Every item `lookupKey` and coupon `id` starts with `<prefix>_`. A key may never carry **another catalog's** prefix. Offline, `tfd catalog check` refuses a key without the catalog's own prefix (`missing_prefix`) and any use of a reserved prefix. Against the account, `planCatalog` (so `diff`, `publish` and `adopt`) also refuses a key that starts with another prefix found in `metadata.tfd_prefix` on the account (`foreign_prefix`). `b4u` is **reserved** for B4 Uni's school billing (buzz-school, which keeps today's `b4u_<school>_…` keys): no catalog may use it or a prefix that starts with `b4u_`. Two prefixes may not overlap at a segment boundary: `planCatalog` refuses `tf` while the account holds `tf_space` or `tf_books` objects, and the reverse (`prefix_overlap`). `giftItems` and every coupon's `appliesTo` name grants and lookup keys in the same catalog. (Card R-22) | one prefix per catalog; reserved: `b4u` | catalog, known prefixes → problems |
| R-3 | **Ownership.** A Stripe object belongs to the catalog with prefix *P* of Space *S* only when its key (price `lookup_key`, coupon `id`, or `metadata.tfd_key` on products, promotion codes and portal configurations) starts with `P_`, `metadata.space_id = S` **and** `metadata.tfd_prefix = P`. So two catalogs of one Space (`tf_space` and `tf_books`) never touch each other either. Any object with `metadata.b4u_key` (buzz-school's school billing) is foreign to every catalog. Foreign objects are read only, to spot conflicts. (Card R-22, AC-20) | – | object, Space, prefix → owned \| adoptable \| unmanaged \| foreign |
| R-4 | **`planCatalog(catalog, stripeState, {spaceId})`** is pure (no I/O, no clock) and returns a `CatalogPlan`: `creates`, `updates`, `archives`, `conflicts`, the account id and mode from `stripeState`, and `stateHash` (a hash of the owned and conflicting objects it read). Ops come in a fixed order (products, prices, coupons, promotion codes, portal configuration; creates, then updates, then archives) and are sorted by key, so the same inputs give byte-identical JSON. A plan against a state that already matches is empty. (Card R-22, AC-20) | – | catalog, state → plan |
| R-5 | **Prices never change in place; keys stay stable (r5).** A lookup key names an item's *current* price (`tf_space_monthly`, `hbt_seed`), never its amount. A changed amount, currency or interval is a new price created with `transfer_lookup_key=true`, and the old price is archived in the same plan; existing subscribers keep the old price. The price id is the immutable record: events, receipts and reconcile use price ids, never keys, for history. Coupons' `appliesTo`, promos and checkout links keep working across a price change because they name the key. A changed name or grants is a product update. An item dropped from the catalog archives its prices and then its product. Nothing is ever deleted. | one rule for every catalog | catalog vs state → ops |
| R-6 | **`applyPlan(plan, stripe, {spaceId})` is idempotent and refuses before it writes.** It refuses the whole plan, with no write, when any update or archive targets an object without the catalog's prefix, the Space's `metadata.space_id` or the catalog's `metadata.tfd_prefix`, when `plan.conflicts` is not empty, or when a fresh read gives a different `stateHash` (the account moved since the diff). Each op re-reads its target and re-checks ownership just before writing. Each write carries a deterministic idempotency key `tfd:<spaceId>:<op>:<digest>`. Every created object is stamped `metadata.space_id`, `metadata.tfd_prefix`, `metadata.tfd_key` and `metadata.tfd_origin=created`. On an error it stops and returns the ops applied so far; running it again finishes the rest. After a successful apply, `planCatalog` on the new state is empty. (Card R-22, AC-20, AC-24) | – | plan, client → applied ops or refusal |
| R-7 | **Archive only what tfd made or adopted.** An archive op is produced only for an owned object whose `metadata.tfd_origin` is `created` or `adopted`. A prefixed object with the Space's `space_id` but no `tfd_origin` (made by hand) is reported as `unmanaged` and never archived. (Card R-22, AC-20) | – | state → archives |
| R-8 | **`adopt(catalog, stripeState, {spaceId})`** matches by exact price `lookup_key` and coupon `id` only (products through their adopted prices, promotion codes through their adopted coupon). For each match with no `metadata.space_id` it plans a metadata-only update: `space_id`, `tfd_prefix`, `tfd_key`, `tfd_origin=adopted`. It refuses an object whose `space_id` names another Space, and reports, without adopting, one whose amount, currency, interval or discount differs from the catalog. It never creates, recreates or archives. Applied with `applyPlan`. (Card §2.4 step 2; R-22) | metadata writes only | catalog, state → adopt plan |
| R-9 | **`checkoutParams(catalog, input)`** is pure and returns Checkout Session params or a refusal: items by lookup key (`unknown_item`), `payment` mode for one-time items and `subscription` mode when any subscription is present, one interval per session (`mixed_intervals`), a coupon only from the catalog and only on items in its `appliesTo` (`coupon_not_applicable`), and `schedule_not_supported` for an item with a `schedule` until it is ported. Session and subscription metadata carry `space_id` and `tfd_session=1`, which the §2.4 flip uses to tell Trifold's sessions from a site's own. Prices are referenced by id from the applied state, never by amount. | – | catalog, input, price ids → params \| refusal |
| R-10 | **`portalConfigOf(catalog, ids, {spaceId})`** returns the Space's own named portal configuration: `metadata.space_id`, `metadata.tfd_key=<prefix>_portal`, products limited to the Space's subscription items, never `is_default`. `planCatalog` creates or updates it like any other object; portal sessions always pass its id, never the account default. (Card §2.2) | one per Space | catalog, ids → params \| null |
| R-11 | **`reduceCommerce(state, event)`** is a pure reducer over `checkout.session.completed`, `customer.subscription.created/updated/deleted`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded` and `charge.dispute.created`. It returns the new state and entitlement changes (`granted`, `revoked`) from each item's `grants`. It ignores a repeated `event.id`, applies a subscription event only if it is newer than the one it holds, and marks an event for an object the Space does not own as `foreign` without changing state. It imports nothing from the balance engine. | – | state, event → state, changes |
| R-12 | **Worker-safe.** `tfd/commerce` is `packages/atm/src/commerce/index.ts`, exported as `"./commerce"` in `package.json`. Its bundle (Wrangler-style, `nodejs_compat`) holds no `node:fs`, `node:path` or `node:child_process`, no DuckDB, no `src/index.ts`, no `@autumn/balance-engine`, no `eval` and no `new Function`. Functions that talk to Stripe take an injected client built on `fetch`, so the same code runs in the CLI and in a Worker. The commerce code lives under `src/commerce/` (licence: R-21). | node builtins: `node:crypto`, `node:util` only | bundle → test result |
| R-13 | **`tfd catalog check <export>`** needs no key and no network. It validates the export's `catalog` block (R-1, R-2), checks that every promo's `stripe.coupons` exist in the catalog, and with `--prices <file>` checks every amount against the site's constants (a `{lookupKey: amount}` JSON the site build writes). Exit 0 clean, 1 problems (each names the key and JSON path), 2 unusable input. Safe for site CI. (Card R-26) | – | export, prices → report, exit code |
| R-14 | **`tfd catalog diff --space <s> --export <file>`** reads Stripe and prints the plan (`--json` for the plan itself). It makes no Stripe write: every request it sends is a GET. It reads `TFD_STRIPE_KEY` (the runtime key, which can read the catalog) and never the publish key. Exit 0 nothing to do, 1 changes or conflicts, 2 bad input. (Card R-26, AC-24) | GET only | export, key → plan |
| R-15 | **`tfd catalog publish --space <s> --export <file>`** is the owner's step and the only way a catalog reaches Stripe (Q2, r2). It prints the plan, the account id and name, and the mode, then asks the owner to type the Space id (and `live` for a live key) on a terminal. It has no `--yes` option and no other non-interactive path, so an agent or CI cannot publish. It refuses without a TTY, refuses a plan with conflicts, refuses a live publish of a catalog with `confirmed: false` (trifold-offers R-1), and applies with `applyPlan`. A second run prints "Nothing to publish" and writes nothing. (Card R-22, R-26, AC-20, AC-24) | owner only, CLI only | export, publish key, confirmation → applied plan |
| R-16 | **`tfd catalog adopt --space <s> --export <file>`** prints the adopt plan (R-8), mismatches and refusals, asks for the same confirmation as publish (TTY, typed Space id, no `--yes`), uses the publish key, and applies only metadata writes. (Card §2.4, R-26) | – | export, key → adopted objects |
| R-17 | **`tfd reconcile --space <s>`** compares Stripe (subscriptions, invoices, refunds and the catalog objects the Space owns) with Trifold's state for the Space (`--state <file>`, a Space DO export) and prints the differences. It reads only: GET requests and no local writes. Exit 0 equal, 1 differences, 2 bad input, like today's reconcile. `--space` and `--school` together exit 2; `tfd reconcile --school` keeps its current behaviour. (Card R-26) | GET only | key, state → differences |
| R-18 | **Two keys per Space, only from environment variables (Q1, r2).** The **runtime key** (`TFD_STRIPE_KEY`, and the key Trifold seals for the Space) is restricted to Checkout Sessions, Billing Portal sessions, Customers, Subscriptions, **Subscription Schedules (write)**, Invoices (read), **PaymentIntents (read)**, Refunds, Webhook Endpoints, and *read* on Products, Prices, Coupons, Promotion Codes and Billing Portal configurations (so `diff` can report portal changes): it cannot change the catalog. Subscription Schedules and PaymentIntents are there for Heirbloom's existing consented renewals (owner, 2026-12-23): Heirbloom's own webhook, not `tfd/commerce`, makes these calls: it creates a schedule per consenting purchase (`end_behavior=release`, the card from the session's PaymentIntent), lists a customer's schedules to reuse one, retrieves a schedule to read its status, and cancels or releases it on cancel and refund (`checkup.ts` in heirbloomtrusts.com). `tfd/commerce` creates no schedules until consented renewals are ported (R-9). Schedules are not catalog objects, so the catalog-write exclusion stands. The **publish key** (`TFD_STRIPE_PUBLISH_KEY`) is restricted to *write* on Products, Prices, Coupons, Promotion Codes and Billing Portal configurations, and nothing else; it lives only in the owner's password manager, injected per command (`op run -- tfd catalog publish …`), never in Trifold, CI or a file. `publish` and `adopt` read only the publish key; `check`, `diff` and `reconcile` never read it. Keys come only from those two environment variables: no option and no key file. An option value that looks like a Stripe key (`sk_…`, `rk_…`) is refused with the value redacted. Output and errors show only the key's mode and last 4 characters. A live write needs an `rk_live_` restricted key; an `sk_` key is refused for `publish` and `adopt`. (Card R-26) | 2 keys per Space | env → key or refusal |
| R-19 | **Two Spaces, or two catalogs, on one account never touch each other.** `planCatalog`, `applyPlan`, `adopt`, `reconcile` and `reduceCommerce` all go through R-3. A lookup key or coupon id this catalog wants that another catalog's object already holds is a `lookup_key_taken` conflict, and one held by an unstamped object with this prefix is `adopt_first`; publish refuses both. An owned object of another `space_id` with the same `tfd_prefix` is a `prefix_taken` conflict, and a prefix that overlaps another on the account (R-2) is `prefix_overlap`. Reads see the whole account (Stripe cannot scope a key to objects), so the filter, not the key, is the guard. (Card R-22, AC-20) | – | state with several catalogs → plan for one |
| R-20 | **Fixtures.** Four example catalogs, each a v3 site export with `"confirmed": false` and every amount marked as a placeholder: `heno` (`heno_`), `hbt` (`hbt_`, Heirbloom's adopted keys, no amount suffix), `tf_space` (Trifold Spaces) and `tf_books` (Trifold Books). The Trifold keys are stable (r5): `tf_space_monthly`, `tf_space_annual`, `tf_space_founding_annual`, `tf_space_shop_monthly`; `tf_books_starter_monthly`, `tf_books_starter_annual`, `tf_books_audited_monthly`. The founding offer is its own price, not a forever coupon (trifold-offers R-4). They live in `docs/specs/tfd-commerce.fixtures/` now and move to `packages/atm/fixtures/commerce/` when the code is built. | placeholder prices only | – |
| R-21 | **`tfd/commerce` is Apache-2.0 (Q3, owner 2026-12-23).** Everything under `packages/atm/src/commerce/` is Apache-2.0: each file carries `SPDX-License-Identifier: Apache-2.0`, and `packages/atm/REUSE.toml` licenses `src/commerce/**` as Apache-2.0 (declared in r2, before the code exists). The commerce entry and every file it imports, directly or through other files, are Apache-2.0. It imports no FSL file: nothing from tfd's own `src/billing/`, `src/ledger/` (not even its Apache-2.0 receipt and seal files, to keep the rule simple), `src/handler/`, `src/engine.ts` or `src/types.ts`. By design it also imports no balance engine (`@autumn/balance-engine` is Apache-2.0, but R-11 and R-12 keep it out). Commerce does **not** reuse `stripe-menu.ts`, `menu.ts`, `adopt.ts` or `policy.ts`: their import closure reaches tfd's FSL ledger and, through `adopt.ts`, the balance engine (see the licence note below). The few small pieces commerce needs (form encoding for Stripe, an idempotency digest, the op shapes) are written fresh in `src/commerce/`. A test walks the import graph from `src/commerce/index.ts` and fails on any repo file that is not Apache-2.0, reading each file's licence from its SPDX header, and from `REUSE.toml` for a file without one. Third-party packages keep their own licences. | no FSL import | import graph, REUSE.toml → pass, or the first FSL file and its chain |
| R-22 | **The menu path keeps its own keys (r3, r5; #121).** `tfd/commerce` never calls `lookupKeyOf`: catalog keys come from the export and are stable (R-5). `lookupKeyOf` puts the amount in the key because `menuToStripe` diffs against the previous menu, not against Stripe; that stays true for school menus. Since #121 (on `dev`), a menu may set `lookupKeyPrefix` in place of the default `b4u_<school8>`; Trifold Books' menus use `tf_books_std` and `tf_books_np`, and `tf_space` is reserved on that path. Objects made by the menu path carry `metadata.b4u_key` and no `metadata.space_id`, so they are foreign to every catalog (R-3) whatever their key's prefix. Books publishes through the menu path today, in Stripe test mode only; if it moves to `tfd/commerce`, its catalog publishes stable `tf_books_*` keys and the old menu prices are archived by the menu path (dropping them from the menu) or by hand, never by `tfd/commerce`. | default `b4u_<school8>` | – |
| R-23 | **Unlisted catalogs (r4).** A catalog with `"listed": false` is sold only through direct checkout links and is never shown on a pricing page. `tfd/commerce` exports `pricingItems(catalog)`, which returns `[]` for an unlisted catalog; pricing pages (trifold.app/pricing and any site's) build from it, never from `catalog.items` directly. Checkout, the portal, publish and reconcile are unaffected. Trifold Books (`trifold-books`, prefix `tf_books`) is unlisted. | – | catalog → items for a pricing page |

How this lines up with the card spec (now justbry/press `docs/specs/press.md`, r6), and with `trifold-offers.md` R-4 (Trifold's keys; r3 renames them to `tf_space_*` and adds `tf_books_*`):

- Card **R-22** (catalog export with one prefix per catalog, `b4u_` reserved; it reaches Stripe only when the owner runs `tfd catalog publish` with the publish key; never create or archive without the catalog's prefix, `metadata.space_id` and `metadata.tfd_prefix`) ← R-1, R-2, R-3, R-4, R-6, R-7, R-8, R-15, R-19.
- Card **R-26** (`tfd/commerce`; `tfd catalog check|diff|publish|adopt` and `tfd reconcile`; `publish` and `adopt` need the owner's typed confirmation; keys only from environment variables, catalog writes only through the owner's publish key) ← R-12 to R-18.
- Card §2.0 ("tfd stays Apache-2.0 and Trifold (AGPL) imports it") ← R-21.
- Card **AC-20** (dry-run diff, nothing applied until the owner confirms; never touches objects outside the prefix on Krono Works) ← AC-2, AC-4, AC-5, AC-6, AC-13; rules R-4, R-6, R-7, R-15, R-19.
- Card **AC-24** (`diff` on heno's sandbox lists every product, price, coupon and portal change and writes nothing; `publish` applies the same plan after confirmation; a second run is a no-op) ← AC-2, AC-4, AC-12, AC-13; rules R-6, R-14, R-15.

**Licence note (r2): why commerce does not build on the four FSL files.** `stripe-menu.ts`, `menu.ts`, `adopt.ts` and `policy.ts` are FSL today. Their import closure, from a walk of the static imports on `dev` at 627b97c:

- `stripe-menu.ts` → `menu.ts` → `commodity.ts` → `src/ledger/postings.ts` (FSL ledger; type import from `@autumn/balance-engine`) → `ledger/ids.ts`, `ledger/util.ts`; `menu.ts` also → `generated/menu.validator.ts`, `ledger/compiled-validator.ts`; `billing/types.ts` → `src/types.ts`.
- `policy.ts` → `share.ts` → `money.ts` → `src/ledger/postings.ts`; plus `generated/policy.validator.ts`.
- `adopt.ts` → `src/ledger/run.ts` → `src/engine.ts` → `@autumn/balance-engine` (runtime), and directly → `ledger/ids.ts`, `handle.ts`, `rows.ts` (which itself imports `ledger/run.ts` and `@autumn/balance-engine`), `grants.ts`, and `adjust.ts` → `src/ledger/replay.ts`; 31 tfd source files plus `schema/mapping/*` in all.

The closure reaches the ledger and the balance engine, so r2 relicenses none of these files: commerce writes the few pieces it needs fresh under `src/commerce/` (R-21). Two ways to reuse more later, both the owner's call: (a) extract the pure, ledger-free parts (`toStripeForm`, the idempotency digest, the `StripeOp` shapes) into a new Apache-2.0 file that both `stripe-menu.ts` and commerce import, the owner relicensing just those lines; (b) leave school billing on FSL and keep the two code paths separate, as r2 does.

## Acceptance criteria

- **AC-1** `tfd catalog check` passes on the four fixtures. It exits 1, naming the key and JSON path, for: a lookup key without the prefix, a coupon whose `appliesTo` names a missing item, a promo coupon missing from the catalog, both `amountOff` and `percentOff`, and an amount that differs from `--prices`. It makes no network request.
- **AC-2** `planCatalog` on an empty account gives creates only. Run twice on the same inputs it gives byte-identical JSON. On the state that results from applying it, it gives an empty plan.
- **AC-3** Changing an item's amount plans one price create with `transfer_lookup_key=true` under the same key and one archive of the old price, for a new key (`tf_space_monthly`) and an adopted one (`hbt_seed`) alike. A coupon whose `appliesTo` names the key needs no change. No op deletes anything.
- **AC-4** `applyPlan` refuses, before any write, a plan with an update or archive on an object that lacks the prefix, `metadata.space_id` or the catalog's `metadata.tfd_prefix`, a plan with conflicts, and a plan whose `stateHash` no longer matches. Applying the same plan twice sends the same idempotency keys, and the second run changes nothing.
- **AC-5** On a fake account holding Space `heirbloom` (`hbt_`) and a second Space with its own prefix, plus buzz-school objects with `metadata.b4u_key`: the `hbt` plan has no op on any other object, even when the `hbt` catalog is emptied; a wanted lookup key held by the other Space is a `lookup_key_taken` conflict, and publish refuses it.
- **AC-6** A prefixed object with the Space's `space_id` but no `tfd_origin` is listed as `unmanaged` and is never archived.
- **AC-7** On a Heirbloom-like account with `hbt_seed`, `hbt_checkup_annual` and `hbt_checkup_winter_2026` and no tfd metadata, `adopt` plans metadata-only updates and no create. An object whose amount differs is reported and not adopted. After adopting, `diff` shows no create for the adopted keys.
- **AC-8** `checkoutParams` refuses `unknown_item`, `mixed_intervals`, `coupon_not_applicable` and `schedule_not_supported`. An accepted session's metadata carries `space_id` and `tfd_session=1`.
- **AC-9** `portalConfigOf` returns a configuration with the Space's `space_id`, only the Space's subscription products, and no `is_default`.
- **AC-10** `reduceCommerce`: replaying an event changes nothing; a `customer.subscription.updated` older than the one held is ignored; `charge.refunded` revokes the refunded item's grants; an event for a foreign object is marked `foreign` and changes nothing.
- **AC-11** A bundle test for `src/commerce/index.ts`, like `tests/cloud-bundle.test.ts`, passes: only `node:crypto` and `node:util`, no `node:fs`, DuckDB, `src/index.ts` or `@autumn/balance-engine`, no `eval` and no `new Function`.
- **AC-12** `tfd catalog diff --space heno` on the heno fixture against a recorded sandbox state lists every product, price, coupon and portal change, and the fake Stripe client records only GET requests.
- **AC-13** `tfd catalog publish` prints the plan and the account, applies nothing until the Space id is typed, refuses without a TTY, has no `--yes` option, refuses a live publish of a `confirmed: false` catalog, and a second run prints "Nothing to publish" and sends no write.
- **AC-14** An option value that looks like `sk_…` or `rk_…` is refused and not echoed. No command reads a key file. `publish` and `adopt` read only `TFD_STRIPE_PUBLISH_KEY` and fail when it is unset, even if `TFD_STRIPE_KEY` is set; `check`, `diff` and `reconcile` never read `TFD_STRIPE_PUBLISH_KEY`. No output or error contains more than the key's last 4 characters. A live publish with an `sk_live_` key is refused.
- **AC-15** `tfd reconcile --space` sends only GET requests and exits 0, 1 or 2 as R-17 says. `--space` with `--school` exits 2. The existing `tfd reconcile --school` tests pass unchanged.
- **AC-16** The `tf_space` fixture's founding offer is the price `tf_space_founding_annual`; no coupon in either Trifold fixture has `duration: "forever"`; no Trifold key contains an amount.
- **AC-17** A licence test walks the import graph from `src/commerce/index.ts` and fails, naming the file and the chain that reached it, when any imported repo file is not Apache-2.0 (its SPDX header, or `packages/atm/REUSE.toml` for a file without one), or when a file under `src/commerce/` lacks the SPDX header. It also fails if the graph reaches `@autumn/balance-engine`, `src/ledger/`, `src/handler/` or `src/billing/`.
- **AC-18** A fake Stripe client with the runtime key's permissions (it refuses catalog writes) can run `checkoutParams`, a portal session and `diff`, and can create, list, retrieve, cancel and release a subscription schedule and read a PaymentIntent; every catalog write in `applyPlan` fails with it.
- **AC-19** `tfd catalog check` (offline) fails `missing_prefix` for a `tf_books_…` key in the `tf_space` catalog (and the reverse), and fails any catalog with prefix `b4u` or `b4u_…`. Against an account holding `tfd_prefix=tf_space` objects, `planCatalog` refuses a `tf` catalog (`prefix_overlap`) and a key in it that starts with `tf_space_` (`foreign_prefix`). A `tf_space` plan never touches an object stamped `tfd_prefix=tf_books`, even within the same Space.
- **AC-20** `pricingItems` returns `[]` for the `tf_books` fixture (`"listed": false`) and every item for the other three; `checkoutParams` still accepts a `tf_books_…` item. (Not the card spec's AC-20.)

## Edge cases

| Case | What happens |
|---|---|
| Another Space on the account archives or renames its own objects | Not this Space's: not in its plan, no conflict unless it holds a key this catalog wants (R-19) |
| A hand-made Stripe price with this Space's prefix but no `space_id` | `adoptable`: an `adopt_first` conflict. `diff` lists it, `publish` refuses until `tfd catalog adopt` has stamped it, and nothing archives it |
| A hand-made price with the prefix and `space_id` but no `tfd_origin` | `unmanaged`: reported, never archived (R-7) |
| The account changed between `diff` and `publish` | `stateHash` differs: publish refuses and asks for a fresh diff (R-6) |
| Network error halfway through `applyPlan` | Stops; reports the ops done; the next run's plan holds only what is left, and repeated ops reuse their idempotency keys |
| Promotion code texts are what customers type and carry no prefix | Ownership comes from `metadata.tfd_key` (prefixed) and `space_id` on the promotion code, and from its coupon (R-3) |
| A code text already exists on the account for another Space | Stripe refuses duplicates among active codes: reported as `lookup_key_taken`; publish refuses |
| B4 Uni's own Space (b4uni.com) wants a prefix | `b4u` is reserved for school billing (R-2), so it picks another (owner's choice); buzz-school objects also carry `metadata.b4u_key` and stay foreign to every catalog (R-3) |
| An item's amount changes for live subscribers | New price, lookup key moved, old price archived; existing subscriptions keep the old price (R-5) |
| `schedule: "consent-auto-renew"` on Heirbloom's annual | Accepted by the schema, planned like any subscription price, refused by `checkoutParams` until ported (R-9) |
| A test key against a live catalog, or the reverse | The plan states the mode; `confirmed: false` blocks only live publishes; the confirmation names the mode |
| `tfd` run as `atm` (the alias kept for the rename) | Same commands; the alias is the rename cleanup's concern |
| Trifold's runtime key leaks | It cannot create, change or archive products, prices, coupons, promotion codes or portal configurations (R-18); it can create, change, cancel or release subscription schedules, and so change what a subscriber is billed next, as its Subscriptions write already allows; rotate it in Trifold |
| The publish key leaks | It can change the catalog but cannot charge, refund or read customers; revoke it in Stripe; the next `diff` shows any change it made |
| An agent asks to publish | It can run `check` and `diff`; `publish` has no non-interactive path, so it hands the plan to the owner |
| Owner wants to publish from Trifold's web UI | Not in v1: `/settings/commerce` shows the diff and the CLI command; a test-mode button is a later option |
| A commerce file needs a helper from an FSL file | Rewrite it in `src/commerce/`; never import it, and don't copy FSL code (AGENTS.md) unless the owner relicenses that file (R-21) |
| A visitor looks for Books on trifold.app/pricing | Not there: the `tf_books` catalog is unlisted (R-23); Books is sold through its own checkout links |
| Heirbloom adopts its winter coupon after its `redeemBy` (2026-12-31) | Adopt still stamps it (metadata only), so history and reconcile find it; nothing recreates or extends it, and checkout refuses it as Stripe does |
| One Space sells both Trifold Spaces and Books | Two catalogs, `tf_space` and `tf_books`, each with its own plan and objects (`tfd_prefix`); neither can archive the other's |
| Trifold's `tf_shop_monthly` becomes `tf_space_shop_monthly` (r5) | Nothing was published under the old key, so it is just a rename in the export; a published key renamed later is a new item (create) and a dropped one (archive) |
| Books moves from the menu path (`tf_books_std_…` and `tf_books_np_…` keys with amounts, test mode) to `tfd/commerce` | Its catalog publishes stable `tf_books_*` keys. The menu objects carry `b4u_key`, so `tfd/commerce` neither archives nor adopts them; the menu path archives them when they leave the menu. No live subscriber is affected (R-22) |
| A `tf_books` catalog item would make the same key as a menu price (`tf_books_std_…`) | `lookup_key_taken`: the menu object is foreign, so publish refuses; name catalog items so they never start with `std_` or `np_` |

## Risks

| Risk | Mitigation |
|---|---|
| A bug archives another seller's live price on Krono Works | Two independent checks (prefix and `space_id`), a re-check before each write, archive only `tfd_origin` objects, a test account with two Spaces in the suite (R-3, R-6, R-7, AC-5) |
| The restricted key can read the whole shared account | Stripe can't scope reads per object; the plan filters, and nothing foreign is printed beyond conflict keys |
| A compromised Trifold server rewrites prices | Its runtime key has no catalog write; only the owner's publish key does (R-18) |
| `tfd/commerce` drifts from Trifold's `SiteExportSchema` v3 | One schema: tfd owns `CatalogSchema` and `@trifold/sdk` imports it, or a shared golden export both validate in their tests |
| Duplicating logic already in `stripe-menu.ts` | Small and deliberate: commerce rewrites form encoding, the digest and the op shapes (tens of lines) so it can be Apache-2.0; school-menu functions stay as they are (R-21) |
| Licence: AGPL Trifold bundling FSL code | `tfd/commerce` is Apache-2.0 with no FSL imports, held by the licence test (R-21, AC-17) |
| Apache-2.0 commerce narrows what FSL protects | Only the catalog, checkout, portal and reducer code becomes permissive; the balance engine, ledger, handler, receipts' FSL parts and the CLI stay FSL. A hosted clone can reuse commerce but not the engine (owner's call, 2026-12-23) |
| Agents publish without the owner | No `--yes`, TTY only, and agents never hold the publish key (R-15, R-18) |
| Lookup-key transfer leaves an old price active by accident | Archive of the old price is in the same plan, and `diff` after publish must be empty (AC-2, AC-3) |

## Open questions

None. Answered by the owner on 2026-12-23 (r2):

- **Q1 Restricted key scope:** two keys per Space. A runtime key in Trifold with no catalog write, and a publish key with catalog write only, held by the owner (R-18).
- **Q2 Who may run `publish` and `adopt`:** only the owner, at a terminal, typing the Space id; no `--yes` and no agent path. Trifold's Publish button is not in v1 (R-15, R-16).
- **Q3 Licence:** "make tfd/commerce Apache-2.0". The commerce export and every file it imports are Apache-2.0, with no FSL imports (R-21, AC-17).

## Out of scope

- Implementation, tests, Stripe calls (test or live), releases and merges: code waits for the owner's approval of the card spec's mock-up.
- Trifold's side: Space DO tables, `POST /v1/checkout`, `POST /v1/portal`, webhooks, the outbox, success tokens and `/settings/commerce`.
- Porting Heirbloom's consented subscription schedule, and gift certificates in checkout (card §3).
- Changes to buzz-school's school billing or its `b4u_` lookup keys.
- **Follow-up: the r4 §2.0 rename cleanup.** Move `packages/atm` → `packages/tfd`; rename `atm-tests.yml` and `release-atm.yml` to their tfd names (tags are already `tfd-v*`); keep the `atm` bin and import alias for one release; in buzz-school, change the `"atm"` dependency key and `from "atm"` imports to `tfd` and point the URL at `justbry/tfd`; rename the local remote and folder `~/repos/atm` → `~/repos/tfd`. Frozen identifiers in `packages/atm/docs/frozen-identifiers.md` (including `atm:` idempotency keys) stay as they are; new commerce idempotency keys use `tfd:`.
- **Follow-up:** a `--trifold <url>` source for `tfd reconcile --space` that reads `GET /v1/entitlements` instead of a state file.
- Done in r5 (outside this repo): `trifold-offers.md` R-4 now names the stable keys and `tf_space_shop_monthly`.
- Done: the card (now `docs/design/promos-gifts-via-trifold.md` in justbry/press) and its spec (`docs/specs/press.md`, r6) follow r2 in justbry/press PR #2: §2.1 has no Publish button, §2.2 has the runtime and publish keys, and R-22, R-26 and D11 match. The Press mock-up needs the owner's re-approval at r6.
- Key files (dropped in r2: environment variables from a password manager are simpler and leave nothing on disk).
