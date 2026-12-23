# tfd commerce example catalogs (PLACEHOLDER prices)

Four site exports (`/.well-known/trifold.json`, v3) cut down to what `tfd/commerce` reads: `space`, `promos[].stripe` and `catalog`. They are examples for the spec `../tfd-commerce.md` (R-20), not real catalogs.

**Every amount, name, date and code here is a PLACEHOLDER (owner to confirm).** Each catalog has `"confirmed": false`, so a live publish refuses it (R-15). Amounts are in cents. `b4u_` is reserved for B4 Uni school billing and appears in no catalog. The Space id for Books (`trifold-books`) is a placeholder too.

| File | Space | Prefix | Notes |
|---|---|---|---|
| `heno.catalog.json` | `heno` | `heno_` | Own Stripe sandbox; first on Trifold |
| `hbt.catalog.json` | `heirbloom` | `hbt_` | Shared Krono Works account; adopted, not created (§2.4) |
| `tf_space.catalog.json` | `trifold` | `tf_space_` | Trifold Spaces. Keys carry the amount (`tf_space_monthly_800_usd`). The founding offer is its own price, not a forever coupon (trifold-offers R-4) |
| `tf_books.catalog.json` | `trifold-books` | `tf_books_` | Trifold Books. Keys carry the amount (`tf_books_starter_monthly_1900_usd`) |

They move to `packages/atm/fixtures/commerce/` when the code is built.
