import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import Product from "@/models/Product";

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

/**
 * POST /api/admin/products/:productId/archive   body: { archived: boolean }
 *
 * Admin "Archive" / "Restore" — a reversible, manual way to take a product out
 * of the app for a while and put it back later.
 *
 * Scope is deliberately narrow:
 *   - It only sets the `archived` flag in Ree, which is what hides a product
 *     from Home, Discover and the public product pages.
 *   - It does NOT touch Shopify. The product stays exactly as it is on the
 *     store's own storefront.
 *   - It is not connected to subscriptions or to the daily cron. Nothing
 *     archives a product automatically; this only ever runs when an admin
 *     clicks the button.
 *   - It never deletes anything, so Restore puts the product back untouched.
 *
 * Uses updateOne rather than save() so a product saved under older, looser
 * validation rules can still be archived (a full-document save would reject
 * it and 500).
 */
export async function POST(request, { params }) {
  const session = await requireAdmin();
  if (!session) return json({ error: "Unauthorized" }, 401);

  try {
    const { productId } = await params;

    let body = {};
    try {
      body = await request.json();
    } catch {
      return json({ error: "Expected a JSON body" }, 400);
    }

    if (typeof body.archived !== "boolean") {
      return json({ error: "`archived` must be true or false" }, 400);
    }

    await dbConnect();

    const product = await Product.findById(productId).select("_id archived").lean();
    if (!product) return json({ error: "Product not found" }, 404);

    if (Boolean(product.archived) === body.archived) {
      return json({ ok: true, archived: body.archived, unchanged: true });
    }

    await Product.updateOne({ _id: productId }, { $set: { archived: body.archived } });

    return json({ ok: true, archived: body.archived });
  } catch (error) {
    console.error("Admin archive error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
