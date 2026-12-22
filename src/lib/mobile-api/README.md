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
- Still needed for **store hours** (photos no longer use it): `SUPABASE_URL` +
  `SUPABASE_SERVICE_ROLE_KEY`. Previously listed as optional, which is how
  they came to be unset in production: `storefronts.js` and `storeHours.js`
  both short-circuit without them, so `/v1/stores` returned
  `"storefront": null` and `"hours": null` for every store while the Discover
  website showed the real photos. Use the same project and the same values as
  the Discover web app (`miasseve/APP-lovable-discover`), which reads the same
  `storefronts` bucket and the same `store_photos` / `store_hours` tables
  under these exact names. Service-role, server-side only: the app receives
  short-lived signed URLs, never the key.

## Shop front photographs

Photographs taken in the app no longer go to Supabase. They are sent to Ree
(`/api/public/stores/:id/photo/upload`), which puts them in Ree's own Cloudinary
and applies the client's rule - the first photograph a shop gets is published,
later ones wait for her to accept or delete them. Supabase was a dead end here:
Ree cannot read that bucket back, because the Discover project is Lovable Cloud
and exposes no service key, so a photograph taken in the app was visible to
nobody, including the app. The old path is still in `storefronts.js` behind
`STOREFRONT_UPLOAD_ENABLED` (off); the new one is `STOREFRONT_UPLOAD_VIA_REE` in
`memberRoutes.js`. Photographs are still *read* from Supabase when it is
configured - only uploading moved.

Note `ACCEPT_LEGACY_DATA_URL_FIELD` there. The shipped 1.0.2 app sends the photo
as `dataUrl` and 1.0.3 sends it as `photo`; both build the value with identical
code, so the route accepts either name and 1.0.2 works without an App Store
update. It answers 201 for a published and a held photograph alike, because
1.0.2 counts anything but 200/201 as a failure - and a held photograph is not a
lost one.

## Telling the app to update

`GET /v1/app-release` answers `{ latest, minimum, storeUrl }`. Public on
purpose: it is read at launch, before anyone signs in, and a shopper on a build
too old to sign in is exactly who most needs telling. `latest` may be `null`,
meaning nothing is known - the app then says nothing rather than guessing.

iOS has no mechanism for prompting an update (Android does; Apple has no
equivalent), so the app has to compare versions and prompt itself. The point of
doing it here is that Ree reads the live App Store version from Apple's own
lookup for `com.lestores.app`, so a new release starts being offered the moment
Apple approves it - nothing to bump, nobody to remind. `@/lib/appRelease` holds
that, caches Apple's answer for half an hour, and carries two admin-set values
from Settings: an override for when Apple's CDN lags, and `minimum`, which
blocks older builds and is empty unless someone sets it.

The app side is `features/client/application/app_release.dart`.
