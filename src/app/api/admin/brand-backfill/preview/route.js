import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import Product from "@/models/Product";
import User from "@/models/User";
import { resolveStoreConfigForUser } from "@/lib/shopifyStoreResolver";
import { getShopifyProductBrandInfo, brandInfoIsCorrect, isRealBrandName } from "@/actions/shopifyAction";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * The day `vendor` started carrying the brand instead of the shop name, and the
 * brand started being added as a tag (BRAND_AS_VENDOR in shopifyAction.js).
 * Anything uploaded before this went to Shopify with the shop's name as vendor
 * and no brand tag, so it reaches no brand collection.
 */
const FIX_SHIPPED_AT = new Date("2026-12-08T00:00:00.000Z");

/** Kept small: each sampled product is one Shopify call, inside a 60s budget. */
const SAMPLE_MAX = 25;
const SAMPLE_DEFAULT = 12;

/**
 * GET /api/admin/brand-backfill/preview?sample=12
 *
 * READ ONLY. Writes nothing, to Ree or to Shopify. It answers one question:
 * how many products uploaded before the fix are still missing their brand, and
 * at which shops - so the repair can be judged worth running, or not, on a real
 * number instead of a guess.
 *
 * It works in two passes because neither alone is honest:
 *
 *  - the counts come from Ree's own database and are an UPPER BOUND. A product
 *    made before the fix but edited since has already been corrected by the
 *    edit, and nothing in Ree records that.
 *  - the sample checks what a handful of those products actually carry on
 *    Shopify right now, which is the only place the truth lives.
 *
 * Shops whose Shopify cannot be reached are reported, never guessed at.
 */
