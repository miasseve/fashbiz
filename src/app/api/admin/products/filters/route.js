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

/**
 * GET /api/admin/products/filters
 *
 * The options for the Brand and Store dropdowns on Admin -> Products, with a
 * product count per store.
 *
 * It exists because those dropdowns used to be derived from the full product
 * list the page downloaded. Now that the page asks the server for one page at
 * a time, deriving them there would offer only the brands and stores that
 * happen to appear on the current page - so a filter would hide the very rows
 * you were trying to reach. These are computed across the whole collection
 * instead, in two grouped queries, and fetched once when the page opens.
 */
export async function GET() {
  try {
    const session = await auth();
    if (!session || (session.user.role !== "admin" && session.user.role !== "developer")) {
      return json({ error: "Unauthorized" }, 401);
    }

    await dbConnect();

    const [brands, storeCounts] = await Promise.all([
      Product.distinct("brand", { brand: { $nin: [null, ""] } }),
      Product.aggregate([
        { $match: { userId: { $ne: null } } },
        { $group: { _id: "$userId", count: { $sum: 1 } } },
      ]),
    ]);

    const owners = await User.find({ _id: { $in: storeCounts.map((s) => s._id) } })
      .select("storename firstname lastname")
      .lean();
    const nameById = new Map(
      owners.map((o) => [
        String(o._id),
        o.storename || `${o.firstname || ""} ${o.lastname || ""}`.trim() || "(unnamed store)",
      ]),
    );

    const stores = storeCounts
      // A product whose store was deleted keeps its userId; it has no name to
      // show, so it cannot be offered as a filter option.
      .filter((s) => nameById.has(String(s._id)))
      .map((s) => ({ id: String(s._id), name: nameById.get(String(s._id)), count: s.count }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return json({ brands: brands.filter(Boolean).sort(), stores });
  } catch (error) {
    console.error("Admin product filters error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
