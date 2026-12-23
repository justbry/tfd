# tfd commerce example catalogs (PLACEHOLDER prices)

Three site exports (`/.well-known/trifold.json`, v3) cut down to what `tfd/commerce` reads: `space`, `promos[].stripe` and `catalog`. They are examples for the spec `../tfd-commerce.md` (R-20), not real catalogs.

**Every amount, name, date and code here is a PLACEHOLDER (owner to confirm).** Each catalog has `"confirmed": false`, so a live publish refuses it (R-15). Amounts are in cents.

| File | Space | Prefix | Notes |
|---|---|---|---|
| `heno.catalog.json` | `heno` | `heno_` | Own Stripe sandbox; first on Trifold |
| `hbt.catalog.json` | `heirbloom` | `hbt_` | Shared Krono Works account; adopted, not created (§2.4) |
| `tf.catalog.json` | `trifold` | `tf_` | trifold-offers R-4: the founding offer is its own price, not a forever coupon |

They move to `packages/atm/fixtures/commerce/` when the code is built.
