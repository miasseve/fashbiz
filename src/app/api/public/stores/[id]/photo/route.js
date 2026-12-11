import dbConnect from "@/lib/db";
import User from "@/models/User";
import PendingStorePhoto from "@/models/PendingStorePhoto";
import Notification from "@/models/Notification";
import { requireApiKey, handlePreflight } from "@/lib/apiKeyMiddleware";

export async function OPTIONS() {
  return handlePreflight();
}

/** Only Ree's own Cloudinary, and only https: the url goes on a public page. */
function isOwnCloudinaryUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && url.hostname === "res.cloudinary.com";
  } catch {
    return false;
  }
}

/**
 * POST /api/public/stores/:id/photo   body: { url, publicId?, submittedBy? }
 *
 * A shop front photograph taken in the Discover app. The photo is already in
 * Ree's Cloudinary by the time it gets here - the app uploads it with the
 * signed permission from /api/public/upload/sign - so this only records it.
 *
 * The rule, as the client asked for it: the first photograph a shop gets goes
 * live immediately, and every later one waits for her to accept or delete it.
 * Nothing replaces an existing picture on its own.
 *
 * This replaces writing to Supabase's `store_photos`, which was keyed by store
 * id and upserted, so a second photograph of the same shop silently replaced
 * the first - with no history and nobody told. It is also why a photograph of
 * Decades, Nørrebrogade 27 ended up on Decades, Larsbjørnsstræde 16: the app
 * submitted a shop, Ree matched it on name alone, and the picture followed the
 * wrong id. That match now compares addresses too.
 */
export async function POST(req, { params }) {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;

  try {
    const { id } = await params;

    let body = {};
    try {
      body = await req.json();
    } catch {
      return Response.json({ error: "Expected a JSON body" }, { status: 400 });
    }

    if (!isOwnCloudinaryUrl(body.url)) {
      return Response.json({ error: "A Cloudinary https url is required" }, { status: 400 });
    }

    await dbConnect();

    const store = await User.findById(id).select("storename role branding").lean().catch(() => null);
    if (!store || store.role !== "store") {
      return Response.json({ error: "Store not found" }, { status: 404 });
    }

    const publicId = typeof body.publicId === "string" ? body.publicId.slice(0, 200) : "";
    const submittedBy = typeof body.submittedBy === "string" ? body.submittedBy.slice(0, 120) : "";
    const existing = store.branding?.storefrontUrl || "";

    // First photograph: nothing to overwrite, so nothing to review.
    if (!existing) {
      await User.updateOne(
        { _id: id },
        { $set: { "branding.storefrontUrl": body.url, "branding.storefrontPublicId": publicId } },
      );
      return Response.json({ ok: true, status: "published" }, { status: 201 });
    }

    // The shop already has one. Hold this for review rather than replacing it.
    const pending = await PendingStorePhoto.create({
      storeId: id,
      url: body.url,
      publicId,
      submittedBy,
    });

    // Tell the admins something is waiting. Best-effort: a notification that
    // fails must not lose the submission itself, which is the valuable part.
    try {
      const admins = await User.find({ role: { $in: ["admin", "developer"] } }).select("_id").lean();
      if (admins.length) {
        await Notification.insertMany(
          admins.map((admin) => ({
            userId: admin._id,
            type: "system",
            title: "New shop front photo to review",
            message: `Someone sent a new photo for ${store.storename}. The current one is still showing until you accept it.`,
          })),
        );
      }
    } catch (notifyError) {
      console.error("Pending storefront photo: notification failed:", notifyError);
    }

    return Response.json({ ok: true, status: "pending", pendingId: String(pending._id) }, { status: 202 });
  } catch (error) {
    console.error("Store photo submission error:", error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
