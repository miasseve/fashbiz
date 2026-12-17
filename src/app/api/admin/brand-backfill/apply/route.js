import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import Product from "@/models/Product";
import User from "@/models/User";
import { resolveStoreConfigForUser } from "@/lib/shopifyStoreResolver";
import { repairProductBrand, isRealBrandName } from "@/actions/shopifyAction";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Must match the preview's cutoff: the day BRAND_AS_VENDOR shipped. */
const FIX_SHIPPED_AT = new Date("2026-12-08T00:00:00.000Z");

/**
 * One run's worth. Each product is two Shopify calls (a read, then a write),
 * and Vercel stops a route at 60 seconds, so the screen runs this repeatedly
 * rather than trying to do 114 products in one request.
 */
const BATCH_DEFAULT = 20;
const BATCH_MAX = 30;

/** Paced so a long run cannot trip Shopify's rate limit on a busy shop. */
const PAUSE_MS = 250;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * POST /api/admin/brand-backfill/apply
 *   body: { cursor?: string, limit?: number, dryRun?: boolean }
 *
 * Writes the brand onto products uploaded before the fix, so they reach their
 * brand collection. The whole of what it changes, per product, is `vendor` and
 * one added tag - see repairProductBrand, which is the same pair of writes an
 * edit in Ree has made since 8 December.
 *
 * Nothing is written to Ree's own database at any point. That is deliberate:
 * there is no new state to keep in step and nothing to undo here, and it means
 * a failed run leaves Ree exactly as it was.
 *
 * Safe to run twice. Every product is read from Shopify first and left alone
 * when the brand is already there, so a re-run only picks up what the last one
 * missed - which is also how a batch that timed out is resumed.
 *
 * One product failing never stops the run; it is reported and the rest carry
 * on. `cursor` is the last product id of the previous batch.
 */
export async function POST(request) {
  try {
    const session = await auth();
    if (!session || (session.user.role !== "admin" && session.user.role !== "developer")) {
      return json({ error: "Unauthorized" }, 401);
    }

    await dbConnect();

    let body = {};
    try {
      body = await request.json();
    } catch {
      /* an empty body means "first batch, default size" */
    }

    const limit = Math.min(BATCH_MAX, Math.max(1, Number.parseInt(body.limit, 10) || BATCH_DEFAULT));
    const dryRun = body.dryRun === true;
    const cursor = typeof body.cursor === "string" && body.cursor ? body.cursor : null;

    // Ordered by _id so paging is stable: ids do not change, so no product can
    // be skipped or seen twice as the run progresses.
    const filter = {
      shopifyProductId: { $nin: [null, ""] },
      brand: { $nin: [null, ""] },
      createdAt: { $lt: FIX_SHIPPED_AT },
      ...(cursor ? { _id: { $gt: cursor } } : {}),
    };

    const batch = await Product.find(filter)
      .select("_id title brand userId shopifyProductId")
      .sort({ _id: 1 })
      .limit(limit)
      .lean();

    const remaining = await Product.countDocuments(filter);

    if (!batch.length) {
      return json({ ok: true, done: true, dryRun, processed: 0, results: [], remaining: 0 });
    }

    const configCache = new Map();
    const getConfig = async (userId) => {
      const key = String(userId ?? "");
      if (!configCache.has(key)) {
        configCache.set(
          key,
          resolveStoreConfigForUser(userId).catch((error) => ({
            __unavailable: error.message || "connection unavailable",
          })),
        );
      }
      return configCache.get(key);
    };

    const ownerIds = [...new Set(batch.map((p) => String(p.userId ?? "")).filter(Boolean))];
    const owners = await User.find({ _id: { $in: ownerIds } })
      .select("storename firstname lastname")
      .lean();
    const nameById = new Map(
      owners.map((o) => [
        String(o._id),
        o.storename || `${o.firstname || ""} ${o.lastname || ""}`.trim() || "(unnamed store)",
      ]),
    );

    const results = [];
    for (const p of batch) {
      const base = {
        productId: String(p._id),
        title: p.title || "(untitled)",
        store: nameById.get(String(p.userId ?? "")) || "(unknown)",
        brand: p.brand,
      };

      if (!isRealBrandName(p.brand)) {
        results.push({ ...base, status: "skipped", reason: "not a real brand" });
        continue;
      }

      const config = await getConfig(p.userId);
      if (config?.__unavailable) {
        results.push({ ...base, status: "skipped", reason: config.__unavailable });
        continue;
      }

      try {
        const outcome = await repairProductBrand(p.shopifyProductId, p.brand, config, { dryRun });
        results.push({ ...base, ...outcome });
      } catch (error) {
        // Belt and braces: repairProductBrand already catches, so reaching here
        // means something unexpected. One product must never end the run.
        results.push({ ...base, status: "error", reason: error.message || "unknown error" });
      }

      await sleep(PAUSE_MS);
    }

    const tally = results.reduce((acc, r) => {
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    }, {});

    const nextCursor = String(batch[batch.length - 1]._id);

    return json({
      ok: true,
      dryRun,
      done: remaining - batch.length <= 0,
      processed: results.length,
      remaining: Math.max(0, remaining - batch.length),
      tally,
      nextCursor,
      results,
    });
  } catch (error) {
    console.error("Brand backfill apply error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
