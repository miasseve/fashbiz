# FASHBIZ / REE

Resale-commerce platform for secondhand & vintage stores. Brand name **Ree** / **leStores AI**.

A store photographs a second-hand item, the AI writes the listing (title, description,
category, fabric, condition, suggested price), and the item is published to the store's own
Shopify storefront and to the Ree marketplace. When it sells, the consignor's share is paid
out automatically through Stripe Connect.

- **Live:** `lestores-ai.com` (also `re-e.dk`)
- **Companion app:** "Discover" — a separate repo ([APP-lovable-discover](https://github.com/miasseve/APP-lovable-discover)) that consumes this app's `/api/public/*` API
- **All prices are in DKK.**

This README is the handover document for this repo. It assumes no prior knowledge of the
project. Read [Architecture](#architecture) and [How a product gets created](#how-a-product-gets-created-the-core-flow)
first — everything else is reference.

---

## Table of contents

1. [Quick start](#quick-start)
2. [Environment variables](#environment-variables)
3. [Architecture](#architecture)
4. [How a product gets created (the core flow)](#how-a-product-gets-created-the-core-flow)
5. [AI logic](#ai-logic)
6. [Integrations](#integrations)
7. [Database structure](#database-structure)
8. [Roles, auth and route protection](#roles-auth-and-route-protection)
9. [Subscriptions, limits and feature flags](#subscriptions-limits-and-feature-flags)
10. [Dependencies](#dependencies)
11. [Deployment](#deployment)
12. [Known bugs and limitations](#known-bugs-and-limitations)
13. [Outstanding developments](#outstanding-developments)
14. [Conventions and gotchas](#conventions-and-gotchas)
15. [Further reading](#further-reading)

---

## Quick start

Requires **Node 22.x** (pinned in `package.json` → `engines`).

```bash
git clone https://github.com/<org>/fashbiz.git
cd fashbiz
npm install
cp .env.example .env.local   # then fill in the values — see below
npm run dev
```

Open <http://localhost:3000>.

| Script | Purpose |
|--------|---------|
| `npm run dev` | Dev server (Turbopack) |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint (flat config, `next/core-web-vitals`) |

If the build runs out of memory:

```bash
NODE_OPTIONS="--max-old-space-size=8192" npm run build
```

**There is no test framework configured.** `npm run build` is the de-facto check — it
type-checks nothing (this is plain JS) but it does catch import errors, bad JSX and
server/client boundary mistakes. Run it before every push.

### Minimum to get a working local login

You do not need every key to boot. For login to work you need:

- `MONGODB_URI`
- `AUTH_SECRET`

Add `STRIPE_SECRET_KEY` for the subscription and pricing pages, `OPENAI_API_KEY` +
Cloudinary keys for product uploads, and the Shopify keys for storefront sync. Pages whose
integration is unconfigured will error on that page only.

---

## Environment variables

`.env.example` in the repo root is the authoritative list and carries inline comments. Copy
it to `.env.local` (git-ignored — never commit real secrets) and fill it in from the Vercel
project: **Vercel → Project → Settings → Environment Variables**.

Grouped summary:

| Group | Keys | Notes |
|-------|------|-------|
| App / URLs | `APP_NAME`, `NEXT_PUBLIC_BASE_URL`, `NEXT_PUBLIC_FRONTEND_URL`, `NEXT_PUBLIC_FRONTEND_LIVE_URL` | |
| Database | `MONGODB_URI` | Required for login |
| Auth | `AUTH_SECRET`, `REFERRAL_SECRET_KEY` | `AUTH_SECRET` also signs the Discover and impersonation tokens |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | |
| Cloudinary | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | |
| OpenAI | `OPENAI_API_KEY` | |
| Email (SMTP) | `EMAIL_USER`, `EMAIL_PASS`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | |
| Shopify (base store) | `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_STOREFRONT_DOMAIN`, `SHOPIFY_ADMIN_ACCESS_TOKEN`, `SHOPIFY_API_SECRET`, `SHOPIFY_FACEBOOK_PUBLICATION_ID` | Ree's own fallback storefront |
| Shopify OAuth app | `SHOPIFY_APP_CLIENT_ID`, `SHOPIFY_APP_CLIENT_SECRET`, `SHOPIFY_OAUTH_REDIRECT_URI`, `SHOPIFY_OAUTH_SCOPES`, `PUBLIC_APP_URL` | Per-store connections. `SHOPIFY_OAUTH_REDIRECT_URI` must match an "Allowed redirection URL" in the Shopify app exactly. If `PUBLIC_APP_URL` is missing or localhost, webhook registration is skipped with a warning — OAuth still succeeds |
| Meta / Instagram | `META_CATALOG_ID`, `META_PAGE_ID`, `META_IG_ACCESS_TOKEN` | |
| Discover / mobile | `DISCOVER_APP_ORIGIN`, `MOBILE_PREVIEW_ORIGIN`, `REE_API_KEY` | `REE_API_KEY` is the shared secret the Discover app sends as `x-api-key` |
| Wix (legacy) | `WIX_CLIENT_ID`, `WIX_SITE_ID`, `WIX_API_KEY` | Superseded by Shopify — see [Legacy](#wix-legacy) |
| Misc | `TEST_STORE_USER_ID`, `CRON_SECRET` | `CRON_SECRET` authenticates the Vercel cron calls |

---

## Architecture

Next.js 16 **App Router** with Turbopack. There is no pages router anywhere. Rendering is a
mix of server components (default), client components (`"use client"`) and **server actions**
(`"use server"`) called directly from client components — server actions, not API routes, are
the main way data gets mutated.

```
src/
  app/                  App Router — routes, layouts, pages
    (auth)/             login, register, forgot/reset password, discover-login (SSO)
    admin/              Admin panel
    dashboard/          Store & consignor dashboard
    try/                Logged-out "try it free" guest flow
    cart/ checkout/     Marketplace buying flow
    product/            Public product pages
    api/                Route handlers (see below)
  actions/              Server actions — all data mutations
  components/           Shared UI (pricing/, seo/)
  features/             Redux slices (cart, product)
  lib/                  Business logic & integration clients
  models/               Mongoose schemas
  mails/                Nodemailer email templates
  auth.js               NextAuth config — callbacks, session shape
  auth.config.js        Providers (credentials + the impersonation branch)
  proxy.js              Middleware — route protection & role-based redirects
  store.js              Redux store setup
scripts/                One-off maintenance scripts (Shopify backfill, favicon, webhooks)
docs/                   Feature-level documentation (see Further reading)
```

`@/*` resolves to `./src/*` (`jsconfig.json`). Use it everywhere: `@/models/User`,
`@/lib/db`, `@/actions/authActions`.

### Where the logic lives

| Layer | Location | Rule |
|-------|----------|------|
| Pages & layouts | `src/app/**/page.jsx`, `layout.jsx` | Server components unless they need state |
| Mutations | `src/actions/*.js` (`"use server"`) | Called straight from client components |
| HTTP endpoints | `src/app/api/**/route.js` | Only for webhooks, cron, and external callers |
| Business logic | `src/lib/*.js` | Keep this framework-agnostic and importable from both |
| Schemas | `src/models/*.js` | Mongoose, one file per collection |
| Validation | `src/actions/validations.js` | Yup schemas |

### API surface

`src/app/api/` has five distinct audiences. Knowing which one you are in matters, because
they authenticate differently:

| Prefix | Audience | Auth |
|--------|----------|------|
| `api/public/*` | The Discover app and any other external client | `x-api-key` header = `REE_API_KEY`, plus a signed session token for store-only actions |
| `api/admin/*` | The admin panel | NextAuth session, role must be `admin` or `developer` |
| `api/developer/*` | Debug/diagnostic endpoints | `developer` role |
| `api/mobile/[...path]` | Mobile app catch-all | See `src/lib/mobile-api` |
| `api/cron/*`, `api/check-subscription` | Vercel cron | `CRON_SECRET` |
| everything else | The app's own browser clients | NextAuth session |

Webhook receivers: `api/stripe` (Stripe events), `api/shopify/webhook` (per-store Shopify
events), `api/webhook`.

### Database connection

`src/lib/db.js` caches the Mongoose connection on `global` so serverless invocations reuse
it. Always `await dbConnect()` at the top of anything that touches the DB.

### State

Redux Toolkit + redux-persist, persist key `"fash"`. Only the cart and the add-product
wizard need persisted state, so `PersistGate` is **not** at the root — it lives in
`src/components/PersistedState.jsx` and wraps only `/cart`, `/dashboard/add-product` and
`/try/add-product`. This matters: a root-level `PersistGate` with `loading={null}` blanks
every server-rendered page, because redux-persist cannot rehydrate on the server. Don't move
it back up.

---

## How a product gets created (the core flow)

This is the heart of the app. Follow it once and most of the codebase makes sense.

1. **Store opens `/dashboard/add-product`.** `src/lib/addProductPageData.js` loads
   everything the page needs in one round trip (user's active state, upsell flag, the
   store's Shopify collections).

2. **Photos upload straight to Cloudinary from the browser.** The browser asks
   `/api/upload/sign` (or `/api/public/upload/sign` for Discover) for a signed permission,
   then POSTs the file to Cloudinary directly. The photo bytes never pass through our
   server — this is deliberate and is the main reason uploads are fast. See
   `src/lib/productPhotoUpload.js`.

3. **AI analysis starts as soon as the first photo is up**, not when the form is submitted.
   `src/lib/aiProductAnalysis.js` → `analyzeProductImages(imageUrls, storeId, options)`.
   Called via `/api/ai/analyze-product` (session) or `/api/public/analyze-product` (Discover).

   > `/api/google-vision` also exists and **calls OpenAI, not Google Vision**, despite the
   > name. `@google-cloud/vision` is still in `package.json` but is not on the live path.

4. **The AI returns a structured object** matching a JSON schema (see [AI logic](#ai-logic)),
   which pre-fills the form: title, description, brand, category, subcategory, color,
   fabric, condition grade + notes, suggested price, and — if the store has a connected
   Shopify — which of that store's own collections the item belongs in.

5. **The store reviews and edits.** Nothing is auto-published; the human always confirms.

6. **Submit → `createProduct` in `src/actions/productActions.js`.** This writes the
   `Product` document, generates a barcode/SKU, and enforces the upload limits.

7. **Shopify sync** — `src/actions/shopifyAction.js`. The product is created on the store's
   own Shopify (or Ree's base store if the store has no connection), inventory is set at the
   right location, the brand is written to `vendor` and added as a tag, and the item is
   placed in the chosen collection. Collection placement runs in `after()` so it doesn't
   block the response.

8. **The item is now live** on the store's Shopify storefront, on the Ree marketplace, and
   in the Discover app's feed via `/api/public/products`.

When it sells (either through Ree checkout or on Shopify — `shopifySoldSync.js` watches for
the latter), the product is marked `sold`, and the consignor's split is paid out via Stripe
Connect.

---

## AI logic

Everything is in **`src/lib/aiProductAnalysis.js`** (~690 lines). Read that file; this
section explains the design decisions you cannot infer from it.

**Provider:** OpenAI. **Model:** `gpt-4o-mini` (`DEFAULT_AI_MODEL`). There is no fine-tuning
and no self-hosted model. `AI_MODEL_CHOICES` lists the alternatives (`gpt-4.1-mini`,
`gpt-4.1-nano`, `gpt-4o`) which can only be selected from the admin compare tool, for
testing before any switch — uploads always use the default.

### Structured Outputs, not prompt parsing

The request uses OpenAI **Structured Outputs** with `strict: true`, so the model must return
JSON matching a fixed schema. There is no text parsing and no retry-on-malformed loop.

The schema is **built per request** (`buildProductResponseSchema`) rather than being a
constant, so the store's own Shopify collections can be injected as a *closed enum* — the
model can only choose a collection that actually exists in that store. For a guest, or a
store with no connected Shopify, the built schema is byte-identical to the original
constant: no extra property, no extra `required` entry. That equivalence is intentional, so
the per-store feature provably cannot change behaviour for those callers. Preserve it.

### The pipeline

```
imageUrls
  → lightPhotoUrl()        downscale the Cloudinary URL before sending (aiPhotoSize.js)
  → loadOwnerCollections() fetch the store's Shopify collections (cached)
  → buildCollectionPromptBlock() + buildProductResponseSchema()
  → OpenAI chat completion, Structured Outputs, detail: "high"
  → normalizeProductResponse()  (lib/normalize.js)
  → resolveStoreCollection()    map the model's choice back to a real collection id
  → tagRulesForCollection()     (lib/collectionTagRules.js) extra tags the collection needs
```

Supporting modules:

| File | Role |
|------|------|
| `lib/taxonomy.js` | `CATEGORIES`, `SUBCATEGORIES`, `NORMALIZED_FABRICS` — the closed vocabularies the AI must choose from |
| `lib/aiPhotoSize.js` | `LIGHT_PHOTOS_ON` — sends a downscaled photo URL to the AI. Big speed win, no measured accuracy cost |
| `lib/normalize.js` | Coerces the AI response into the shapes the `Product` schema expects |
| `lib/colorNaming.js` | Maps a hex value to a human colour name |
| `lib/storeCollections.js` | Loads + caches a store's Shopify collections (`ShopifyCollectionCache`) |
| `lib/collectionTagRules.js` | Tags that must accompany a given collection |
| `lib/storeCategoryFacts.js` | Per-store category hints fed into the prompt |
| `lib/embeddings.js` | `retrieveSimilarProducts`, `buildEmbeddingText` — only used by the polish round, currently off |

### Two things that look like bugs but are deliberate

**1. The AI never picks a brand collection.** It is explicitly instructed to choose by
garment type (a Gucci jacket → "Jakker", not → "Gucci"). This is correct: brand collections
on Shopify are *automatic* (rule-based), and the Shopify API **rejects**
`collectionAddProducts` on an automatic collection. Picking one would just fail.

Brand placement is instead achieved by writing the detected brand into Shopify's `vendor`
field and adding it as a tag — which is what the brand collections' rules actually match on.
See `BRAND_AS_VENDOR` in `src/actions/shopifyAction.js`.

> Historical note worth knowing: before December 2026, Ree wrote the *store name* into
> `vendor` and never tagged the brand, so Ree-created products matched no brand rule and
> were invisible in every brand collection and in the Brands filter. This is fixed
> **forward-only** — products uploaded before the fix still need a backfill (see
> [Outstanding developments](#outstanding-developments)).

**2. The "polish" second round is off.** `USE_POLISH_ROUND = false`. It looked up similar
approved listings and made a second AI call to rewrite the answer in their style. It was
disabled in December 2026 because it added seconds and — since the second call cannot see
the photos — it could turn a correct detail into a wrong one. With it off, the
similar-listings lookup is skipped too (it only fed the polish), so the form fills straight
after the AI reads the photos. `REFINE_BELOW_CONFIDENCE = 0.7` only applies when it is on.
Set the flag to `true` to bring both back.

### Review queue

Low-confidence results are flagged. `Product.needsReview` + `Product.aiConfidenceScore`
drive `/dashboard/review-queue` and `/api/ai/review-queue`; approving a product copies it
into `ApprovedProduct`, which is the corpus the (currently off) polish round learns style
from.

### Other AI endpoints

| Route | Purpose |
|-------|---------|
| `/api/ai/analyze-product` | Main analysis (session-authenticated) |
| `/api/public/analyze-product` | Same, for Discover (`x-api-key`) |
| `/api/ai/suggest-price` | Price suggestion on its own |
| `/api/ai/approve-product` | Move a reviewed product into `ApprovedProduct` |
| `/api/predict-points` | DKK-points prediction (`lib/dkkPointsRules` / `actions/dkkPointsRules.js`) |
| `/api/google-vision` | Legacy name — calls OpenAI |

---

## Integrations

### Shopify

The most involved integration. Two distinct modes exist side by side:

**Base store** — Ree's own Shopify, configured by the `SHOPIFY_STORE_DOMAIN` /
`SHOPIFY_ADMIN_ACCESS_TOKEN` env vars. The fallback for stores with no Shopify of their own.

**Per-store OAuth** — a store owner authorizes Ree's Shopify app and their products then go
to *their* storefront. Flow:

```
/api/developer/shopify-oauth/authorize-link  → generate the install URL (ShopifyOAuthState)
  → merchant authorizes on Shopify
  → /api/shopify/oauth/callback              → exchange code, encrypt + store the token
  → registerShopifyWebhooks()                → subscribe to product/order events
```

Key files:

| File | Role |
|------|------|
| `lib/shopifyOAuth.js` | The OAuth dance |
| `lib/shopifyStoreResolver.js` | **Start here.** `resolveStoreConfigForUser(userId)` decides which Shopify a given user writes to |
| `lib/shopifyClientCredentials.js` | Builds an authenticated Admin API client |
| `actions/shopifyAction.js` | Product create / update / delete / collection placement — the big one |
| `actions/shopifyWebhookActions.js`, `actions/shopifyOAuthWebhooks.js` | Inbound webhook handling |
| `lib/shopifySoldSync.js` | Detects items sold on Shopify and marks them sold in Ree |
| `lib/shopifySettings.js`, `lib/storeCollections.js` | Settings and collection cache |
| `actions/encryption.js` | Encrypts stored access tokens at rest |

Things to know before touching this area:

- **Admin GraphQL mutations are synchronous.** The long `sleep()` calls that used to sit
  between them were defensive, not required. `FAST_PRODUCT_EDIT = true` shortens them; set
  it to `false` to restore the original timings if variants/sizes ever come out wrong.
- **A broken connection must fail loudly.** If a store's stored token cannot be decrypted,
  `resolveStoreConfigForUser` returns `{ source: "oauth-unavailable" }` and
  `buildShopifyClient` throws `SHOPIFY_STORE_UNAVAILABLE`. It must **never** silently fall
  back to Ree's base store — that previously meant writing and deleting products on the
  wrong shop. The failure is also recorded as `ShopifyStore.lastConnectionError` for the
  admin screen.
- Store identity on the storefront rides on a `store_label` metafield, not on `vendor`
  (see `lib/store-label` equivalent on the Discover side, and `/api/shopify/sync-metafields`).
- `ShopifyCollectionCache` exists so every upload doesn't re-fetch the collection list.
- `ProcessedWebhookEvent` deduplicates webhook deliveries — Shopify retries.

### Stripe

Three separate uses:

1. **Subscriptions** — store plans. `lib/subscriptionService.js`, `actions/stripePlans.js`,
   `/api/stripe/plans`, `/api/stripe/subscription`, `/api/subscription/current`.
2. **Checkout** — marketplace purchases and add-on purchases.
   `/api/stripe/create-checkout-session`, `/api/stripe/addon-checkout`, `/api/payment-intent`.
3. **Connect** — consignor payouts. Store onboarding at `/dashboard/stripe-connect`,
   `/api/onboarding/refresh`, `/api/onboarding/success`.

Webhook receiver: **`/api/stripe`**, verified with `STRIPE_WEBHOOK_SECRET`. Note that
`User.isActive` is set to `true` only when a subscription is created — either through the
in-app checkout or via the `customer.subscription.created` webhook. **It is not set at
signup.** A lot of "why can't this store upload" questions come back to this.

Client-side: `@stripe/stripe-js` + `@stripe/react-stripe-js`.

### Cloudinary

All image hosting. `lib/cloudinary.js`, `actions/cloudinaryActions.js`.

Uploads are **signed and direct from the browser** (`/api/upload/sign`,
`/api/public/upload/sign`), restricted to `allowed_formats=webp`.

Sizes are controlled by URL transform, not by storing multiple files.
`lib/photoThumb.js` exports `thumbUrl(url, width)` and `THUMB = { card: 400, row: 200,
detail: 800 }`; it inserts `c_limit,w_N,q_auto,f_auto` after `/image/upload/` and returns
non-Cloudinary URLs untouched. **Use it for every `<img>` in a list or grid** — a full-size
product photo is roughly 190 KB where the 400px card version is 39 KB.

### Discover (the companion app)

Discover is a separate repo/deployment that uses this app as its backend over
`/api/public/*`. There are two layers of trust:

- **`x-api-key: REE_API_KEY`** proves the request comes from Discover's *server*
  (`lib/apiKeyMiddleware.js` → `requireApiKey`, plus `handlePreflight` for the CORS
  preflight that a custom header triggers — every public route re-exports both).
- **A signed session token** proves *which user* is behind it, for store-only actions like
  "mark as sold". `lib/discoverSession.js`, issued by `/api/public/auth/exchange`, 30-day
  TTL, format `base64url(JSON) + "." + base64url(HMAC-SHA256)`, HMAC key derived from
  `AUTH_SECRET` with `.update("discover-session-v1")` so it can never be confused with a
  NextAuth token. The api key alone is not enough here, because every product publicly
  exposes its owner's id as `store_id`.

Endpoints: `/api/public/products`, `/products/[id]`, `/products/[id]/sold`, `/stores`,
`/stores/[id]`, `/store/me`, `/reservations`, `/reservations/[id]/cancel`,
`/reservations/[id]/collect`, `/saves`, `/events`, `/analyze-product`, `/upload/sign`,
`/auth/exchange`. Serialization is centralised in `lib/publicProductSerializer.js` and
`lib/publicStoreSerializer.js` — change the shape there, not per route.

SSO for store owners: `/discover-login`, `/api/discover-login`, `/api/discover-signup`,
`lib/discoverRedirect.js`, `SsoCode` model.

Full contract: **[`docs/ree-discover-api-endpoints.md`](docs/ree-discover-api-endpoints.md)**.

### Meta / Instagram

Posts products to an Instagram catalog. `/api/instagram/post`, `InstagramPostLogs` model,
gated by plan (`canPostToInstagram` in `lib/planGating.js`).

### Email

Nodemailer over SMTP. Templates live in `src/mails/`.

### Wix (legacy)

`@wix/sdk`, `@wix/ecom`, `@wix/stores` are still in `package.json`, `WIX_*` env vars still
exist, `Product.wixProductId` is still a field, and `/api/wixCollections` still exists.
**Shopify replaced all of this.** Treat Wix references in comments as historical. See
[Known bugs](#known-bugs-and-limitations) for the one piece of Wix-era code that is still
wired up.

---

## Database structure

MongoDB with Mongoose 8. Every model follows the recompilation-safe pattern:

```js
export default mongoose.models.Product || mongoose.model("Product", productSchema);
```

Without it, Next.js's dev hot-reload throws `OverwriteModelError`.

### Collections

| Model | What it holds |
|-------|---------------|
| **`User`** | The central document. Stores, consignors, brands, admins — all roles in one collection. Holds `role`, `isActive`, subscription info, Stripe customer/account ids, `branding`, `productLimitUpsell` |
| **`Product`** | Listings. See fields below |
| `Account` | Store account settings, incl. `demoProductLimit` |
| `Subscription`, `SubscriptionPlanDetails` | Plan state and plan definitions |
| `Transaction` | Payments and payouts |
| `AddOnPurchase` | One-off add-on purchases |
| `Cart` | Marketplace carts |
| `Reservation` | "Reserve in store" holds (`lib/reservationLib.js`) |
| `SavedProduct` | Discover "likes"/saves |
| `ApprovedProduct` | Human-approved listings — the style corpus for the AI polish round |
| `ShopifyStore` | A store's Shopify connection: encrypted token, location, `lastConnectionError` |
| `ShopifyOAuthState` | Short-lived CSRF state for the OAuth dance |
| `ShopifyCollectionCache` | Cached collection lists per store |
| `ProcessedWebhookEvent` | Webhook de-duplication |
| `Notification` | In-app notifications (bell) |
| `InstagramPostLogs` | Instagram post history |
| `KpiEvent` | Analytics events from Discover (`/api/public/events`) |
| `Referral`, `StoreReferralCode` | Referral programme |
| `PointRule` | DKK-points rules |
| `FabricOption` | Fabric vocabulary (read by the AI prompt) |
| `ContactSupport` | Support tickets |
| `SiteSetting` | Global settings editable from admin |
| `Session`, `Activeuser` | Session tracking / live-activity |
| `CronLogs` | Cron run history |
| `DeletedAccountBackup` | Snapshot taken before a hard account delete |

### `Product` — the fields that matter

```
sku, barcode (unique), title, brand, category, subcategory, description
color { name, hex }
price, priceApprox, pointsValue, brandPrice
images [{ url, publicId }]
size, fabric, condition_grade, condition_notes
userId          → User (the store that owns it)
consignorName, consignorEmail, consignorAccount
sold, soldVia ("ree" | "shopify"), soldAt
archived        → hidden from Home/Discover only; Shopify untouched
collect         → Ree Collect flow
needsReview, aiConfidenceScore
storeCollection { id, title, handle, isManual }
shopifyProductId, shopifyVariantId, shopifyInventoryItemId, shopifyLocationId
wixProductId    → legacy
isDemo, guestSessionId
hasInstagramPost
createdAt
```

Indexes (`src/models/Product.js`):

```js
{ userId: 1, createdAt: -1 }                    // the dashboard's main query
{ shopifyProductId: 1 }        { sparse: true } // webhook lookups
{ shopifyInventoryItemId: 1 }  { sparse: true } // inventory webhook lookups
{ consignorEmail: 1, createdAt: -1 }            // consignor views
{ guestSessionId: 1 }                           // guest flow
```

`Notification` is indexed on `{ userId: 1, createdAt: -1 }` and `{ userId: 1, isRead: 1 }`;
`ShopifyStore` on `{ userId: 1 }`.

**If you add a query that filters or sorts on something not in this list, add the index with
it.** Everything runs on serverless functions where a collection scan is expensive.

### Deleting a user is irreversible

`DELETE /api/admin/users/:userId` (admin/developer only) is a **hard delete**:

1. Removes the user's Shopify-synced products from Shopify — best-effort, a Shopify outage
   does not block the DB deletion.
2. Cascade-deletes the user and all associated data across every collection that references
   them: products, accounts, active-user sessions, add-on purchases, carts, support tickets,
   Instagram logs, notifications, sessions, Shopify-store records, subscriptions,
   transactions, point rules, store referral codes, approved products, referrals.
3. Deletes the user document.

Guards: an admin cannot delete their own account, and `admin`/`developer` accounts cannot be
deleted through this endpoint. A snapshot goes into `DeletedAccountBackup` and
`/api/admin/stores/deleted/[backupId]/restore` can restore it, but **the Shopify products are
gone for good**. The confirmation dialog says so.

---

## Roles, auth and route protection

**NextAuth v5 beta**, JWT sessions, credentials provider (email + bcrypt password hash).
Config in `src/auth.js` (callbacks, session shape) and `src/auth.config.js` (providers).

Five roles: **`admin`**, **`developer`**, **`store`**, **`brand`**, **`consignor`**.

`src/proxy.js` is the middleware. It enforces role-based route access and redirects. If you
add a protected area, add it there — do not rely on a page-level check alone.

> There is **no `/dashboard` page**. A store logging in lands on
> `/dashboard/add-product` (see `LoginForm.jsx`). Redirecting to `/dashboard` gives a 404.

### Admin impersonation ("Log in as this store")

Admins can enter a store's account to reproduce a problem. Because bcrypt hashes are
irreversible, this works by handing NextAuth a signed token instead of a password:

- `lib/impersonationToken.js` — `IMPERSONATION_ENABLED` flag, **2-minute TTL**, HMAC key
  derived from `AUTH_SECRET` with `.update("impersonation-v1")`.
- `actions/impersonationActions.js` — `startImpersonation(targetUserId)` (admin/developer
  only, `store` role targets only, refuses to nest) and `stopImpersonation()` (re-verifies
  the original admin, signs out if that fails).
- `auth.config.js` — an `impersonationToken` branch in `authorize()` that bypasses bcrypt.
- `components/ImpersonationBanner.jsx` — the amber "Admin view" bar with an exit button,
  mounted in `dashboard/layout.jsx`. Renders `null` unless `session.user.impersonatedBy`.

Entry points: the "Log in as this store" button on `/admin/stores-users` and
`/admin/store-details/[userId]`. Hidden for unclaimed stores.

### Unclaimed stores

Stores imported in bulk before their owner signs up get an `@ree-unclaimed.internal` email.
When the real owner registers, `lib/storeMatching.js` matches and claims the record.

---

## Subscriptions, limits and feature flags

### Upload limits — read this before changing any of it

The journey the client asked for is: **guest → free demo → subscribe → connect Stripe → live.**

| Limit | Value | Where |
|-------|-------|-------|
| Guest uploads (not logged in) | **25** | `GUEST_PRODUCT_LIMIT`, `actions/productActions.js` |
| Free demo uploads (logged in, no plan) | `Account.demoProductLimit` | enforced in `createProduct` + `checkStripeIsConnected` |
| Upsell milestone | **300** products | `PRODUCT_LIMIT_UPSELL_THRESHOLD`, `dashboard/add-product/page.jsx` |

The 300 is **not a limit** — AI uploads are free and unlimited regardless of plan. It shows
a one-time, non-blocking "ready to automate?" popup, tracked via `User.productLimitUpsell`.
The old hard product-count wall was removed.

`ALLOW_FREE_DEMO_WITHOUT_PLAN = true` lets a logged-in store with no plan use the demo flow
instead of hitting a "Subscription Required" wall. Set it to `false` to restore the strict
paywall (no plan = 0 uploads).

> **"Demo mode" is still fully in the code** — the `isDemo` flag on `Product`, the demo cap,
> the skip-Stripe path. Only the *demo-mode naming* was removed from the screens; the client
> wanted the functionality kept. Don't delete it as dead code.

### Feature flags

Every risky change in this codebase is behind a boolean you can flip back. Current state:

| Flag | File | Value | Effect |
|------|------|-------|--------|
| `BRAND_AS_VENDOR` | `actions/shopifyAction.js` | `true` | Write the detected brand to Shopify `vendor` + tag it |
| `FAST_PRODUCT_EDIT` | `actions/shopifyAction.js` | `true` | Shorten the defensive sleeps on the Shopify edit path |
| `LIGHT_PHOTOS_ON` | `lib/aiPhotoSize.js` | `true` | Send downscaled photo URLs to the AI |
| `USE_POLISH_ROUND` | `lib/aiProductAnalysis.js` | `false` | Second AI "style" pass + similar-listing lookup |
| `REFINE_BELOW_CONFIDENCE` | `lib/aiProductAnalysis.js` | `0.7` | Confidence threshold for the polish round (only when on) |
| `IMPERSONATION_ENABLED` | `lib/impersonationToken.js` | `true` | Admin "log in as store" |
| `ALLOW_FREE_DEMO_WITHOUT_PLAN` | `dashboard/add-product/page.jsx` | `true` | No-plan stores get the demo flow |
| `USE_NEW_SUBSCRIPTION_MESSAGE` | `dashboard/add-product/page.jsx` | `true` | New vs original "Subscription Required" screen |
| `USE_NEW_PRICING` | `dashboard/subscription-plan/SubscriptionPlans.jsx` | `true` | New vs original pricing cards |

Keep this habit. The client changes her mind, and a flag is cheaper than a revert.

### Plan gating

`lib/planGating.js` decides what a plan can do (e.g. `canPostToInstagram`). Plan names are
matched as **exact lowercase strings** against a hard-coded list — adding a new Stripe
product means adding its name there too, or the feature silently stays off.

---

## Dependencies

Node **22.x**. Full list in `package.json`; the ones that shape the code:

| Package | Why it's here |
|---------|---------------|
| `next` 16 · `react` 19 | App Router, Turbopack |
| `next-auth` 5.0.0-beta | Auth. **Beta** — pin it, breaking changes land between betas |
| `mongoose` 8 · `mongodb` 6 | Database |
| `stripe` 17 · `@stripe/react-stripe-js` | Payments |
| `openai` 6 | AI |
| `cloudinary` 2 | Images |
| `@heroui/*` 2 | UI component library — **use these, not raw HTML elements** |
| `tailwindcss` 3 | Styling. v3, *not* v4 — see the config gotcha below |
| `@reduxjs/toolkit` · `react-redux` · `redux-persist` | State |
| `react-hook-form` · `yup` · `@hookform/resolvers` | Forms + validation |
| `framer-motion` 11 | Animation |
| `lucide-react` · `react-icons` | Icons |
| `nodemailer` | Email |
| `recharts` | Admin charts |
| `sweetalert2` · `react-toastify` | Dialogs and toasts |
| `papaparse` | CSV import/export (bulk store import, admin downloads) |
| `bwip-js` · `qrcode.react` · `html5-qrcode` · `@zxing/*` | Barcode and QR generate + scan |
| `dayjs` | Dates |
| `countries-list` · `country-state-city` · `libphonenumber-js` · `react-phone-number-input` | Address and phone fields |
| `cropperjs` · `react-cropper` | Image cropping |

### Present but not on the live path

These are installed and inflate `node_modules` and build time, but nothing live imports
them. Safe to remove when someone has time to verify — **do not remove casually**:

- `@wix/sdk`, `@wix/ecom`, `@wix/stores` — replaced by Shopify
- `@google-cloud/vision`, `@google-cloud/secret-manager` — the "google-vision" route calls OpenAI
- `@imgly/background-removal`, `onnxruntime-web` — client-side background removal, not in the current flow
- `@tailwindcss/postcss` 4 — a Tailwind v4 package in a v3 project
- `hono`, `cors`, `formidable` — not used by App Router route handlers

---

## Deployment

**Vercel**, auto-deploys on push to **`master`**. There is no staging environment.

- Functions run in **`bom1` (Mumbai)**, next to the MongoDB Atlas cluster. This was a
  deliberate move from `iad1` and is the single biggest latency win in the app — moving it
  back would slow every request.
- API routes have a **60-second max duration** (`vercel.json`).
- Changing the region (or anything else in Vercel's UI) needs the dashboard. An **empty
  commit pushed to `master` triggers a redeploy** without needing the Vercel UI:
  `git commit --allow-empty -m "chore: redeploy" && git push`.

### Cron jobs

Declared in `vercel.json`, authenticated with `CRON_SECRET`:

| Schedule (UTC) | Path | Job |
|----------------|------|-----|
| `0 1 * * *` | `/api/check-subscription` | Daily subscription state check |
| `0 8 * * *` | `/api/cron/daily-reminder` | Daily upload reminder email |

Runs are logged to `CronLogs`.

### Before you push

```bash
npm run build
```

`npm run lint` currently fails in some environments with
`Cannot find module 'typescript'` — a pre-existing environment issue, not a code problem.
The build is the reliable gate.

### Git conventions

- Default and deploy branch: **`master`**. Branch from it, merge back into it.
- Feature branches: `feat/<description>`.
- Commits: `type(scope): message` — e.g. `fix(pricing): …`, `feat(auth): …`, `perf(images): …`.

---

## Known bugs and limitations

Honest list. Nothing here is currently breaking the live site, but all of it is real.

### Performance

1. **`/admin/products` loads the entire product collection.** `GET /api/admin/products`
   (`src/app/api/admin/products/route.js`) calls `Product.find()` with a field projection and
   `.lean()` but **no `limit` or `skip`** — then the browser paginates. It gets slower every
   week the catalogue grows. Needs real server-side pagination.

2. **Stripe plans are fetched live on every request.** `actions/stripePlans.js` calls
   `stripe.products.list()` + `stripe.prices.list()` with no caching, on both the login path
   and the pricing page. Plans change maybe monthly; this should be cached for ~1 hour.

3. **`/dashboard/store` (My Store) paginates the rendering, not the data.** It fetches every
   product for the store (with only the 10 fields the cards use, `.lean()`) and
   `ProductList.jsx` renders 24 at a time. This is **deliberate, not an oversight**: the
   bulk Unlink / Delete / Post-to-Instagram actions operate on the whole list, so paginating
   the query would silently turn "delete all" into "delete these 24". If you move to
   server-side pagination here, you must rework those bulk actions first.

### Data

4. **The brand `vendor`/tag fix is forward-only.** Products uploaded before December 2026
   still carry the store name in `vendor` and no brand tag, so they remain invisible in
   Shopify brand collections and the Brands filter. A one-off backfill script is needed.

5. **No brand alias mapping.** The AI reports what it reads on the label ("A Bathing Ape")
   while the Shopify collection may be named differently ("BAPE"), so the vendor value won't
   match that collection's rule. Needs a small alias table.

### Legacy / dead code

6. **Wix-era bulk archive is still wired up but intentionally inert.**
   `archiveProduct`/`unarchiveProduct` in `actions/productActions.js` are still called by the
   subscription cron and the Stripe webhook. **Leaving them inactive is deliberate** —
   enabling them would hide every lapsed store's entire catalogue, which is a business
   decision, not a bug fix. The *working* archive feature is the manual admin one
   (`POST /api/admin/products/[productId]/archive`), which hides a single product from
   Home/Discover only and leaves Shopify untouched.

7. **Two Tailwind configs exist.** `tailwind.config.js` (CJS) and `tailwind.config.mjs`
   (ESM). **The CJS one is active** — `postcss.config.js` uses `tailwindcss: {}` which
   resolves `.js` first. Editing the `.mjs` file does nothing. This catches people out.

8. **Wix remnants throughout** — `WIX_*` env vars, `Product.wixProductId`,
   `/api/wixCollections`, three `@wix/*` packages, and references in comments. Shopify is the
   current storefront.

9. **`/api/google-vision` calls OpenAI, not Google Vision.** The name is wrong, kept for
   compatibility.

### Operational

10. **No automated tests at all.** Every change is verified by `npm run build` plus manual
    checks. Any refactor of the Shopify or Stripe paths carries real risk, and a test suite
    is the highest-value investment available here.

11. **No staging environment.** `master` is production.

12. **Hard account deletion cannot be fully undone** — the DB side has a
    `DeletedAccountBackup` snapshot, but the Shopify products are deleted for good.

13. **`npm run lint` is broken in some environments** (`Cannot find module 'typescript'`).

Security issues found during development are tracked in
**[`SECURITY-ISSUES.md`](SECURITY-ISSUES.md)** — currently no open items.

---

## Outstanding developments

Requested or identified but not built. Roughly in priority order.

### Performance / correctness

1. Server-side pagination for `/admin/products` (bug 1 above).
2. Cache the Stripe plan list for ~1 hour (bug 2 above).
3. Backfill brand `vendor` + tag onto pre-December-2026 products (bug 4 above).
4. Brand alias table — "A Bathing Ape" → "BAPE" etc. (bug 5 above).

### Features

5. **AI model comparison and a possible upgrade.** `AI_MODEL_CHOICES` and the admin compare
   tool exist so alternatives can be measured against `gpt-4o-mini` before switching. A
   better model would likely cost more per upload, so this is a client decision.
6. **Corrections report** — compare what the AI produced against what the store edited
   before saving (`ApprovedProduct` already holds the approved version), to show where the
   AI is systematically wrong. This is the data the prompt should be tuned from.
7. **Bulk multi-product upload with AI grouping** — spec written, not built. See
   [`docs/bulk-multi-product-upload.md`](docs/bulk-multi-product-upload.md).
8. **Multi-store Pro subscription** — one customer paying for ~30 physical stores. Spec
   written, not built. See [`docs/multi-store-pro-subscription.md`](docs/multi-store-pro-subscription.md).
9. **Nothing further needed for Discover shopper login — it is done.** Recorded here because
   it is often assumed outstanding: Ree owns shopper identity for Discover end-to-end
   (`/discover-login` → `SsoCode` → `/api/public/auth/exchange` → a 30-day signed
   `lib/discoverSession.js` token), and Discover consumes it. Discover's Supabase auth files
   are unused Lovable scaffolding, not a second live identity system.
10. Remaining items from the Ree ↔ Discover integration list (reservations UI polish, opening
    hours, etc.) — see [`docs/ree-discover-api-endpoints.md`](docs/ree-discover-api-endpoints.md)
    for what is specified vs. what is built.

### Housekeeping

11. Remove the unused dependencies listed [above](#present-but-not-on-the-live-path), after
    verifying nothing imports them.
12. Delete one of the two Tailwind configs (bug 7).
13. Decide the fate of the Wix remnants (bug 8).
14. Introduce a test framework (bug 10).

---

## Conventions and gotchas

Things that will bite you on day one.

- **No TypeScript.** Plain JS with JSX. Don't introduce `.ts` files.
- **Root font-size is 62.5%.** This means `1rem = 10px`, so Tailwind's rem-based classes
  (`h-10`, `text-sm`) render at 62.5% of their normal size. **Use pixel values:**
  `h-[40px]`, `text-[14px]`. This is the single most common styling mistake here.
- **`<label>` is globally restyled.** Use `<span>` for inline text inside form rows unless
  you actually want the label styling.
- **Use HeroUI components** (`Button`, `Card`, `Input`, `Spinner`, `Dropdown`) rather than
  raw HTML elements, for consistency.
- **Mongoose model pattern is mandatory:**
  `mongoose.models.X || mongoose.model("X", Schema)`.
- **Validation lives in `src/actions/validations.js`** (Yup). Keep it there.
- **Use `@/*` imports**, never long relative chains.
- **Legacy documents fail `save()`.** Products created by older versions of the schema can
  miss now-required fields, so `doc.save()` throws a validation error. Use
  `Model.updateOne(...)` for targeted updates on existing documents — this is why the
  archive endpoint does.
- **Mutations go in server actions**, not API routes, unless an external caller needs them.
- **`after()` for work that shouldn't block the response** — e.g. Shopify collection
  placement.
- **Check web *and* mobile.** There are places where the mobile and desktop screens are
  separate components, so a UI change may need applying twice. Grep for every usage rather
  than assuming one responsive component covers both.
- **The client's "remove this" usually means "hide it, keep the code."** Features get asked
  for again weeks later. Comment out or put it behind a flag; don't delete.
- **`DESIGN.md` applies to the pricing page only**, not the whole app.

---

## Further reading

Documentation in this repo, all current:

| File | Contents |
|------|----------|
| [`CLAUDE.md`](CLAUDE.md) | Condensed orientation file (also used by AI coding tools) |
| [`DESIGN.md`](DESIGN.md) | Design tokens — **pricing page only** |
| [`SECURITY-ISSUES.md`](SECURITY-ISSUES.md) | Security issues found during development, and their fixes |
| [`PER-STORE-CATEGORIES.md`](PER-STORE-CATEGORIES.md) | Walkthrough of the per-store Shopify category feature — written for a developer new to that area |
| [`CPH-CATEGORY-MAPPING.md`](CPH-CATEGORY-MAPPING.md) | CPH Concept's category structure, used as the reference store |
| [`docs/ree-discover-api-endpoints.md`](docs/ree-discover-api-endpoints.md) | The Ree ↔ Discover API contract, and what is actually built vs. specified |
| [`docs/bulk-multi-product-upload.md`](docs/bulk-multi-product-upload.md) | Spec for bulk upload with AI grouping (not built) |
| [`docs/multi-store-pro-subscription.md`](docs/multi-store-pro-subscription.md) | Spec for the multi-store plan (not built) |
| `docs/*.csv` | Store import data (Copenhagen stores, CVR extracts) |
| `scripts/` | One-off maintenance scripts — Shopify backfill, webhook registration, favicon generation |

### External services you will need access to

To run and maintain this app you need accounts on: **Vercel** (hosting, env vars, crons),
**MongoDB Atlas** (database), **Stripe** (payments + Connect), **Shopify** (the Partner app
for per-store OAuth, plus Ree's base store), **Cloudinary** (images), **OpenAI** (API key),
**Meta/Instagram** (catalog posting), the **SMTP provider** (email), and **GitHub** (this
repo). Credentials are not in this repo — they live in the Vercel environment variables and
with the project owner.
