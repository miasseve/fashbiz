import { after } from "next/server";
import { getAllCollections } from "@/actions/shopifyAction";
import { resolveStoreConfigForUser } from "@/lib/shopifyStoreResolver";
import {
  getStoreCategoryFacts,
  describeCategoryContents,
} from "@/lib/storeCategoryFacts";
import dbConnect from "@/lib/db";
import ShopifyCollectionCache from "@/models/ShopifyCollectionCache";

/**
 * Reads a store's own Shopify collections, so a product can be placed in the
 * categories that store actually uses instead of only our shared taxonomy.
 *
 * IMPORTANT — this never replaces `src/lib/taxonomy.js`. CATEGORIES /
 * SUBCATEGORIES are shared by every store and drive the vector-search
 * pre-filter, the price-history query, points and size normalization. A
 * store's collections are an ADDITIONAL field used only for Shopify
 * placement. See CPH-CATEGORY-MAPPING.md §6.0.
 */

// Collections change rarely (a shop adds a category now and then), but
// analyze-product runs on every upload, so re-listing them per request would
// spend a Shopify call for a result that is almost always identical.
//
// Two layers:
//  - in memory, per server instance (instant, but empty after a cold start)
//  - a saved copy in the database (ShopifyCollectionCache), shared by every
//    instance, so a cold start no longer means waiting on Shopify.
//
// Freshness is the same as before: a list older than TTL_MS is still used for
// THIS upload, and re-read from Shopify in the background after the response
// has gone out. A stale entry costs at most one upload placed without a
// brand-new collection. Only a copy older than MAX_STALE_MS is waited on.
const TTL_MS = 10 * 60 * 1000;
const MAX_STALE_MS = 24 * 60 * 60 * 1000;
const cache = new Map(); // storeDomain -> { at: number, collections: [] }
const refreshing = new Set(); // storeDomains with a background re-read running

/**
 * Clears the cache for one store, or all of them when no domain is given —
 * the in-memory copy and the saved one. Never throws.
 */
export async function invalidateStoreCollections(storeDomain) {
  if (storeDomain) cache.delete(storeDomain);
  else cache.clear();
  try {
    await dbConnect();
    await ShopifyCollectionCache.deleteMany(storeDomain ? { storeDomain } : {});
  } catch (error) {
    console.error("[storeCollections] Could not clear the saved copy:", error.message);
  }
}

async function readSaved(storeDomain) {
  try {
    await dbConnect();
    const row = await ShopifyCollectionCache.findOne({ storeDomain }).lean();
    if (!row?.fetchedAt || !Array.isArray(row.collections)) return null;
    return { at: new Date(row.fetchedAt).getTime(), collections: row.collections };
  } catch (error) {
    console.error("[storeCollections] Could not read the saved copy:", error.message);
    return null;
  }
}

/** Re-lists from Shopify and stores the result in both layers. [] on failure. */
async function fetchAndStore(storeConfig) {
  const key = storeConfig.storeDomain;
  const raw = await getAllCollections(storeConfig);

  // An empty result is either a store with no collections or a failed fetch
  // (getAllCollections logs and returns [] for both). Don't cache it — the next
  // upload should retry rather than be stuck with [] for the whole TTL.
  if (!raw.length) return [];

  const collections = raw.map((c) => ({
    ...c,
    productsCount: c.productsCount?.count ?? null,
    isManual: isManualCollection(c),
  }));

  const at = Date.now();
  cache.set(key, { at, collections });
  try {
    await dbConnect();
    await ShopifyCollectionCache.updateOne(
      { storeDomain: key },
      { $set: { collections, fetchedAt: new Date(at) } },
      { upsert: true }
    );
  } catch (error) {
    console.error("[storeCollections] Could not save the collection list:", error.message);
  }
  return collections;
}

/** Re-reads a store's list once the current request has answered. */
function refreshInBackground(storeConfig) {
  const key = storeConfig.storeDomain;
  if (refreshing.has(key)) return;
  refreshing.add(key);
  const run = () =>
    fetchAndStore(storeConfig)
      .catch((error) =>
        console.error("[storeCollections] Background refresh failed:", error.message)
      )
      .finally(() => refreshing.delete(key));
  try {
    after(run); // inside a request: runs after the response is sent
  } catch {
    run(); // outside a request (script): just run it
  }
}

/**
 * A manual collection is one Shopify reports with `ruleSet: null`. That is the
 * only dependable signal, and it decides how we may write to the collection:
 *
 *   - manual     -> a product must be added explicitly (collectionAddProducts)
 *   - automated  -> the rules populate it; writing to it is rejected by Shopify
 *
 * A collection we have not fetched `ruleSet` for returns `null` (unknown)
 * rather than a guess, so a caller can refuse to write instead of assuming.
 */
export function isManualCollection(collection) {
  if (!collection || !("ruleSet" in collection)) return null;
  return collection.ruleSet === null || collection.ruleSet === undefined;
}

