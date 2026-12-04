import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import AiTiming from "@/models/AiTiming";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Every measured step: [key, field path]. Order = order on the admin page.
// refineMs only counts runs where the polish round actually ran — averaging
// in the zeros from skipped runs would hide how slow it is when it does run.
const METRICS = [
  ["clientUploadMs", "$client.uploadMs"],
  ["clientAiWaitMs", "$client.aiWaitMs"],
  ["clientPriceMs", "$client.priceMs"],
  ["routeMs", "$server.routeMs"],
  ["uploadMs", "$server.uploadMs"],
  ["dbMs", "$server.dbMs"],
  ["fabricsMs", "$server.fabricsMs"],
  ["collectionsMs", "$server.collectionsMs"],
  ["visionMs", "$server.visionMs"],
  ["similarMs", "$server.similarMs"],
  ["refineMs", { $cond: [{ $eq: ["$refined", true] }, "$server.refineMs", null] }],
];

function dayStart(value, fallback) {
  const d = value ? new Date(`${value}T00:00:00.000Z`) : fallback;
  return Number.isNaN(d.getTime()) ? fallback : d;
}

/**
 * GET /api/admin/ai-speed?from=YYYY-MM-DD&to=YYYY-MM-DD&source=dashboard|try|discover|all
 * Median (p50) and slow-case (p90) per add-product step, split by server
 * region, for the before/after speed report. Admin/developer only.
 */
export async function GET(request) {
  const session = await auth();
  if (!session || !["admin", "developer"].includes(session.user.role)) {
    return json({ error: "Unauthorized" }, 401);
  }

  try {
    const { searchParams } = new URL(request.url);
    const now = new Date();
    const from = dayStart(searchParams.get("from"), new Date(now.getTime() - 7 * 864e5));
    // `to` is inclusive: everything up to the end of that day.
    const toStart = dayStart(searchParams.get("to"), now);
    const to = searchParams.get("to") ? new Date(toStart.getTime() + 864e5) : now;
    const source = searchParams.get("source") || "dashboard";

    const match = {
      createdAt: { $gte: from, $lt: to },
      source: source === "all" ? { $exists: true } : source,
    };

    await dbConnect();

    const group = {
      _id: "$region",
      runs: { $sum: 1 },
      refinedRuns: { $sum: { $cond: [{ $eq: ["$refined", true] }, 1, 0] } },
      // AI already started on the photo step, before "Next" (speed fix 3).
      earlyRuns: { $sum: { $cond: [{ $eq: ["$client.early", true] }, 1, 0] } },
      // AI was sent the 1024px "light" photos (speed fix 6).
      lightRuns: { $sum: { $cond: [{ $eq: ["$lightPhotos", true] }, 1, 0] } },
      avgImages: { $avg: "$images" },
    };
    for (const [key, input] of METRICS) {
      group[key] = { $percentile: { input, p: [0.5, 0.9], method: "approximate" } };
      group[`${key}Count`] = {
        $sum: { $cond: [{ $isNumber: input }, 1, 0] },
      };
    }

    const [byRegion, recent] = await Promise.all([
      AiTiming.aggregate([{ $match: { ...match, ok: { $ne: false } } }, { $group: group }, { $sort: { runs: -1 } }]),
      AiTiming.find(match).sort({ createdAt: -1 }).limit(30).lean(),
    ]);

    // Failed runs are excluded from the medians above; count them separately.
    const failedByRegion = await AiTiming.aggregate([
      { $match: { ...match, ok: false } },
      { $group: { _id: "$region", failed: { $sum: 1 } } },
    ]);
    const failedMap = new Map(failedByRegion.map((f) => [f._id, f.failed]));

    // A region where every run failed has no successful row to group, but its
    // failures still belong in the report — add an empty entry for it.
    for (const [region, failed] of failedMap) {
      if (!byRegion.some((g) => g._id === region)) {
        byRegion.push({ _id: region, runs: failed, refinedRuns: 0, earlyRuns: 0, lightRuns: 0, avgImages: null });
      }
    }

    const regions = byRegion.map((g) => {
      const steps = {};
      for (const [key] of METRICS) {
        const [p50, p90] = Array.isArray(g[key]) ? g[key] : [null, null];
        steps[key] = {
          p50: p50 == null ? null : Math.round(p50),
          p90: p90 == null ? null : Math.round(p90),
          count: g[`${key}Count`] || 0,
        };
      }
      return {
        region: g._id || "unknown",
        runs: g.runs,
        failed: failedMap.get(g._id) || 0,
        refinedRuns: g.refinedRuns,
        earlyRuns: g.earlyRuns || 0,
        lightRuns: g.lightRuns || 0,
        avgImages: g.avgImages == null ? null : Math.round(g.avgImages * 10) / 10,
        steps,
      };
    });

    return json({
      from: from.toISOString(),
      to: to.toISOString(),
      source,
      regions,
      recent: recent.map((r) => ({
        id: String(r._id),
        at: r.createdAt,
        source: r.source,
        region: r.region,
        ok: r.ok !== false,
        images: r.images,
        refined: !!r.refined,
        server: r.server || {},
        client: r.client || {},
      })),
    });
  } catch (error) {
    console.error("Admin ai-speed error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
