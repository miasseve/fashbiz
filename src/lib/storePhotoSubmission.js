import User from "@/models/User";
import PendingStorePhoto from "@/models/PendingStorePhoto";
import Notification from "@/models/Notification";

/** Only Ree's own Cloudinary, and only https: the url goes on a public page. */
export function isOwnCloudinaryUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && url.hostname === "res.cloudinary.com";
  } catch {
    return false;
  }
}

/**
 * The client's rule for shop front photographs, in one place.
 *
 *   The first photograph a shop receives goes live immediately.
 *   Every later one waits for the admin to accept or delete it.
 *   Nothing ever replaces an existing picture on its own.
 *
 * It lived inside `/api/public/stores/[id]/photo`, which the Discover website
 * calls. The iOS app needs the same rule, but the app sends the photograph
 * itself rather than a link to one already uploaded, so it cannot use that
 * route as-is. Rather than have two copies of the rule drift apart - the kind
 * of split that put a photograph of Decades, Nørrebrogade 27 onto Decades,
 * Larsbjørnsstræde 16 - both routes now call this.
 *
 * Deliberately NOT in here: reading the request, validating the url, and
 * choosing the HTTP status. Those differ between the two callers on purpose
 * (the website has always answered 202 for a held photograph and keeps doing
 * so; the app's live build treats anything but 200/201 as a failure), and
 * keeping them out is what lets the website's behaviour stay untouched.
 *
 * Callers must have run `dbConnect()` already.
 *
 * @param {object} input
 * @param {string} input.storeId
 * @param {string} input.url          an https res.cloudinary.com link, already checked
 * @param {string} [input.publicId]
 * @param {string} [input.submittedBy]
 * @returns {Promise<{ok:false, code:"store_not_found"}
 *                  |{ok:true, status:"published"}
 *                  |{ok:true, status:"pending", pendingId:string}>}
 */
export async function recordStorePhoto({ storeId, url, publicId = "", submittedBy = "" }) {
  const store = await User.findById(storeId)
    .select("storename role branding")
    .lean()
    .catch(() => null);
  if (!store || store.role !== "store") {
    return { ok: false, code: "store_not_found" };
  }

  const safePublicId = typeof publicId === "string" ? publicId.slice(0, 200) : "";
  const safeSubmittedBy = typeof submittedBy === "string" ? submittedBy.slice(0, 120) : "";
  const existing = store.branding?.storefrontUrl || "";

  // First photograph: nothing to overwrite, so nothing to review.
  if (!existing) {
    // Dot-paths so the rest of `branding` (logo, colours) is untouched, and
    // updateOne so a legacy doc missing some unrelated required field cannot
    // fail the write.
    await User.updateOne(
      { _id: storeId },
      { $set: { "branding.storefrontUrl": url, "branding.storefrontPublicId": safePublicId } },
    );
    return { ok: true, status: "published" };
  }

  // The shop already has one. Hold this for review rather than replacing it.
  const pending = await PendingStorePhoto.create({
    storeId,
    url,
    publicId: safePublicId,
    submittedBy: safeSubmittedBy,
  });

  // Tell the admins something is waiting. Best-effort: a notification that
  // fails must not lose the submission itself, which is the valuable part.
  try {
    const admins = await User.find({ role: { $in: ["admin", "developer"] } })
      .select("_id")
      .lean();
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

  return { ok: true, status: "pending", pendingId: String(pending._id) };
}
