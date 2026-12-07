import dbConnect from "@/lib/db";
import Product from "@/models/Product";
import User from "@/models/User";
import { requireApiKey, handlePreflight } from "@/lib/apiKeyMiddleware";
import { serializePublicProduct, soldVisibilityFilter } from "@/lib/publicProductSerializer";
import { getActiveReservation } from "@/lib/reservationLib";
import { discoverSessionFrom } from "@/lib/discoverSession";
import { resolveStoreConfigForUser } from "@/lib/shopifyStoreResolver";
import { updateShopifyProduct, deleteShopifyProduct } from "@/actions/shopifyAction";

export async function OPTIONS() {
  return handlePreflight();
}

export async function GET(req, { params }) {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;

  try {
    const { id } = await params;
    await dbConnect();

    const product = await Product.findOne({
      _id: id,
      archived: { $ne: true },
      needsReview: { $ne: true },
      ...soldVisibilityFilter(),
    });
    if (!product) {
      return Response.json({ error: "Product not found" }, { status: 404 });
    }

    const activeReservation = await getActiveReservation(product._id);

    return Response.json({ ok: true, product: serializePublicProduct(product, activeReservation) });
  } catch (error) {
    console.error("Public product detail error:", error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

/**
 * Loads the product a store-only request is about, and checks the logged-in
 * user (from Discover's signed token, never a bare id) owns it or is an admin.
 * Same rule as POST /api/public/products/:id/sold.
 * @returns {{ product } | { response }}
 */
async function ownProduct(req, params, body) {
  const session = discoverSessionFrom(req, body);
  if (!session) {
    return { response: Response.json({ error: "Please log in again" }, { status: 401 }) };
  }

  const { id } = await params;
  await dbConnect();
  const product = await Product.findById(id).catch(() => null);
  if (!product) {
    return { response: Response.json({ error: "Product not found" }, { status: 404 }) };
  }

  const isAdmin = session.role === "admin" || session.role === "developer";
  if (!isAdmin && String(product.userId) !== session.uid) {
    return {
      response: Response.json({ error: "This product belongs to a different store" }, { status: 403 }),
    };
  }
  return { product };
}

const cleanText = (value, max) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

/**
 * PATCH /api/public/products/:id
 * body: { token, title?, brand?, price?, description?, size? }
 *
 * Discover Store Mode's "Edit listing". Same effect as editing the product in
 * the Ree dashboard: the Ree record is updated and so is the product on the
 * store's Shopify. Only the owning store (or an admin) may do it.
 */
export async function PATCH(req, { params }) {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;

  try {
    const body = await req.json().catch(() => ({}));
    const { product, response } = await ownProduct(req, params, body);
    if (response) return response;

    // Only these fields, and only well-formed values. Anything else is ignored.
    const update = {};
    if ("title" in body) {
      const title = cleanText(body.title, 200);
      if (!title) return Response.json({ error: "Title can't be empty" }, { status: 400 });
      update.title = title;
    }
    if ("brand" in body) {
      const brand = cleanText(body.brand, 100);
      if (!brand) return Response.json({ error: "Brand can't be empty" }, { status: 400 });
      update.brand = brand;
    }
    if ("description" in body) {
      const description = cleanText(body.description, 5000);
      if (!description) return Response.json({ error: "Description can't be empty" }, { status: 400 });
      update.description = description;
    }
    if ("price" in body) {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 0) {
        return Response.json({ error: "Price must be a number of 0 or more" }, { status: 400 });
      }
      update.price = Number(price.toFixed(2));
    }
    if ("size" in body) {
      const sizes = (Array.isArray(body.size) ? body.size : String(body.size ?? "").split(","))
        .map((s) => String(s).trim())
        .filter(Boolean)
        .slice(0, 20);
      if (!sizes.length) return Response.json({ error: "Size can't be empty" }, { status: 400 });
      update.size = sizes;
    }
    if (!Object.keys(update).length) {
      return Response.json({ error: "Nothing to update" }, { status: 400 });
    }

    // Like the dashboard edit: write only the changed fields and check only
    // those. A full save() would re-check the whole record, and an older
    // product missing some since-added required field could then never be
    // edited at all.
    await Product.updateOne({ _id: product._id }, { $set: update }, { runValidators: true });
    product.set(update); // keep the in-memory copy in step for Shopify + the reply

    // Keep the store's Shopify in step, like the dashboard edit does. The full
    // current values are sent, not just the changed ones: the Shopify update
    // rebuilds sizes/fabric when they are missing from what it is given.
    if (product.shopifyProductId) {
      try {
        const owner = await User.findById(product.userId).select("storename brandname").lean();
        const storeConfig = await resolveStoreConfigForUser(product.userId);
        await updateShopifyProduct(
          product.shopifyProductId,
          {
            title: product.title,
            brand: product.brand,
            description: product.description,
            price: product.price,
            size: product.size,
            fabric: product.fabric,
            pointsValue: product.pointsValue,
            storeName: owner?.storename || owner?.brandname || "",
          },
          storeConfig
        );
      } catch (error) {
        // Same as the dashboard: the Ree record is saved either way.
        console.error("Public product edit — Shopify update failed:", error.message);
      }
    }

    return Response.json({ ok: true, product: serializePublicProduct(product) });
  } catch (error) {
    console.error("Public product edit error:", error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

/**
 * DELETE /api/public/products/:id     body: { token }  (or Authorization: Bearer)
 *
 * Discover Store Mode's "Remove product". Same effect as deleting it in the
 * Ree dashboard: removed from Ree and from the store's Shopify. Only the owning
 * store (or an admin) may do it.
 */
export async function DELETE(req, { params }) {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;

  try {
    const body = await req.json().catch(() => ({}));
    const { product, response } = await ownProduct(req, params, body);
    if (response) return response;

    await Product.deleteOne({ _id: product._id });

    if (product.shopifyProductId) {
      try {
        const storeConfig = await resolveStoreConfigForUser(product.userId);
        await deleteShopifyProduct([product], storeConfig);
      } catch (error) {
        console.error("Public product remove — Shopify delete failed:", error.message);
      }
    }

    return Response.json({ ok: true });
  } catch (error) {
    console.error("Public product remove error:", error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
