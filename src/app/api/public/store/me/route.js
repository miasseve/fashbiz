import dbConnect from "@/lib/db";
import User from "@/models/User";
import Product from "@/models/Product";
import { requireApiKey, handlePreflight } from "@/lib/apiKeyMiddleware";
import { discoverSessionFrom } from "@/lib/discoverSession";
import { soldVisibilityFilter } from "@/lib/publicProductSerializer";

export async function OPTIONS() {
  return handlePreflight();
}

/**
 * GET /api/public/store/me     header: Authorization: Bearer <discover token>
 *
 * Discover's Store Mode ("My store" tab): the logged-in store's own details,
 * how many of its products are showing in Discover, and its plan.
 *
 * Who is asking comes from the signed login token Ree gave Discover at login,
 * never from a user id in the URL — ids are public (every product shows its
 * store's id), so an id alone would let anyone read any store's account.
 *
 * 401 = no/expired token (log in again) · 404 = this login isn't a store.
 */
export async function GET(req) {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;

  const session = discoverSessionFrom(req);
  if (!session) {
    return Response.json({ error: "Please log in again" }, { status: 401 });
  }

  try {
    await dbConnect();

    const [store, productCount] = await Promise.all([
      User.findOne({ _id: session.uid, role: "store" })
        .select("storename address city zipcode phone isActive subscriptionType")
        .lean(),
      // Same filter as the store's product list in Discover, so the number
      // matches what the store sees in its "Products" tab.
      Product.countDocuments({
        userId: session.uid,
        archived: { $ne: true },
        needsReview: { $ne: true },
        ...soldVisibilityFilter(),
      }),
    ]);

    if (!store) {
      return Response.json({ error: "This account isn't a store" }, { status: 404 });
    }

    // A paid plan that is currently active. ("free" is a plan type too, but
    // it isn't Le Stores AI.)
    const paid = store.isActive === true && store.subscriptionType && store.subscriptionType !== "free";

    return Response.json({
      ok: true,
      store: {
        id: String(store._id),
        name: store.storename || "",
        address: store.address || null,
        city: store.city || null,
        postalCode: store.zipcode || null,
        phone: store.phone || null,
      },
      productCount,
      subscription: paid ? "LE_STORES_AI" : "FREE",
    });
  } catch (error) {
    console.error("Public store/me error:", error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
