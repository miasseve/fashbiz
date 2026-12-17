import { NextResponse } from "next/server";
import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import Product from "@/models/Product";
import { resolveStoreConfigForUser } from "@/lib/shopifyStoreResolver";
import {
  getShopifyProductBrandInfo,
  brandInfoIsCorrect,
  isRealBrandName,
  repairProductBrand,
} from "@/actions/shopifyAction";
import { notifyAdmins } from "@/lib/adminNotifications";

function isAuthorized(req, session) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader === `Bearer ${process.env.CRON_SECRET}`) return true;
  const role = session?.user?.role;
  return role === "admin" || role === "developer";
}

/**
 * Repair what it finds, rather than only reporting it. A product that should
 * carry its brand and does not is not a judgement call - there is one correct
 * state and the repair is the same two writes an edit already makes. Set this
 * to false to watch and report without touching anything.
 */
const AUTO_REPAIR = true;

/** How far back to look. A daily run only needs to cover since the last one. */
const LOOKBACK_HOURS = 48;

/**
 * Hard ceiling on a single run. Nothing should ever reach this - a day's
 * uploads at these shops is a handful - so hitting it means something is
 * wrong, and it stops a runaway writing to live shops unattended.
 */
const MAX_PER_RUN = 25;

const PAUSE_MS = 250;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * GET /api/cron/brand-watch   (daily)
 *
 * Watches RECENT uploads, not the old backlog, and that is the whole idea.
 *
 * Products only reach a brand collection if the brand is written on them, and
 * for eight months it was not: an April commit changed one line and nothing
 * visibly broke, so nobody noticed until 250 products on a live shop were
 * compared by hand. The repair put the old ones right, but that was a backlog,
 * and a backlog is the SYMPTOM. The disease is that the same thing could break
 * again tomorrow and stay quiet for another eight months.
 *
 * A regression shows itself immediately in new uploads, so that is what this
 * looks at. If yesterday's products carry their brand, the write path is still
 * working. If they do not, something broke in the last day - and the admins are
 * told once, rather than finding out when a shop complains.
 *
 * Only shops with their own Shopify are examined: everyone else's products are
 * on Ree's shared shop, where brand tags are deliberately never written.
 *
 * It repairs what it finds (AUTO_REPAIR) because there is nothing to decide -
 * the correct state is known. The admins are notified so it is visible, not so
 * that they have to do anything.
 */
export async function GET(req) {
  const session = await auth();
  if (!isAuthorized(req, session)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    await dbConnect();

    const since = new Date(Date.now() - LOOKBACK_HOURS * 60 * 60 * 1000);

    const recent = await Product.find({
      shopifyProductId: { $nin: [null, ""] },
      brand: { $nin: [null, ""] },
      createdAt: { $gte: since },
    })
      .select("_id title brand userId shopifyProductId")
      .sort({ createdAt: -1 })
      .limit(MAX_PER_RUN * 4)
      .lean();

    const withBrand = recent.filter((p) => isRealBrandName(p.brand));

    const configCache = new Map();
    const getConfig = async (userId) => {
      const key = String(userId ?? "");
      if (!configCache.has(key)) {
        configCache.set(
          key,
          resolveStoreConfigForUser(userId).catch(() => undefined),
        );
      }
      return configCache.get(key);
    };

    let checked = 0;
    let drifted = 0;
    let repaired = 0;
    let failed = 0;
    const examples = [];

    for (const p of withBrand) {
      if (checked >= MAX_PER_RUN) break;

      const config = await getConfig(p.userId);
      // No own Shopify, or a broken connection: not this job's business.
      if (!config || config.source === "oauth-unavailable") continue;

      const info = await getShopifyProductBrandInfo(p.shopifyProductId, config);
      checked += 1;
      if (!info) continue;
      if (brandInfoIsCorrect(info, p.brand)) continue;

      drifted += 1;
      if (examples.length < 5) examples.push(`${p.title || "(untitled)"} (${p.brand})`);

      if (AUTO_REPAIR) {
        const outcome = await repairProductBrand(p.shopifyProductId, p.brand, config);
        if (outcome.status === "fixed") repaired += 1;
        else failed += 1;
      }

      await sleep(PAUSE_MS);
    }

    // Silence when all is well. A daily "nothing wrong" is noise, and noise is
    // what stops anyone reading the one that matters.
    if (drifted > 0) {
      await notifyAdmins({
        event: "brandDrift",
        link: "/admin/settings#brand-check",
        title:
          repaired > 0
            ? `Fixed the brand on ${repaired} new product(s)`
            : `${drifted} new product(s) are missing their brand`,
        message:
          `${drifted} product(s) uploaded in the last ${LOOKBACK_HOURS} hours reached Shopify without their brand, so they would not appear under it. ` +
          (AUTO_REPAIR
            ? `${repaired} put right automatically${failed ? `, ${failed} could not be` : ""}. `
            : "") +
          `This should not happen at all - it suggests something changed in how products are sent to Shopify. For example: ${examples.join("; ")}.`,
      });
    }

    return NextResponse.json({
      ok: true,
      lookbackHours: LOOKBACK_HOURS,
      autoRepair: AUTO_REPAIR,
      checked,
      drifted,
      repaired,
      failed,
      examples,
    });
  } catch (error) {
    console.error("Brand watch error:", error);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
