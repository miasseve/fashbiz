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

async function requireAdmin() {
  const session = await auth();
  if (!session || (session.user.role !== "admin" && session.user.role !== "developer")) {
    return null;
  }
  return session;
}

/** A user's text used literally, not as a pattern. */
function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const PER_PAGE_MAX = 100;

const SORTS = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  "price-high": { price: -1 },
  "price-low": { price: 1 },
  "name-asc": { title: 1 },
};

/**
 * GET /api/admin/products
 *   ?page= &perPage= &search= &status= &brand= &store= &sort=
 *
 * Returns one page of products plus the total that matched.
 *
 * It used to return the whole collection - every product, each with its store
 * joined - and the browser did the searching, filtering, sorting and paging.
 * That was fine at a few dozen products and is not at 600+, and it grows
 * every week with nothing to stop it.
 *
 * Moving the paging alone would have quietly broken the screen, which is why
 * the whole query moved: search would only have looked inside the current
 * page, the brand and store dropdowns are built from the products themselves,
 * and sorting would only have ordered the rows already on screen. The filter
 * options now come from /api/admin/products/filters, which looks at the whole
 * collection.
 *
 * The matching rules are copied from the screen it replaces, deliberately, so
 * the same search returns the same products:
 *   - search covers title, brand, category, and the store's name, owner name
 *     and email
 *   - active = neither sold nor archived
 *   - name-asc sorts case-insensitively, as localeCompare did in the browser
 */
export async function GET(request) {
  const session = await requireAdmin();
  if (!session) return json({ error: "Unauthorized" }, 401);

  try {
    await dbConnect();

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);
    const perPage = Math.min(
      PER_PAGE_MAX,
      Math.max(1, Number.parseInt(searchParams.get("perPage") ?? "24", 10) || 24),
    );
    const search = (searchParams.get("search") ?? "").trim();
    const status = searchParams.get("status") ?? "";
    const brand = searchParams.get("brand") ?? "";
    const store = searchParams.get("store") ?? "";
    const sortKey = searchParams.get("sort") ?? "newest";

    const filter = {};

    if (status === "active") {
      filter.sold = { $ne: true };
      filter.archived = { $ne: true };
    } else if (status === "sold") {
      filter.sold = true;
    } else if (status === "archived") {
      filter.archived = true;
    }

    if (brand) filter.brand = brand;
    if (store) filter.userId = store;

    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      // The store's details live on another collection, so the stores are
      // matched first and their ids folded into the product query. There are
      // tens of stores against hundreds of products, so this is much cheaper
      // than joining every product just to read its owner's name.
      const ownerIds = await User.find({
        role: "store",
        $or: [{ storename: rx }, { firstname: rx }, { lastname: rx }, { email: rx }],
      })
        .select("_id")
        .lean();

      filter.$or = [
        { title: rx },
        { brand: rx },
        { category: rx },
        ...(ownerIds.length ? [{ userId: { $in: ownerIds.map((o) => o._id) } }] : []),
      ];
    }

    const sort = SORTS[sortKey] ?? SORTS.newest;

    let query = Product.find(filter)
      .populate("userId", "firstname lastname storename email")
      .select("title brand category price priceApprox sold archived createdAt images size")
      .sort(sort)
      .skip((page - 1) * perPage)
      .limit(perPage)
      .lean();

    // localeCompare in the browser ignored case; a plain Mongo sort would put
    // every capital before every lowercase letter and reorder the list.
    if (sortKey === "name-asc") query = query.collation({ locale: "en", strength: 2 });

    const [products, total] = await Promise.all([query, Product.countDocuments(filter)]);

    return json({ products, total, page, perPage });
  } catch (error) {
    console.error("Admin products error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
