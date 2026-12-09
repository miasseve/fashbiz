# Open security issues

Issues found during development that are **not** fixed by the change that found them, recorded
here so they don't get lost. Each one should become a task on the board.

Fixed issues are removed from this file — git history is the record.

---

_No open issues._

Both previously listed issues were fixed on 2026-12-09:

1. **`storeId` taken from the request body on the AI analyse endpoints** — the route now derives
   the store from the session and ignores the body value entirely, so one store can no longer use
   a competitor's approved listings as the style reference for its own.
   (`src/app/api/ai/analyze-product/route.js`)

2. **A failed token decrypt silently fell back to the base store** — `resolveStoreConfigForUser`
   now passes the `oauth-unavailable` marker through instead of collapsing it to `undefined`
   (which every helper reads as "use the base store"), and `buildShopifyClient` refuses the call.
   A connected-but-broken store therefore skips the Shopify step and logs it, instead of silently
   creating, editing or deleting its products on Ree's own shop. The failure is also recorded on
   the `ShopifyStore` row (`lastConnectionError`) so it shows up on the admin
   Shopify-connections screen rather than only in the console.
   (`src/lib/shopifyStoreResolver.js`, `src/actions/shopifyAction.js`)