/**
 * Whitelists a `storeCollection` that arrived from a form submission.
 *
 * The add-product form round-trips the AI's pick through the browser, so the
 * value coming back is client-controlled and must not be written to the
 * database as-is. This keeps the four known fields, drops everything else, and
 * requires the id to look like a Shopify collection GID.
 *
 * It deliberately does NOT verify the collection belongs to this store — that
 * would cost a Shopify call on every product create. It doesn't need to: the
 * Shopify write path operates through the owner's own store client, so a GID
 * from somewhere else simply fails there rather than placing anything.
 *
 * @returns {{id,title,handle,isManual}|null}
 */
export function sanitizeStoreCollection(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const id = typeof value.id === "string" ? value.id.trim() : "";
  if (!/^gid:\/\/shopify\/Collection\/\d+$/.test(id)) return null;

  return {
    id,
    title: typeof value.title === "string" ? value.title.trim() : "",
    handle: typeof value.handle === "string" ? value.handle.trim() : "",
    isManual: typeof value.isManual === "boolean" ? value.isManual : null,
  };
}

/**
 * Lists the collections on the store belonging to `userId`.
 *
 * Returns `[]` for a user with no OAuth-connected Shopify — the caller then
 * behaves exactly as it does today, which is what keeps every existing store
 * unaffected. It never throws: a Shopify or resolution failure degrades to an
 * empty list.
 *
 * ⚠️ THIS FUNCTION DOES NO AUTHORIZATION. It returns the collection structure
 * of whichever store `userId` owns, and trusts the caller to have earned that
 * id. The only caller today is the admin-gated route, which is fine. When the
 * upload path (analyze-product) starts calling this, take `userId` from the
 * SESSION — never from the request body or a query parameter — or any user
 * becomes able to read another store's categories by passing their id.
 *
 * @param {string|mongoose.Types.ObjectId} userId  the store OWNER's id
 * @param {{ force?: boolean }} [options]  force skips the cache
 * @returns {Promise<Array<{ id, title, handle, description, updatedAt, sortOrder, productsCount, ruleSet, isManual, isExcluded }>>}
 */
export async function getStoreCollectionsForUser(userId, options = {}) {
  if (!userId) return [];

  let storeConfig;
  try {
    storeConfig = await resolveStoreConfigForUser(userId);
  } catch (error) {
    console.error(
      "[storeCollections] Could not resolve a store for this user:",
      error.message
    );
    return [];
  }

  // No connected store of their own. Deliberately NOT falling back to the base
  // store: listing the base store's collections to another store's uploader
  // would place their product in categories that aren't theirs.
  if (!storeConfig?.storeDomain) return [];

  const key = storeConfig.storeDomain;

  if (!options.force) {
    let hit = cache.get(key);
    if (!hit || Date.now() - hit.at >= TTL_MS) {
      // Memory is empty (cold start) or old — the saved copy may be newer.
      const saved = await readSaved(key);
      if (saved && (!hit || saved.at > hit.at)) {
        hit = saved;
        cache.set(key, saved);
      }
    }

    if (hit) {
      const age = Date.now() - hit.at;
      if (age < TTL_MS) return decorate(hit.collections, storeConfig);
      if (age < MAX_STALE_MS) {
        refreshInBackground(storeConfig);
        return decorate(hit.collections, storeConfig);
      }
    }
  }

  const collections = await fetchAndStore(storeConfig);
  if (!collections.length) return [];
  return decorate(collections, storeConfig);
}

/**
 * Adds the two things that must NOT be cached with the collection list:
 *
 *  - `isExcluded` — whether this store's owner has marked the collection
 *    "don't suggest" (their brand categories and catch-all buckets). Read fresh
 *    from the store's record on every call, where it rides along on the resolved
 *    storeConfig at no extra query, so changing it in the database takes effect
 *    on the very next upload instead of waiting out the 10-minute cache
 *    (AC-16). Excluded collections stay IN the list on purpose — the owner can
 *    still choose one by hand, and only the model's list is filtered (FR-06, D1).
 *
 *  - `contents` — what is really inside the collection, in the store's own
 *    words. Kept out of the cache because its own digest warms up separately and
 *    on a different clock: an early call gets `""` and a later one gets the real
 *    description, and a list frozen at the first answer would never catch up.
 */
function decorate(collections, storeConfig) {
  const excluded = new Set(
    Array.isArray(storeConfig?.excludedCollectionIds)
      ? storeConfig.excludedCollectionIds
      : []
  );

  // Never waits: answers with whatever is known and warms itself for next time,
  // so the worst case is every `contents` coming back empty and callers showing
  // names alone — a state the spec explicitly allows (§5).
  const digest = getStoreCategoryFacts(storeConfig);

  return collections.map((c) => ({
    ...c,
    isExcluded: excluded.has(c.id),
    contents: digest ? describeCategoryContents(digest, c.id) : "",
  }));
}
