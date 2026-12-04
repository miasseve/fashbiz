import { after } from "next/server";
import dbConnect from "@/lib/db";
import cloudinary from "@/lib/cloudinary";
import { requireApiKey, handlePreflight } from "@/lib/apiKeyMiddleware";
import { analyzeProductImages } from "@/lib/aiProductAnalysis";
import { newTimingId, currentRegion, saveAiTiming, dotted } from "@/lib/aiTiming";

export async function OPTIONS() {
  return handlePreflight();
}

// A single transient Cloudinary hiccup shouldn't silently reorder the photo
// set — the first photo is treated as the hero/front-view image everywhere
// downstream (dashboard, Discover, Shopify), so losing position 0 to a flaky
// upload is worse than just retrying it once before giving up on it.
async function uploadWithRetry(dataUrl) {
  try {
    return await cloudinary.v2.uploader.upload(dataUrl, { folder: "nm-demo", format: "webp" });
  } catch {
    return cloudinary.v2.uploader.upload(dataUrl, { folder: "nm-demo", format: "webp" });
  }
}

// Runs a Discover capture through Ree's real product-recognition AI — the
// same pipeline the dashboard's "add product" flow already uses, not a
// separate/fake system. Uploads the photos once and returns both the
// hosted image info and the analysis, so the follow-up create-product call
// doesn't need to re-upload the same images again.
export async function POST(req) {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;

  // Speed measurement for the admin "AI Speed" page — saved after the
  // response, never slows the capture.
  const routeStart = Date.now();
  const timingId = newTimingId();
  let imageCount = 0;

  try {
    const body = await req.json();
    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 4) : [];
    imageCount = rawImages.length;

    await dbConnect();
    const uploadStart = Date.now();

    // Uploaded in parallel (was sequential — each extra photo added its full
    // upload time on top of the last) and tolerant of a single bad image:
    // one corrupt/unsupported photo shouldn't sink the whole request when
    // the other photo(s) are fine. Promise.allSettled preserves the original
    // index order of validDataUrls regardless of completion timing, so a
    // retry (above) is what actually protects photo position — filtering
    // alone only avoids losing order among whichever uploads succeed, not
    // which one specifically failed.
    const validDataUrls = rawImages.filter((u) => typeof u === "string" && u.startsWith("data:"));
    const uploadResults = await Promise.allSettled(validDataUrls.map(uploadWithRetry));
    const images = uploadResults
      .filter((r) => r.status === "fulfilled")
      .map((r) => ({ url: r.value.secure_url, publicId: r.value.public_id }));

    if (!images.length) {
      return Response.json({ error: "At least one valid image is required" }, { status: 400 });
    }

    const uploadMs = Date.now() - uploadStart;

    const analysis = await analyzeProductImages(images.map((i) => i.url), undefined);

    const routeMs = Date.now() - routeStart;
    after(() =>
      saveAiTiming(timingId, {
        source: "discover",
        region: currentRegion(),
        ok: true,
        images: analysis._meta?.imagesAnalyzed || images.length,
        refined: !!analysis._meta?.refinedWithExamples,
        similarCount: analysis._meta?.similarExamplesUsed || 0,
        lightPhotos: !!analysis._meta?.lightPhotos,
        ...dotted("server", { ...(analysis._meta?.timings || {}), uploadMs, routeMs }),
      })
    );

    return Response.json({ ok: true, images, analysis });
  } catch (error) {
    console.error("Public analyze-product error:", error);
    after(() =>
      saveAiTiming(timingId, {
        source: "discover",
        region: currentRegion(),
        ok: false,
        error: String(error.message || error).slice(0, 300),
        images: imageCount,
        "server.routeMs": Date.now() - routeStart,
      })
    );
    return Response.json({ error: "Something went wrong" }, { status: error.status || 500 });
  }
}
