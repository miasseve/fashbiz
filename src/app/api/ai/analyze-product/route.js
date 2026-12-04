import { NextResponse, after } from "next/server";
import { auth } from "@/auth";
import { analyzeProductImages } from "@/lib/aiProductAnalysis";
import { newTimingId, currentRegion, saveAiTiming, dotted } from "@/lib/aiTiming";

/**
 * POST /api/ai/analyze-product
 * Thin route wrapper — the actual vision/normalization pipeline lives in
 * analyzeProductImages() so the public Discover-facing endpoint can reuse
 * the exact same logic without duplicating it.
 */
export async function POST(req) {
  const routeStart = Date.now();
  // Joins the browser's timings (POST /api/ai/timing) to this run's row.
  const timingId = newTimingId();
  let session = null;
  let imageCount = 0;

  try {
    // auth() is optional — demo/try mode works without a session.
    try {
      session = await auth();
    } catch {
      // Unauthenticated request — continue without session
    }

    const { imageUrl, imageUrls, storeId } = await req.json();
    const urls = Array.isArray(imageUrls) && imageUrls.length > 0 ? imageUrls : imageUrl ? [imageUrl] : [];
    imageCount = urls.length;

    // `storeId` comes from the request body and is caller-controlled, so it is
    // NOT usable for reading a store's own data (SECURITY-ISSUES.md #1). It
    // keeps its existing meaning here — it drives the similarity search, and
    // changing that is a separate fix.
    //
    // The owner for the store-collection lookup is taken from the SESSION
    // only. No session -> no collections -> storeCollection: null, which is
    // exactly how guest and try-free uploads already behave.
    const ownerUserId = session?.user?.id;

    const result = await analyzeProductImages(urls, storeId, { ownerUserId });

    const t = result._meta?.timings || {};
    const routeMs = Date.now() - routeStart;
    console.log(
      `[ai-timing] ${session ? "dashboard" : "try"} region=${currentRegion()} images=${result._meta?.imagesAnalyzed} ` +
        `route=${routeMs}ms vision=${t.visionMs}ms similar=${t.similarMs}ms refine=${t.refineMs}ms ` +
        `collections=${t.collectionsMs}ms db=${t.dbMs}ms fabrics=${t.fabricsMs}ms`
    );
    after(() =>
      saveAiTiming(timingId, {
        source: session ? "dashboard" : "try",
        region: currentRegion(),
        userId: session?.user?.id || null,
        ok: true,
        images: result._meta?.imagesAnalyzed || imageCount,
        refined: !!result._meta?.refinedWithExamples,
        similarCount: result._meta?.similarExamplesUsed || 0,
        ...dotted("server", { ...t, routeMs }),
      })
    );

    return NextResponse.json(
      {
        message: "Product analyzed successfully",
        ...result,
        _meta: { ...result._meta, timingId: String(timingId) },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("AI analyze-product error:", error);
    after(() =>
      saveAiTiming(timingId, {
        source: session ? "dashboard" : "try",
        region: currentRegion(),
        userId: session?.user?.id || null,
        ok: false,
        error: String(error.message || error).slice(0, 300),
        images: imageCount,
        "server.routeMs": Date.now() - routeStart,
      })
    );
    return NextResponse.json(
      { errorMessage: error.message, _meta: { timingId: String(timingId) } },
      { status: error.status || 500 }
    );
  }
}
