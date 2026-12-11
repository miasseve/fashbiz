import mongoose from "mongoose";

/**
 * A shop front photograph someone submitted from the Discover app for a store
 * that already has one, waiting for an admin to accept or discard it.
 *
 * Why it exists: `store_photos` in Supabase is keyed by store id, and the app
 * upserts it, so a second photograph of the same shop silently replaced the
 * first. No history, no review, nobody able to put the old one back - and the
 * shop never agreed to either picture. The client's decision was that the
 * first photograph stays, a later one waits, and she accepts or deletes it.
 *
 * Only a store with no photograph yet is filled straight away; everything
 * after that lands here. Nothing is ever overwritten without someone saying
 * so, and discarding a submission keeps the row (`status: "rejected"`) so the
 * same picture is not offered up again by a later pass.
 */
const PendingStorePhotoSchema = new mongoose.Schema(
  {
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    // Already uploaded to Ree's own Cloudinary before it reaches us, so a
    // pending photograph costs nothing to display and approving it is just a
    // field copy - no second upload, no fetching from anywhere else.
    url: { type: String, required: true },
    publicId: { type: String, default: "" },
    // Who sent it, when Discover knows. Never trusted for anything, just
    // useful when a shop asks who photographed their front.
    submittedBy: { type: String, default: "" },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    reviewedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

// The admin screen asks one question: what is waiting, newest first.
PendingStorePhotoSchema.index({ status: 1, createdAt: -1 });

export default mongoose.models.PendingStorePhoto ||
  mongoose.model("PendingStorePhoto", PendingStorePhotoSchema);
