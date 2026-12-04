import dbConnect from "@/lib/db";
import Product from "@/models/Product";
import { requireApiKey, handlePreflight } from "@/lib/apiKeyMiddleware";
import { verifyDiscoverToken } from "@/lib/discoverSession";
import { hideSoldProductOnShopify } from "@/lib/shopifySoldSync";

export async function OPTIONS() {
  return handlePreflight();
}

/**
 * POST /api/public/products/:id/sold   body: { token }
 *
 * Discover's "Mark as sold" button. Same effect as the dashboard's
 * "Mark Sold / Delist": sold via Ree, hidden on Shopify. The item stays in
 * Discover labelled "Sold" for 30 days, then drops out of the app (it is never
 * deleted from Ree).
 *
 * Only the store that owns the product, or an admin, may do this. `token` is
 * the signed login token Ree issued to Discover — the user id alone is public
 * (every product exposes it as store_id), so it is never trusted on its own.
 */
export async function POST(req, { params }) {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;

  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));

    const session = verifyDiscoverToken(body?.token);
    if (!session) {
      return Response.json({ error: "Please log in again" }, { status: 401 });
    }

    await dbConnect();

    const product = await Product.findById(id);
    if (!product) {
      return Response.json({ error: "Product not found" }, { status: 404 });
    }

    const isAdmin = session.role === "admin" || session.role === "developer";
    if (!isAdmin && String(product.userId) !== session.uid) {
      return Response.json({ error: "This product belongs to a different store" }, { status: 403 });
    }

    if (product.sold) {
      return Response.json({ ok: true, alreadySold: true });
    }

    product.sold = true;
    product.soldVia = "ree";
    product.soldAt = new Date();
    await product.save();

    // Stock 0 + DRAFT on the store the product lives on. Never throws.
    await hideSoldProductOnShopify(product);

    return Response.json({ ok: true });
  } catch (error) {
    console.error("Public mark-sold error:", error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
