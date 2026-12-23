# tfd commerce: the `tfd/commerce` library and the `tfd catalog` CLI

> "tfd stays named tfd and becomes the commerce library and CLI. Trifold (AGPL) imports a pinned release. There is no separate tfd service." (owner, 2026-12-23; card `promos-gifts-via-trifold.md` r4 §2.0)

**r1, 2026-12-23. Spec only.** Nothing is built, no Stripe call is made (test or live), and nothing is released until the owner approves the card spec's mock-up (`~/.t3/content/cards/spec/promo-gift-cards.md`). This spec has no screens (`"ui": false`): it is a library and a CLI.

Sources: the card r4 §1 (the site export's `catalog` block), §2.0–2.2, §2.4 and §7; the card spec's R-22, R-26, AC-20 and AC-24; `trifold-offers.md` R-1 and R-4; and on `dev` (627b97c, tfd 0.12.1) `packages/atm/src/billing/stripe-menu.ts`, `menu.ts`, `adopt.ts`, `src/cloud.ts` (the Worker-safe entry from PR #115's line of work) and `src/cli.ts`.

## Problem

- **Trifold has agreed on tfd as its commerce engine, but tfd has no commerce surface yet.** Card r4 §2.0 names a `tfd/commerce` export and `tfd catalog` commands, and the card spec's R-22, R-26, AC-20 and AC-24 depend on them. tfd has no spec for either, so nothing says what "refuses objects outside the Space" or "a second publish is a no-op" means in code.
- **What tfd has today is shaped for one caller.** `menuToStripe`, `checkoutParams` and `portalConfigOf` in `billing/stripe-menu.ts` take buzz-school's school `Menu` (tiers, add-ons, member codes). Every lookup key is built as `b4u_<school8>_<item>_<amount>_<currency>` (`lookupKeyOf`), objects are marked with `metadata.b4u_key`, and coupons are percent-off only. A site export's `catalog` block is different: explicit lookup keys (`hbt_seed`), one-time and subscription items, amount-off coupons, and grants.
- **Nothing in tfd adopts existing Stripe objects.** `billing/adopt.ts` adopts a caller's *database rows* into tfd's grants; it never reads Stripe. Heirbloom is live (since 2026-12-10) and its cutover (§2.4) has to adopt its products, prices and coupons by lookup key without recreating anything.
- **One Stripe account holds two Spaces.** Heirbloom and B4 Uni share the Krono Works account (§2.2). A sync that archives "whatever is not in the catalog" would archive the other Space's live prices.
- **The CLI has no catalog commands**, and the one `tfd reconcile` there is compares a *school's* ledger with a folder of Stripe list dumps (`--school`, `--stripe <folder>`). It has no notion of a Space.
- **Licence mismatch.** Card §2.0 says "tfd stays Apache-2.0", but `AGENTS.md` licenses `packages/atm` as FSL-1.1-ALv2. Trifold is AGPL, and an AGPL program importing FSL code needs a decision (Q3).

## Goals / Non-goals

**Goals**
- One importable module, `tfd/commerce`, that holds the catalog schema and turns a catalog into a Stripe plan, applies it safely, adopts existing objects, builds Checkout and portal parameters, and reduces subscription events to entitlements. It runs in Bun, in Node and in a Cloudflare Worker with `nodejs_compat`.
- CLI commands for the owner, agents and site CI: `tfd catalog check | diff | publish | adopt` and `tfd reconcile --space`.
- Hard safety on a shared Stripe account: a Space never writes to another Space's objects, and nothing archives what tfd did not create or adopt.
- Three example catalogs (`heno_`, `hbt_`, `tf_`) with placeholder prices, marked as placeholders.
- Every rule traces to the card spec (R-22, R-26, AC-20, AC-24), so the two specs line up.

**Non-goals**
- No implementation, Stripe call, release or merge in this PR.
- No separately deployed tfd service: Trifold's API stays the only commerce API (§2.0).
- No change to buzz-school's school billing: `menuToStripe`, `checkoutParams` for school menus, `lookupKeyOf` and the `b4u_` keys keep their behaviour.
- No webhook handler, outbox or Space DO tables: those are Trifold's (§2.1). tfd gives it the pure reducer.
- No balance engine in `tfd/commerce` (`handleStripeEvent` stays where it is).
- No porting of Heirbloom's consented subscription schedule (`schedule: "consent-auto-renew"`) yet: the schema accepts it, and checkout refuses it until a later revision ports it (§2.4 step 4).

## Users & scenarios

1. **The owner publishes heno's sandbox catalog.** heno's build writes `/.well-known/trifold.json`. The owner runs `tfd catalog diff --space heno --export trifold.json` with heno's test key in `TFD_STRIPE_KEY`. It lists 3 products, 3 prices and 1 coupon to create, and the portal configuration, and writes nothing. `tfd catalog publish` prints the same plan and the account, the owner types `heno`, and the plan applies. Running publish again prints "Nothing to publish".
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
| CLI | `tfd reconcile --school` (offline, folder of Stripe dumps); no catalog commands | `tfd catalog check | diff | publish | adopt`, `tfd reconcile --space` (read-only); keys only from the environment or a key file | – |
| Example catalogs | None | `heno`, `hbt`, `tf` fixtures with placeholder prices and `"confirmed": false` | – |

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
  S -- "no, other Space" --> F
  S -- "absent" --> A["adoptable (adopt only), never planned"]
  S -- yes --> M{"metadata.tfd_origin created / adopted?"}
  M -- no --> U["unmanaged: reported, never archived"]
  M -- yes --> W["owned: may update or archive"]
```

## Spec table

| ID | Rule | Limit | Inputs → outputs |
|---|---|---|---|
| R-1 | **Catalog schema.** `CatalogSchema` matches the site export v3 `catalog` block: `prefix`, `currency`, `menuVersion`, `items[]` (`lookupKey`, `kind` `one_time`\|`subscription`, `interval` `month`\|`year` required for and only for subscriptions, `amount` in minor units, `name`, `grants[]`, optional `schedule: "consent-auto-renew"`), `coupons[]` (`id`, exactly one of `amountOff` or `percentOff`, `duration` `once`\|`repeating`\|`forever`, `durationInMonths` only with `repeating`, `appliesTo[]` lookup keys, optional `redeemBy` date, optional `codes[]` promotion-code texts), `giftItems[]`, and optional `confirmed` (default `false`). Unknown fields are refused. The validator is precompiled at build, like 0.12.1's, so no code is generated at run time. (Card R-22) | amount integer 1…99 999 999; ≤ 50 items, ≤ 20 coupons | JSON → `{ok, catalog}` or problems with JSON paths |
| R-2 | **Prefix.** `prefix` matches `^[a-z][a-z0-9]{1,7}$` (no underscore). Every item `lookupKey` and coupon `id` starts with `<prefix>_`. `giftItems` and every coupon's `appliesTo` name grants and lookup keys in the same catalog. (Card R-22) | one prefix per catalog | catalog → problems |
| R-3 | **Ownership.** A Stripe object belongs to Space *S* with prefix *P* only when its key (price `lookup_key`, coupon `id`, or `metadata.tfd_key` on products, promotion codes and portal configurations) starts with `P_` **and** `metadata.space_id = S`. Any object with `metadata.b4u_key` (buzz-school's school billing) is foreign to every Space. Foreign objects are read only, to spot conflicts. (Card R-22, AC-20) | – | object, Space → owned \| adoptable \| unmanaged \| foreign |
| R-4 | **`planCatalog(catalog, stripeState, {spaceId})`** is pure (no I/O, no clock) and returns a `CatalogPlan`: `creates`, `updates`, `archives`, `conflicts`, the account id and mode from `stripeState`, and `stateHash` (a hash of the owned and conflicting objects it read). Ops come in a fixed order (products, prices, coupons, promotion codes, portal configuration; creates, then updates, then archives) and are sorted by key, so the same inputs give byte-identical JSON. A plan against a state that already matches is empty. (Card R-22, AC-20) | – | catalog, state → plan |
| R-5 | **Prices never change in place.** A changed amount, currency or interval on an existing lookup key is a new price created with `transfer_lookup_key=true`, and the old price is archived. Existing subscribers keep the old price. A changed name or grants is a product update. An item dropped from the catalog archives its prices and then its product. Nothing is ever deleted. | – | catalog vs state → ops |
| R-6 | **`applyPlan(plan, stripe, {spaceId})` is idempotent and refuses before it writes.** It refuses the whole plan, with no write, when any update or archive targets an object without the Space's prefix or `metadata.space_id`, when `plan.conflicts` is not empty, or when a fresh read gives a different `stateHash` (the account moved since the diff). Each op re-reads its target and re-checks ownership just before writing. Each write carries a deterministic idempotency key `tfd:<spaceId>:<op>:<digest>`. Every created object is stamped `metadata.space_id`, `metadata.tfd_key` and `metadata.tfd_origin=created`. On an error it stops and returns the ops applied so far; running it again finishes the rest. After a successful apply, `planCatalog` on the new state is empty. (Card R-22, AC-20, AC-24) | – | plan, client → applied ops or refusal |
| R-7 | **Archive only what tfd made or adopted.** An archive op is produced only for an owned object whose `metadata.tfd_origin` is `created` or `adopted`. A prefixed object with the Space's `space_id` but no `tfd_origin` (made by hand) is reported as `unmanaged` and never archived. (Card R-22, AC-20) | – | state → archives |
| R-8 | **`adopt(catalog, stripeState, {spaceId})`** matches by exact price `lookup_key` and coupon `id` only (products through their adopted prices, promotion codes through their adopted coupon). For each match with no `metadata.space_id` it plans a metadata-only update: `space_id`, `tfd_key`, `tfd_origin=adopted`. It refuses an object whose `space_id` names another Space, and reports, without adopting, one whose amount, currency, interval or discount differs from the catalog. It never creates, recreates or archives. Applied with `applyPlan`. (Card §2.4 step 2; R-22) | metadata writes only | catalog, state → adopt plan |
| R-9 | **`checkoutParams(catalog, input)`** is pure and returns Checkout Session params or a refusal: items by lookup key (`unknown_item`), `payment` mode for one-time items and `subscription` mode when any subscription is present, one interval per session (`mixed_intervals`), a coupon only from the catalog and only on items in its `appliesTo` (`coupon_not_applicable`), and `schedule_not_supported` for an item with a `schedule` until it is ported. Session and subscription metadata carry `space_id` and `tfd_session=1`, which the §2.4 flip uses to tell Trifold's sessions from a site's own. Prices are referenced by id from the applied state, never by amount. | – | catalog, input, price ids → params \| refusal |
| R-10 | **`portalConfigOf(catalog, ids, {spaceId})`** returns the Space's own named portal configuration: `metadata.space_id`, `metadata.tfd_key=<prefix>_portal`, products limited to the Space's subscription items, never `is_default`. `planCatalog` creates or updates it like any other object; portal sessions always pass its id, never the account default. (Card §2.2) | one per Space | catalog, ids → params \| null |
| R-11 | **`reduceCommerce(state, event)`** is a pure reducer over `checkout.session.completed`, `customer.subscription.created/updated/deleted`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded` and `charge.dispute.created`. It returns the new state and entitlement changes (`granted`, `revoked`) from each item's `grants`. It ignores a repeated `event.id`, applies a subscription event only if it is newer than the one it holds, and marks an event for an object the Space does not own as `foreign` without changing state. It imports nothing from the balance engine. | – | state, event → state, changes |
| R-12 | **Worker-safe.** `tfd/commerce` is `packages/atm/src/commerce.ts`, exported as `"./commerce"` in `package.json`. Its bundle (Wrangler-style, `nodejs_compat`) holds no `node:fs`, `node:path` or `node:child_process`, no DuckDB, no `src/index.ts`, no `@autumn/balance-engine`, no `eval` and no `new Function`. Functions that talk to Stripe take an injected client built on `fetch`, so the same code runs in the CLI and in a Worker. | node builtins: `node:crypto`, `node:util` only | bundle → test result |
| R-13 | **`tfd catalog check <export>`** needs no key and no network. It validates the export's `catalog` block (R-1, R-2), checks that every promo's `stripe.coupons` exist in the catalog, and with `--prices <file>` checks every amount against the site's constants (a `{lookupKey: amount}` JSON the site build writes). Exit 0 clean, 1 problems (each names the key and JSON path), 2 unusable input. Safe for site CI. (Card R-26) | – | export, prices → report, exit code |
| R-14 | **`tfd catalog diff --space <s> --export <file>`** reads Stripe and prints the plan (`--json` for the plan itself). It makes no Stripe write: every request it sends is a GET. A read-only restricted key is enough. Exit 0 nothing to do, 1 changes or conflicts, 2 bad input. (Card R-26, AC-24) | GET only | export, key → plan |
| R-15 | **`tfd catalog publish --space <s> --export <file>`** is the owner's step. It prints the plan, the account id and name, and the mode, then asks the owner to type the Space id (and `live` for a live key) on a terminal. It refuses without a TTY, refuses a plan with conflicts, refuses a live publish of a catalog with `confirmed: false` (trifold-offers R-1), and applies with `applyPlan`. A second run prints "Nothing to publish" and writes nothing. (Card R-22, R-26, AC-20, AC-24) | owner only (Q2) | export, key, confirmation → applied plan |
| R-16 | **`tfd catalog adopt --space <s> --export <file>`** prints the adopt plan (R-8), mismatches and refusals, asks for the same confirmation as publish, and applies only metadata writes. (Card §2.4, R-26) | – | export, key → adopted objects |
| R-17 | **`tfd reconcile --space <s>`** compares Stripe (subscriptions, invoices, refunds and the catalog objects the Space owns) with Trifold's state for the Space (`--state <file>`, a Space DO export) and prints the differences. It reads only: GET requests and no local writes. Exit 0 equal, 1 differences, 2 bad input, like today's reconcile. `--space` and `--school` together exit 2; `tfd reconcile --school` keeps its current behaviour. (Card R-26) | GET only | key, state → differences |
| R-18 | **Keys come only from the environment or a key file.** The Stripe key is read from `TFD_STRIPE_KEY`, else from `$TFD_KEY_DIR/<space>.stripe` (default `~/.config/tfd/stripe/<space>.stripe`). A key file readable by group or others is refused. No option takes a key, and an option value that looks like a Stripe key (`sk_…`, `rk_…`) is refused with the value redacted. Output and errors show only the key's mode and last 4 characters. A live write (`publish`, `adopt`) needs a restricted `rk_live_` key. (Card R-26) | – | env, file → key or refusal |
| R-19 | **Two Spaces on one account never touch each other.** `planCatalog`, `applyPlan`, `adopt`, `reconcile` and `reduceCommerce` all go through R-3. A lookup key or coupon id this catalog wants that another Space's object already holds is a `lookup_key_taken` conflict, and one held by an unstamped object with this prefix is `adopt_first`; publish refuses both. An owned object of another `space_id` with the same prefix is a `prefix_taken` conflict. Reads see the whole account (Stripe cannot scope a key to objects), so the filter, not the key, is the guard. (Card R-22, AC-20) | – | state with two Spaces → plan for one |
| R-20 | **Fixtures.** Three example catalogs, `heno`, `hbt` and `tf`, each a v3 site export with `"confirmed": false` and every amount marked as a placeholder. `tf` follows trifold-offers R-4: `tf_space_monthly`, `tf_space_annual`, `tf_space_founding_annual` and `tf_shop_monthly`, with the founding offer as its own price, not a forever coupon. They live in `docs/specs/tfd-commerce.fixtures/` now and move to `packages/atm/fixtures/commerce/` when the code is built. | placeholder prices only | – |

How this lines up with the card spec (`promo-gift-cards.md`):

- Card **R-22** (catalog export; publish only on owner Publish; never create or archive without the prefix and `metadata.space_id`) ← R-1, R-2, R-3, R-4, R-6, R-7, R-8, R-15, R-19.
- Card **R-26** (`tfd/commerce`; `tfd catalog check|diff|publish|adopt` and `tfd reconcile`; publish needs confirmation; keys from env or key file) ← R-12 to R-18.
- Card **AC-20** (dry-run diff, nothing applied until the owner confirms; never touches objects outside the prefix on Krono Works) ← AC-2, AC-4, AC-5, AC-6, AC-13; rules R-4, R-6, R-7, R-15, R-19.
- Card **AC-24** (`diff` on heno's sandbox lists every product, price, coupon and portal change and writes nothing; `publish` applies the same plan after confirmation; a second run is a no-op) ← AC-2, AC-4, AC-12, AC-13; rules R-6, R-14, R-15.

## Acceptance criteria

- **AC-1** `tfd catalog check` passes on the three fixtures. It exits 1, naming the key and JSON path, for: a lookup key without the prefix, a coupon whose `appliesTo` names a missing item, a promo coupon missing from the catalog, both `amountOff` and `percentOff`, and an amount that differs from `--prices`. It makes no network request.
- **AC-2** `planCatalog` on an empty account gives creates only. Run twice on the same inputs it gives byte-identical JSON. On the state that results from applying it, it gives an empty plan.
- **AC-3** Changing an item's amount plans one price create with `transfer_lookup_key=true` and one archive of the old price. No op deletes anything.
- **AC-4** `applyPlan` refuses, before any write, a plan with an update or archive on an object that lacks the prefix or `metadata.space_id`, a plan with conflicts, and a plan whose `stateHash` no longer matches. Applying the same plan twice sends the same idempotency keys, and the second run changes nothing.
- **AC-5** On a fake account holding Space `heirbloom` (`hbt_`) and a second Space with its own prefix, plus buzz-school objects with `metadata.b4u_key`: the `hbt` plan has no op on any other object, even when the `hbt` catalog is emptied; a wanted lookup key held by the other Space is a `lookup_key_taken` conflict, and publish refuses it.
- **AC-6** A prefixed object with the Space's `space_id` but no `tfd_origin` is listed as `unmanaged` and is never archived.
- **AC-7** On a Heirbloom-like account with `hbt_seed`, `hbt_checkup_annual` and `hbt_checkup_winter_2026` and no tfd metadata, `adopt` plans metadata-only updates and no create. An object whose amount differs is reported and not adopted. After adopting, `diff` shows no create for the adopted keys.
- **AC-8** `checkoutParams` refuses `unknown_item`, `mixed_intervals`, `coupon_not_applicable` and `schedule_not_supported`. An accepted session's metadata carries `space_id` and `tfd_session=1`.
- **AC-9** `portalConfigOf` returns a configuration with the Space's `space_id`, only the Space's subscription products, and no `is_default`.
- **AC-10** `reduceCommerce`: replaying an event changes nothing; a `customer.subscription.updated` older than the one held is ignored; `charge.refunded` revokes the refunded item's grants; an event for a foreign object is marked `foreign` and changes nothing.
- **AC-11** A bundle test for `src/commerce.ts`, like `tests/cloud-bundle.test.ts`, passes: only `node:crypto` and `node:util`, no `node:fs`, DuckDB, `src/index.ts` or `@autumn/balance-engine`, no `eval` and no `new Function`.
- **AC-12** `tfd catalog diff --space heno` on the heno fixture against a recorded sandbox state lists every product, price, coupon and portal change, and the fake Stripe client records only GET requests.
- **AC-13** `tfd catalog publish` prints the plan and the account, applies nothing until the Space id is typed, refuses without a TTY, refuses a live publish of a `confirmed: false` catalog, and a second run prints "Nothing to publish" and sends no write.
- **AC-14** An option value that looks like `sk_…` or `rk_…` is refused and not echoed. A key file readable by group or others is refused. No output or error contains more than the key's last 4 characters. A live publish with an `sk_live_` key is refused.
- **AC-15** `tfd reconcile --space` sends only GET requests and exits 0, 1 or 2 as R-17 says. `--space` with `--school` exits 2. The existing `tfd reconcile --school` tests pass unchanged.
- **AC-16** The `tf` fixture's founding offer is the price `tf_space_founding_annual`; no coupon in it has `duration: "forever"`.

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
| Prefix `b4u` for B4 Uni's own Space, while buzz-school school menus also use `b4u_` keys | buzz-school objects carry `metadata.b4u_key` and no `space_id`, so they are foreign to every Space (R-3). School accounts are the schools' own, so the overlap is only on Krono Works, phase 4 |
| An item's amount changes for live subscribers | New price, lookup key moved, old price archived; existing subscriptions keep the old price (R-5) |
| `schedule: "consent-auto-renew"` on Heirbloom's annual | Accepted by the schema, planned like any subscription price, refused by `checkoutParams` until ported (R-9) |
| A test key against a live catalog, or the reverse | The plan states the mode; `confirmed: false` blocks only live publishes; the confirmation names the mode |
| `tfd` run as `atm` (the alias kept for the rename) | Same commands; the alias is the rename cleanup's concern |

## Risks

| Risk | Mitigation |
|---|---|
| A bug archives another seller's live price on Krono Works | Two independent checks (prefix and `space_id`), a re-check before each write, archive only `tfd_origin` objects, a test account with two Spaces in the suite (R-3, R-6, R-7, AC-5) |
| The restricted key can read the whole shared account | Stripe can't scope reads per object; the plan filters, and nothing foreign is printed beyond conflict keys. Scope is the owner's (Q1) |
| `tfd/commerce` drifts from Trifold's `SiteExportSchema` v3 | One schema: tfd owns `CatalogSchema` and `@trifold/sdk` imports it, or a shared golden export both validate in their tests |
| Duplicating logic already in `stripe-menu.ts` | Reuse `StripeOp`, `toStripeForm` and the idempotency digest; leave school-menu functions as they are; the catalog code is a sibling, not a fork |
| Licence: AGPL Trifold bundling FSL code | Decide before the first release Trifold pins (Q3) |
| Agents publish without the owner | Publish needs a TTY confirmation; who may run it is Q2 |
| Lookup-key transfer leaves an old price active by accident | Archive of the old price is in the same plan, and `diff` after publish must be empty (AC-2, AC-3) |

## Open questions

- **Q1 Restricted key scope.** Card §2.2 widens each Space's key to Products, Prices, Coupons, Promotion Codes, Customers, Subscriptions, Subscription Schedules, Billing Portal, Invoices (read) and Refunds, overriding ledger decision 7. Does the CLI use that same key, or a separate publish key (write on catalog objects only) while Trifold's runtime key stays narrower?
- **Q2 Who may run `publish` (and `adopt`)?** Only the owner at a terminal (proposed), or also an agent with a plan hash the owner approved, or Trifold's `/settings/commerce` Publish button only, with the CLI limited to test mode?
- **Q3 Licence of `tfd/commerce`.** `packages/atm` is FSL-1.1-ALv2 (`AGENTS.md`), but card §2.0 says tfd is Apache-2.0 and AGPL Trifold imports it. Make the commerce files Apache-2.0 (like `tfd-notes`, with no FSL imports, so `stripe-menu.ts` helpers would be relicensed or rewritten), or keep FSL and confirm that AGPL Trifold may import it?

## Out of scope

- Implementation, tests, Stripe calls (test or live), releases and merges: code waits for the owner's approval of the card spec's mock-up.
- Trifold's side: Space DO tables, `POST /v1/checkout`, `POST /v1/portal`, webhooks, the outbox, success tokens and `/settings/commerce`.
- Porting Heirbloom's consented subscription schedule, and gift certificates in checkout (card §3).
- Changes to buzz-school's school billing or its `b4u_` lookup keys.
- **Follow-up: the r4 §2.0 rename cleanup.** Move `packages/atm` → `packages/tfd`; rename `atm-tests.yml` and `release-atm.yml` to their tfd names (tags are already `tfd-v*`); keep the `atm` bin and import alias for one release; in buzz-school, change the `"atm"` dependency key and `from "atm"` imports to `tfd` and point the URL at `justbry/tfd`; rename the local remote and folder `~/repos/atm` → `~/repos/tfd`. Frozen identifiers in `packages/atm/docs/frozen-identifiers.md` (including `atm:` idempotency keys) stay as they are; new commerce idempotency keys use `tfd:`.
- **Follow-up:** a `--trifold <url>` source for `tfd reconcile --space` that reads `GET /v1/entitlements` instead of a state file.
