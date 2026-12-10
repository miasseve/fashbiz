/**
 * Storefront photo UPLOAD from the mobile app. Reading photos is unaffected
 * and always on.
 *
 * Why this exists: reads and writes share one Supabase key, so setting
 * SUPABASE_* to fix the app's grey cards would also wake this write path -
 * and it upserts the SAME `store_photos` row the Discover website reads, on
 * a primary key, last-write-wins. A shopper's phone photo would replace what
 * le-stores.com shows for that shop, with no review step.
 *
 * false keeps the route answering exactly as it does today (503
 * upstream_not_configured), so configuring Supabase is provably read-only.
 * Flip to true to enable mobile uploads as a deliberate, separate decision.
 */
export const STOREFRONT_UPLOAD_ENABLED = false;
/** Signed links stay valid for a week, as in the reference. */
const SIGNED_URL_SECONDS = 7 * 24 * 60 * 60;
/** Re-sign well inside that window; also caps how stale a new photo can be. */
const CACHE_MS = 10 * 60 * 1000;
const BUCKET = "storefronts";
const STORE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * Operator diagnostics, same contract as upstream.js: say why photos are
 * missing, never the key, headers or bodies. Silent under the test runner.
 *
 * Without this every failure here is invisible: an absent key, a rejected key
 * and an empty table all end as `storefront: null` on every store, which is
 * exactly how this went unnoticed in production.
 */
const defaultLog = (message) => {
    if (!process.env.VITEST)
        console.warn(message);
};
/** New Supabase keys are opaque (`sb_secret_…`) and must not be sent as a bearer JWT. */
function headersFor(key) {
    const headers = { apikey: key };
    if (!key.startsWith("sb_publishable_") && !key.startsWith("sb_secret_")) {
        headers.authorization = `Bearer ${key}`;
    }
    return headers;
}
export function createStorefrontSource(config, fetcher = fetch, now = Date.now, log = defaultLog) {
    const base = config.supabaseUrl;
    const key = config.supabaseServiceRoleKey;
    let cached = null;
    let inflight = null;
    /** Once per process: a missing key is a deploy setting, not a per-request event. */
    let warnedUnconfigured = false;
    /**
     * A failed lookup retries on the next request (it is never cached), so an
     * outage would otherwise write one line per request - and the iOS
     * directory calls this every time it opens. Report it at most once per
     * cache window instead: still visible within minutes, no flood.
     */
    let lastFailureLogAt = null;
    async function load() {
        const signal = AbortSignal.timeout(config.upstreamTimeoutMs);
        const rows = await fetcher(`${base}/rest/v1/store_photos?select=store_id,storefront_path`, {
            headers: { ...headersFor(key), accept: "application/json" },
            redirect: "error",
            signal,
        });
        if (!rows.ok)
            throw new Error(`store_photos ${rows.status}`);
        const list = (await rows.json());
        if (!Array.isArray(list))
            throw new Error("store_photos shape");
        const byPath = new Map();
        for (const row of list) {
            if (typeof row !== "object" || row === null)
                continue;
            const storeId = row.store_id;
            const path = row.storefront_path;
            if (typeof storeId !== "string" || !STORE_ID.test(storeId))
                continue;
            if (typeof path !== "string" || !path || path.includes(".."))
                continue;
            byPath.set(path, storeId);
        }
        if (byPath.size === 0)
            return {};
        const signed = await fetcher(`${base}/storage/v1/object/sign/${BUCKET}`, {
            method: "POST",
            headers: { ...headersFor(key), "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS, paths: [...byPath.keys()] }),
            redirect: "error",
            signal: AbortSignal.timeout(config.upstreamTimeoutMs),
        });
        if (!signed.ok)
            throw new Error(`storefront sign ${signed.status}`);
        const links = (await signed.json());
        if (!Array.isArray(links))
            throw new Error("storefront sign shape");
        const out = {};
        for (const link of links) {
            if (typeof link !== "object" || link === null)
                continue;
            const { path, signedURL, error } = link;
            if (error || typeof path !== "string" || typeof signedURL !== "string")
                continue;
            const storeId = byPath.get(path);
            if (!storeId)
                continue;
            // Storage answers a path relative to /storage/v1.
            const absolute = signedURL.startsWith("https://") ? signedURL : `${base}/storage/v1${signedURL}`;
            try {
                if (new URL(absolute).protocol === "https:")
                    out[storeId] = absolute;
            }
            catch {
                /* drop a malformed link rather than serve it */
            }
        }
        return out;
    }
    return {
        async photos() {
            if (!base || !key) {
                if (!warnedUnconfigured) {
                    warnedUnconfigured = true;
                    log("[storefronts] SUPABASE_URL and/or SUPABASE_SERVICE_ROLE_KEY are not set - every store's storefront will be null.");
                }
                return {};
            }
            if (cached && now() - cached.at < CACHE_MS)
                return cached.value;
            inflight ??= load()
                .then((value) => {
                cached = { at: now(), value };
                return value;
            })
                .catch((err) => {
                // Never fails the stores response: the last good map, else none.
                if (lastFailureLogAt === null || now() - lastFailureLogAt >= CACHE_MS) {
                    lastFailureLogAt = now();
                    log(`[storefronts] photo lookup failed: ${err instanceof Error ? err.message : "unknown"}`);
                }
                return cached?.value ?? {};
            })
                .finally(() => {
                inflight = null;
            });
            return inflight;
        },
        async upload(storeId, imageBuffer, contentType) {
            // Defence in depth: the route already refuses when the flag is off,
            // so reaching here means a new caller was added without checking.
            if (!STOREFRONT_UPLOAD_ENABLED)
                throw new Error("storefront_upload_disabled");
            if (!base || !key)
                throw new Error("supabase_not_configured");
            const path = `${storeId}/storefront`;
            const signal = AbortSignal.timeout(config.upstreamTimeoutMs);
            const uploadRes = await fetcher(`${base}/storage/v1/object/${BUCKET}/${path}`, {
                method: "POST",
                headers: { ...headersFor(key), "content-type": contentType, "x-upsert": "true" },
                body: imageBuffer,
                redirect: "error",
                signal,
            });
            if (!uploadRes.ok)
                throw new Error(`storefront upload ${uploadRes.status}`);
            const upsertRes = await fetcher(`${base}/rest/v1/store_photos`, {
                method: "POST",
                headers: {
                    ...headersFor(key),
                    "content-type": "application/json",
                    accept: "application/json",
                    prefer: "resolution=merge-duplicates",
                },
                body: JSON.stringify({ store_id: storeId, storefront_path: path }),
                redirect: "error",
                signal: AbortSignal.timeout(config.upstreamTimeoutMs),
            });
            if (!upsertRes.ok)
                throw new Error(`store_photos upsert ${upsertRes.status}`);
            cached = null;
            const signRes = await fetcher(`${base}/storage/v1/object/sign/${BUCKET}`, {
                method: "POST",
                headers: { ...headersFor(key), "content-type": "application/json", accept: "application/json" },
                body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS, paths: [path] }),
                redirect: "error",
                signal: AbortSignal.timeout(config.upstreamTimeoutMs),
            });
            if (!signRes.ok)
                throw new Error(`storefront sign ${signRes.status}`);
            const links = (await signRes.json());
            const link = Array.isArray(links) ? links[0] : null;
            const signedURL = typeof link?.signedURL === "string" ? link.signedURL : null;
            if (!signedURL)
                throw new Error("storefront sign empty");
            return signedURL.startsWith("https://") ? signedURL : `${base}/storage/v1${signedURL}`;
        },
    };
}