export async function GET(request) {
  try {
    const session = await auth();
    if (!session || (session.user.role !== "admin" && session.user.role !== "developer")) {
      return json({ error: "Unauthorized" }, 401);
    }

    await dbConnect();

    const { searchParams } = new URL(request.url);
    const sampleSize = Math.min(
      SAMPLE_MAX,
      Math.max(0, Number.parseInt(searchParams.get("sample") ?? String(SAMPLE_DEFAULT), 10) || 0),
    );

    // Only products that are actually on Shopify can be in a brand collection,
    // and only a real brand can be written as one. "Unbranded" and friends are
    // excluded by isRealBrandName, the same rule the writer uses.
    const candidates = await Product.find({
      shopifyProductId: { $nin: [null, ""] },
      brand: { $nin: [null, ""] },
      createdAt: { $lt: FIX_SHIPPED_AT },
    })
      .select("_id title brand userId shopifyProductId createdAt")
      .sort({ createdAt: -1 })
      .lean();

    const withRealBrand = candidates.filter((p) => isRealBrandName(p.brand));

    const [afterFix, onShopifyTotal] = await Promise.all([
      Product.countDocuments({
        shopifyProductId: { $nin: [null, ""] },
        brand: { $nin: [null, ""] },
        createdAt: { $gte: FIX_SHIPPED_AT },
      }),
      Product.countDocuments({ shopifyProductId: { $nin: [null, ""] } }),
    ]);

    // Group by shop, so it is clear whether this is one shop's problem or
    // everyone's - and whether the shops involved even have Shopify connected.
    const byStore = new Map();
    for (const p of withRealBrand) {
      const key = String(p.userId ?? "");
      if (!byStore.has(key)) byStore.set(key, []);
      byStore.get(key).push(p);
    }

    const owners = await User.find({ _id: { $in: [...byStore.keys()].filter(Boolean) } })
      .select("storename firstname lastname")
      .lean();
    const nameById = new Map(
      owners.map((o) => [
        String(o._id),
        o.storename || `${o.firstname || ""} ${o.lastname || ""}`.trim() || "(unnamed store)",
      ]),
    );

    // Whether each shop has its OWN Shopify matters more than anything else
    // here, and the first version of this preview missed it entirely.
    //
    // A shop with no connected Shopify has its products on Ree's shared base
    // store, and both addProductTags and the repair deliberately refuse to
    // write a brand tag there - a rule-driven brand collection only means
    // anything on the storefront that owns it. Those products therefore CANNOT
    // be repaired, by existing design, and counting them as "needs fixing"
    // promised a repair that would then skip them.
    const ownShopify = new Map();
    await Promise.all(
      [...byStore.keys()].map(async (id) => {
        try {
          const config = await resolveStoreConfigForUser(id);
          ownShopify.set(id, config && config.source !== "oauth-unavailable" ? "yes" : "unavailable");
        } catch {
          ownShopify.set(id, "unavailable");
        }
      }),
    );

    const stores = [...byStore.entries()]
      .map(([id, list]) => ({
        storeId: id,
        storeName: nameById.get(id) || "(store no longer exists)",
        count: list.length,
        ownShopify: ownShopify.get(id) === "yes",
        oldest: list[list.length - 1]?.createdAt ?? null,
        newest: list[0]?.createdAt ?? null,
      }))
      .sort((a, b) => b.count - a.count);

    const fixable = stores.filter((s) => s.ownShopify).reduce((n, s) => n + s.count, 0);
    const onBaseStore = withRealBrand.length - fixable;

    // One product per shop first, biggest shops first, so the sample shows the
    // spread rather than 12 products from a single shop.
    // Sampled only from shops with their own Shopify. Reading a base-store
    // shop's product here asked Ree's own shop about it and reported "needs
    // fixing" for something the repair would never touch - which is how the
    // first run of this promised 114 and delivered 4.
    const spread = [];
    const lists = stores.filter((s) => s.ownShopify).map((s) => [...byStore.get(s.storeId)]);
    while (spread.length < sampleSize && lists.some((l) => l.length)) {
      for (const list of lists) {
        if (spread.length >= sampleSize) break;
        const next = list.shift();
        if (next) spread.push(next);
      }
    }

    const configCache = new Map();
    const getConfig = async (userId) => {
      const key = String(userId ?? "");
      if (!configCache.has(key)) {
        configCache.set(
          key,
          resolveStoreConfigForUser(userId).catch((error) => {
            console.error("Brand backfill preview: store config failed:", error.message);
            return { __unavailable: error.message || "connection unavailable" };
          }),
        );
      }
      return configCache.get(key);
    };

    const checked = [];
    for (const p of spread) {
      const config = await getConfig(p.userId);
      if (config?.__unavailable) {
        checked.push({
          productId: String(p._id),
          title: p.title || "(untitled)",
          store: nameById.get(String(p.userId ?? "")) || "(unknown)",
          brandInRee: p.brand,
          verdict: "could-not-check",
          detail: config.__unavailable,
        });
        continue;
      }

      const info = await getShopifyProductBrandInfo(p.shopifyProductId, config);
      if (!info) {
        checked.push({
          productId: String(p._id),
          title: p.title || "(untitled)",
          store: nameById.get(String(p.userId ?? "")) || "(unknown)",
          brandInRee: p.brand,
          verdict: "could-not-check",
          detail: "product could not be read from Shopify (it may have been deleted there)",
        });
        continue;
      }

      checked.push({
        productId: String(p._id),
        title: p.title || "(untitled)",
        store: nameById.get(String(p.userId ?? "")) || "(unknown)",
        brandInRee: p.brand,
        vendorOnShopify: info.vendor,
        hasBrandTag: info.tags.some(
          (t) => t.trim().toLowerCase() === String(p.brand).trim().toLowerCase(),
        ),
        verdict: brandInfoIsCorrect(info, p.brand) ? "already-correct" : "needs-fixing",
      });
    }

    const tally = checked.reduce((acc, c) => {
      acc[c.verdict] = (acc[c.verdict] || 0) + 1;
      return acc;
    }, {});

    const confirmable = (tally["needs-fixing"] || 0) + (tally["already-correct"] || 0);
    // Scaled against what can actually be repaired, not against every old
    // product with a brand.
    const estimatedNeedingFix =
      confirmable > 0 ? Math.round(fixable * ((tally["needs-fixing"] || 0) / confirmable)) : null;

    return json({
      ok: true,
      readOnly: true,
      fixShippedAt: FIX_SHIPPED_AT.toISOString(),
      counts: {
        productsOnShopify: onShopifyTotal,
        uploadedBeforeFixWithRealBrand: withRealBrand.length,
        uploadedAfterFix: afterFix,
        storesAffected: stores.length,
        // The number that actually matters: products at shops with their own
        // Shopify, which are the only ones the repair can touch.
        fixable,
        // On Ree's shared base store. Left alone on purpose, not by accident.
        onBaseStore,
        storesWithOwnShopify: stores.filter((s) => s.ownShopify).length,
      },
      // From the sample, so it is an estimate and says so.
      estimatedNeedingFix,
      sample: { requested: sampleSize, checked: checked.length, tally },
      stores: stores.slice(0, 50),
      checked,
    });
  } catch (error) {
    console.error("Brand backfill preview error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
