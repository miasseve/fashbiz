import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import Product from "@/models/Product";
import User from "@/models/User";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const MAX_ROWS = 40;

/**
 * GET /api/admin/activity?days=7
 *
 * What has been happening on the platform: products added and products sold,
 * with the shop that did it, plus today's totals.
 *
 * Read straight from the products rather than stored as notifications. Across
 * 59 shops this is dozens of events a day, and one notification row per admin
 * per event would both pile up in the database and bury the handful of things
 * that actually need the admin to decide something. Nothing here needs
 * deciding, so nothing here needs storing: the products already know when they
 * were added and when they sold.
 *
 * This is NOT /api/admin/live-activity, which lists who is logged in right now.
 */
export async function GET(request) {
  try {
    const session = await auth();
    if (!session || (session.user.role !== "admin" && session.user.role !== "developer")) {
      return json({ error: "Unauthorized" }, 401);
    }

    await dbConnect();

    const { searchParams } = new URL(request.url);
    const days = Math.min(90, Math.max(1, Number.parseInt(searchParams.get("days") ?? "7", 10) || 7));
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [added, sold, addedToday, soldToday] = await Promise.all([
      Product.find({ createdAt: { $gte: since } })
        .select("title userId createdAt price")
        .sort({ createdAt: -1 })
        .limit(MAX_ROWS)
        .lean(),
      Product.find({ sold: true, soldAt: { $gte: since } })
        .select("title userId soldAt price")
        .sort({ soldAt: -1 })
        .limit(MAX_ROWS)
        .lean(),
      Product.countDocuments({ createdAt: { $gte: startOfToday } }),
      Product.countDocuments({ sold: true, soldAt: { $gte: startOfToday } }),
    ]);

    // One lookup for both lists. Tens of shops against hundreds of products,
    // so this is far cheaper than populating every row.
    const ownerIds = [
      ...new Set([...added, ...sold].map((p) => String(p.userId ?? "")).filter(Boolean)),
    ];
    const owners = await User.find({ _id: { $in: ownerIds } })
      .select("storename firstname lastname")
      .lean();
    const nameById = new Map(
      owners.map((o) => [
        String(o._id),
        o.storename || `${o.firstname || ""} ${o.lastname || ""}`.trim() || "(unnamed store)",
      ]),
    );
    const storeName = (p) => nameById.get(String(p.userId ?? "")) || "(store no longer exists)";

    const events = [
      ...added.map((p) => ({
        id: `added-${p._id}`,
        kind: "added",
        productId: String(p._id),
        title: p.title || "(untitled)",
        store: storeName(p),
        price: p.price ?? null,
        at: p.createdAt,
      })),
      ...sold.map((p) => ({
        id: `sold-${p._id}`,
        kind: "sold",
        productId: String(p._id),
        title: p.title || "(untitled)",
        store: storeName(p),
        price: p.price ?? null,
        at: p.soldAt,
      })),
    ]
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, MAX_ROWS);

    return json({
      ok: true,
      today: { added: addedToday, sold: soldToday },
      days,
      events,
    });
  } catch (error) {
    console.error("Admin activity error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
