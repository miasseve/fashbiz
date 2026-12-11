import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import User from "@/models/User";
import PendingStorePhoto from "@/models/PendingStorePhoto";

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
 * GET  /api/admin/stores/pending-photos
 * POST /api/admin/stores/pending-photos   body: { id, action: "approve" | "reject" }
 *
 * Shop front photographs sent from the Discover app for shops that already
 * had one. The client's rule: the first photograph stays, later ones wait
 * here, and she accepts or deletes each.
 *
 * Approving copies the url onto the store and marks the row approved. The
 * photograph it replaces is not deleted from Cloudinary, so a mistaken accept
 * is recoverable rather than final.
 *
 * Rejecting keeps the row as `rejected` instead of removing it, so the same
 * picture cannot quietly come back round as new.
 */
export async function GET() {
  const session = await requireAdmin();
  if (!session) return json({ error: "Unauthorized" }, 401);

  try {
    await dbConnect();

    const pending = await PendingStorePhoto.find({ status: "pending" })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const storeIds = [...new Set(pending.map((p) => String(p.storeId)))];
    const stores = await User.find({ _id: { $in: storeIds } })
      .select("storename address city branding")
      .lean();
    const byId = new Map(stores.map((s) => [String(s._id), s]));

    return json({
      ok: true,
      pending: pending.map((p) => {
        const store = byId.get(String(p.storeId));
        return {
          id: String(p._id),
          storeId: String(p.storeId),
          storeName: store?.storename || "(store no longer exists)",
          storeAddress: [store?.address, store?.city].filter(Boolean).join(", "),
          // Both, so the decision is made by looking at them side by side
          // rather than from a filename.
          currentUrl: store?.branding?.storefrontUrl || null,
          submittedUrl: p.url,
          submittedBy: p.submittedBy || null,
          createdAt: p.createdAt,
        };
      }),
    });
  } catch (error) {
    console.error("Pending photos list error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}

export async function POST(request) {
  const session = await requireAdmin();
  if (!session) return json({ error: "Unauthorized" }, 401);

  try {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return json({ error: "Expected a JSON body" }, 400);
    }

    const { id, action } = body;
    if (!id || (action !== "approve" && action !== "reject")) {
      return json({ error: "`id` and `action` (approve | reject) are required" }, 400);
    }

    await dbConnect();

    const pending = await PendingStorePhoto.findById(id).lean().catch(() => null);
    if (!pending) return json({ error: "Not found" }, 404);
    if (pending.status !== "pending") {
      return json({ error: "That photo has already been reviewed" }, 409);
    }

    if (action === "approve") {
      const store = await User.findById(pending.storeId).select("role").lean().catch(() => null);
      if (!store || store.role !== "store") return json({ error: "Store not found" }, 404);

      // Dot-paths so the rest of `branding` is untouched, and updateOne so a
      // legacy doc missing unrelated required fields cannot fail the write.
      await User.updateOne(
        { _id: pending.storeId },
        {
          $set: {
            "branding.storefrontUrl": pending.url,
            "branding.storefrontPublicId": pending.publicId || "",
          },
        },
      );
    }

    await PendingStorePhoto.updateOne(
      { _id: id },
      { $set: { status: action === "approve" ? "approved" : "rejected", reviewedAt: new Date() } },
    );

    return json({ ok: true, action });
  } catch (error) {
    console.error("Pending photo review error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
