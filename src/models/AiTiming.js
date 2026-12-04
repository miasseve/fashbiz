import mongoose from "mongoose";

// One row per AI product analysis — how long each step took. Feeds the
// admin "AI Speed" page, which is how we measure the add-product speed work
// before and after each change (code fixes, server region move).
//
// Written AFTER the response is sent (next/server `after`), so recording a
// timing never slows the upload it measures. All durations in milliseconds.
const AiTimingSchema = new mongoose.Schema(
  {
    // dashboard = store add-product, try = guest "try it free",
    // discover = Discover app / mobile capture (public API)
    source: { type: String, enum: ["dashboard", "try", "discover"], required: true },
    // Vercel region that ran the server code (e.g. "iad1", "bom1").
    region: { type: String, default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    ok: { type: Boolean, default: true },
    error: { type: String, default: null },
    images: { type: Number, default: 0 },
    refined: { type: Boolean, default: false },
    similarCount: { type: Number, default: 0 },
    // The AI was sent the 1024px "light" copy of the photos (speed fix 6).
    lightPhotos: { type: Boolean, default: false },

    // Measured on the server.
    server: {
      uploadMs: Number, // Discover only: photos uploaded to Cloudinary by the API
      dbMs: Number, // database connect
      fabricsMs: Number, // fabric list query
      collectionsMs: Number, // the store's Shopify categories
      visionMs: Number, // AI reading the photos
      similarMs: Number, // embedding + similar-products search
      refineMs: Number, // second "polish" AI call (0 when skipped)
      analysisMs: Number, // whole analysis function
      routeMs: Number, // whole API request on the server
    },

    // Measured in the store's browser (dashboard add-product only).
    client: {
      uploadMs: Number, // photo upload time (sum of the batches)
      resizeMs: Number, // part of uploadMs spent shrinking photos in the browser
      uploadCount: Number,
      aiWaitMs: Number, // from "Next" until the AI answer arrived
      priceMs: Number, // price suggestion request
      fallback: Boolean, // the old backup AI endpoint had to be used
      early: Boolean, // the AI was already started on the photo screen, before "Next"
      headStartMs: Number, // how long it had been running when "Next" was pressed
    },
  },
  { timestamps: true }
);

// Measurements only matter for a while — drop them after 180 days. (This
// index also serves the admin page's date-range queries.)
AiTimingSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });

export default mongoose.models.AiTiming || mongoose.model("AiTiming", AiTimingSchema);
