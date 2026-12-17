import User from "@/models/User";
import Notification from "@/models/Notification";

/**
 * Notifications for the admins - the things that need someone to decide
 * something, not a running commentary on the platform.
 *
 * Why this exists: the pending shop photo queue wrote notifications for every
 * admin from the day it was built, and nobody ever saw one, because the
 * notification bell was only ever mounted on the store dashboard. The admin
 * panel had no bell at all, so "Photos Waiting for You" was only visible to
 * someone who happened to open Settings and scroll.
 *
 * What deliberately does NOT go through here: products added and products
 * sold. Across 59 stores that is dozens of rows a day per admin, and it would
 * bury the one item that actually needs a decision. Those are read live from
 * the products themselves on the bell's Activity tab - see
 * `/api/admin/activity` - which also means no rows to store or clean up.
 *
 * Each event has its own switch. Turning one off stops the notifications
 * without touching the code that raises them.
 */
export const ADMIN_NOTIFY = {
  /** A shop that already has a photograph was sent another one. */
  photoWaiting: true,
  /** Someone registered a shop account, or claimed an unclaimed one. */
  storeSignup: true,
  /** A shopper added a boutique from the app or the Discover website. */
  storeSubmitted: true,
  /** A shop's subscription ended or its payment failed. */
  subscriptionProblem: true,
  /**
   * New products reached Shopify without their brand, so they would not appear
   * under it. Raised by the daily brand watch, and only when it finds
   * something - this one should never fire, and firing means something changed
   * in how products are sent to Shopify.
   */
  brandDrift: true,
};

/**
 * Writes one notification per admin. Best-effort on purpose: a notification
 * that fails must never fail the thing that raised it. A shop photograph, a
 * signup or a Stripe webhook is the valuable part - telling the admins about
 * it is not worth losing any of them over.
 *
 * The caller must have run `dbConnect()` already.
 *
 * @param {object} input
 * @param {keyof typeof ADMIN_NOTIFY} input.event  which switch governs this
 * @param {string} input.title
 * @param {string} [input.message]
 * @param {string} [input.link]       where the bell should take the admin
 * @param {string} [input.productId]
 * @returns {Promise<number>} how many admins were told (0 on any failure)
 */
export async function notifyAdmins({ event, title, message = "", link = "", productId }) {
  if (!ADMIN_NOTIFY[event]) return 0;

  try {
    const admins = await User.find({ role: { $in: ["admin", "developer"] } })
      .select("_id")
      .lean();
    if (!admins.length) return 0;

    await Notification.insertMany(
      admins.map((admin) => ({
        userId: admin._id,
        type: "system",
        title,
        message,
        link,
        ...(productId ? { productId } : {}),
      })),
    );
    return admins.length;
  } catch (error) {
    console.error(`Admin notification (${event}) failed:`, error);
    return 0;
  }
}
