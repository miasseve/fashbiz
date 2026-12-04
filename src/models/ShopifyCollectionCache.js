import mongoose from "mongoose";

// A saved copy of one store's Shopify collection list, so add-product doesn't
// wait on a Shopify call after a cold start. Vercel spins up fresh server
// instances often, and each one starts with an empty in-memory cache — without
// this, many uploads paid for the full Shopify listing.
//
// Purely a cache: deleting any or all rows is always safe, the next upload just
// fetches from Shopify again. See src/lib/storeCollections.js for the freshness
// rules (served instantly, refreshed in the background once it's 10 min old).
const ShopifyCollectionCacheSchema = new mongoose.Schema(
  {
    storeDomain: { type: String, required: true, unique: true },
    collections: { type: [mongoose.Schema.Types.Mixed], default: [] },
    fetchedAt: { type: Date, required: true },
  },
  { minimize: false }
);

// Rows for stores nobody uploads to any more clean themselves up.
ShopifyCollectionCacheSchema.index({ fetchedAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

export default mongoose.models.ShopifyCollectionCache ||
  mongoose.model("ShopifyCollectionCache", ShopifyCollectionCacheSchema);
