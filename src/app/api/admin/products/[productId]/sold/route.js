import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import Product from "@/models/Product";
import { hideSoldProductOnShopify } from "@/lib/shopifySoldSync";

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
 * POST /api/admin/products/:productId/sold
 * Admin "Mark as sold" — same effect as the store's own "Mark Sold / Delist"
 * button: sold via Ree, hidden on Shopify (on the owner's store), shown as
 * "Sold" in Discover for 30 days and then hidden there. No ownership check
 * (admin acts for any store). The product is never deleted from Ree.
 */
export async function POST(request, { params }) {
  const session = await requireAdmin();
  if (!session) return json({ error: "Unauthorized" }, 401);

  try {
    const { productId } = await params;
    await dbConnect();

    const product = await Product.findById(productId);
    if (!product) return json({ error: "Product not found" }, 404);
    if (product.sold) return json({ ok: true, alreadySold: true });

    product.sold = true;
    product.soldVia = "ree";
    product.soldAt = new Date();
    await product.save();

    // Stock 0 + DRAFT on the store the product lives on. Never throws.
    await hideSoldProductOnShopify(product);

    return json({ ok: true, soldAt: product.soldAt });
  } catch (error) {
    console.error("Admin mark-sold error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
