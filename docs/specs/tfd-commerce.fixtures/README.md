# tfd commerce example catalogs (PLACEHOLDER prices)

Four site exports (`/.well-known/trifold.json`, v3) cut down to `version`, `space`, `origin`, `promos[]` (`id`, `kind`, `stripe`) and `catalog`: what `tfd/commerce` reads, plus the fields that identify the export. They are examples for the spec `../tfd-commerce.md` (R-20), not real catalogs.

**Every amount, name, date and code here is a PLACEHOLDER (owner to confirm).** Each catalog has `"confirmed": false`, so a live publish refuses it (R-15). Amounts are in cents. `b4u_` is reserved for B4 Uni school billing and appears in no catalog.

| File | Space | Prefix | Notes |
|---|---|---|---|
| `heno.catalog.json` | `heno` | `heno_` | Own Stripe sandbox; first on Trifold |
| `hbt.catalog.json` | `heirbloom` | `hbt_` | Shared Krono Works account; adopted, not created (§2.4) |
| `tf_space.catalog.json` | `trifold` | `tf_space_` | Trifold Spaces. Stable keys (`tf_space_monthly`): a price change moves the key, it doesn't rename it. The founding offer is its own price, not a forever coupon (trifold-offers R-4) |
| `tf_books.catalog.json` | `trifold-books` | `tf_books_` | Trifold Books. Stable keys (`tf_books_starter_monthly`). `"listed": false`: never on a pricing page (R-23) |

They move to `packages/atm/fixtures/commerce/` when the code is built.
