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

    const stores = [...byStore.entries()]
      .map(([id, list]) => ({
        storeId: id,
        storeName: nameById.get(id) || "(store no longer exists)",
        count: list.length,
        oldest: list[list.length - 1]?.createdAt ?? null,
        newest: list[0]?.createdAt ?? null,
      }))
      .sort((a, b) => b.count - a.count);

    // One product per shop first, biggest shops first, so the sample shows the
    // spread rather than 12 products from a single shop.
    const spread = [];
    const lists = stores.map((s) => [...byStore.get(s.storeId)]);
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
    const estimatedNeedingFix =
      confirmable > 0
        ? Math.round(withRealBrand.length * ((tally["needs-fixing"] || 0) / confirmable))
        : null;

    return json({
      ok: true,
      readOnly: true,
      fixShippedAt: FIX_SHIPPED_AT.toISOString(),
      counts: {
        productsOnShopify: onShopifyTotal,
        uploadedBeforeFixWithRealBrand: withRealBrand.length,
        uploadedAfterFix: afterFix,
        storesAffected: stores.length,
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
