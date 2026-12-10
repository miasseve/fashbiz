# mobile-api

The leStores mobile API, mounted at `/api/mobile/*` by
`src/app/api/mobile/[...path]/route.js`. Additive only: no existing route,
page or middleware is changed by it.

**This folder is now the source of truth. Edit it here.**

It began as a compiled copy of `lestores-api-proxy/src`, and this file used to
say to change that repo, rebuild, and copy `dist/src/*.js` back. That repo is
no longer available anywhere — not on disk and not on any known GitHub
account — so the instruction was unfollowable and the copy has diverged
(December 2026, storefront/hours logging). If `lestores-api-proxy` ever
resurfaces, treat it as history and reconcile it against this folder, not the
other way round.

Consequence to know: the vitest suite lived in that repo, so the
`process.env.VITEST` guards here have nothing running them. Changes are
verified with `npm run build` and by calling the endpoints.

Server environment (never in the mobile app):
- `REE_API_KEY` - already set for /api/public/*; reused here.
- `SESSION_SIGNING_SECRET` - new; at least 32 random bytes; signs app sessions.
- `DISCOVER_APP_EXTRA_ORIGINS` - `https://lestores-ai.com`, so the Ree login
  may redirect to `/api/mobile/v1/auth/callback/<state>` (exact origin).
- Optional `MOBILE_API_PUBLIC_ORIGIN` - defaults to `NEXTAUTH_URL`/`AUTH_URL`,
  else Vercel's `VERCEL_PROJECT_PRODUCTION_URL` (production) / `VERCEL_URL`
  (preview).
- Optional `MOBILE_API_UPSTREAM_URL` - where `/api/public/*` is read from;
  defaults to the production site.
- Optional `MOBILE_AUTH_APP_REDIRECT_URIS` (default `lestores://auth/callback`).
- **Required for storefront photos and store hours**: `SUPABASE_URL` +
  `SUPABASE_SERVICE_ROLE_KEY`. Previously listed as optional, which is how
  they came to be unset in production: `storefronts.js` and `storeHours.js`
  both short-circuit without them, so `/v1/stores` returned
  `"storefront": null` and `"hours": null` for every store while the Discover
  website showed the real photos. Use the same project and the same values as
  the Discover web app (`miasseve/APP-lovable-discover`), which reads the same
  `storefronts` bucket and the same `store_photos` / `store_hours` tables
  under these exact names. Service-role, server-side only: the app receives
  short-lived signed URLs, never the key.
