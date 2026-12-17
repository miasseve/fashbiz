import mongoose from "mongoose";

const NotificationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    productId: {
      // Optional — "reminder" notifications are store-wide, not tied to one
      // product.
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
    },
    type: {
      type: String,
      enum: ["sold", "order", "system", "reminder", "reservation", "reservation_cancelled"],
      default: "sold",
    },
    title: { type: String, required: true },
    message: { type: String, default: "" },
    // Where this notification should take you, when it has somewhere to go —
    // e.g. an admin's "photo waiting" points at the review queue in Settings.
    // Optional and empty by default: the store dashboard's bell predates this
    // and ignores it, so nothing it shows changes.
    link: { type: String, default: "" },
    isRead: { type: Boolean, default: false, index: true },
    orderDetails: {
      shopifyOrderId: { type: String },
      shopifyOrderUrl: { type: String },
      customerName: { type: String },
      customerEmail: { type: String },
      shippingAddress: {
        address1: { type: String },
        address2: { type: String },
        city: { type: String },
        province: { type: String },
        country: { type: String },
        zip: { type: String },
      },
      fulfillmentMethod: { type: String },
      totalPrice: { type: String },
      currency: { type: String },
    },
  },
  { timestamps: true },
);

// The notification bell polls both of these from every dashboard page, so they
// are two of the most-run queries in the app.
//   - the bell's list: find({ userId }).sort({ createdAt: -1 })
//   - the unread badge: countDocuments({ userId, isRead: false })
// The single-field `userId` index alone still left the database sorting the
// matches by date on every poll.
NotificationSchema.index({ userId: 1, createdAt: -1 });
NotificationSchema.index({ userId: 1, isRead: 1 });

const Notification =
  mongoose.models.Notification ||
  mongoose.model("Notification", NotificationSchema);

export default Notification;
