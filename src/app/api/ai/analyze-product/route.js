import { NextResponse, after } from "next/server";
import { auth } from "@/auth";
import { analyzeProductImages } from "@/lib/aiProductAnalysis";
import { newTimingId, currentRegion, saveAiTiming, dotted } from "@/lib/aiTiming";

/**
 * POST /api/ai/analyze-product
 * Thin route wrapper — the actual vision/normalization pipeline lives in
 * analyzeProductImages() so the public Discover-facing endpoint can reuse
 * the exact same logic without duplicating it.
 *
 * Two answer shapes:
 *  - default: one JSON body, exactly as before (try-free flow, anything else).
 *  - body `stream: true` (the dashboard's add-product): newline-delimited JSON,
 *    one line per step as it happens so the loading screen can say what the
 *    AI is doing, then the result:
 *        {"phase":"reading"}
 *        {"phase":"similar"}
 *        {"done":true,"status":200,"data":{...same body as the JSON answer...}}
 *    An error arrives as the last line with its status instead:
 *        {"done":true,"status":500,"data":{"errorMessage":"...","_meta":{...}}}
 */
export async function POST(req) {
  const routeStart = Date.now();
  // Joins the browser's timings (POST /api/ai/timing) to this run's row.
  const timingId = newTimingId();

  // auth() is optional — demo/try mode works without a session.
  let session = null;
  try {
    session = await auth();
  } catch {
    // Unauthenticated request — continue without session
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ errorMessage: "Invalid request body" }, { status: 400 });
  }
  const { imageUrl, imageUrls, storeId, stream } = body || {};
  const urls = Array.isArray(imageUrls) && imageUrls.length > 0 ? imageUrls : imageUrl ? [imageUrl] : [];

  // Runs the analysis and returns { status, data } — the same body either way.
  const run = async (onPhase) => {
    try {
      // `storeId` comes from the request body and is caller-controlled, so it is
      // NOT usable for reading a store's own data (SECURITY-ISSUES.md #1). It
      // keeps its existing meaning here — it drives the similarity search, and
      // changing that is a separate fix.
      //
      // The owner for the store-collection lookup is taken from the SESSION
      // only. No session -> no collections -> storeCollection: null, which is
      // exactly how guest and try-free uploads already behave.
      const ownerUserId = session?.user?.id;

      const result = await analyzeProductImages(urls, storeId, { ownerUserId, onPhase });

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
          images: result._meta?.imagesAnalyzed || urls.length,
          refined: !!result._meta?.refinedWithExamples,
          similarCount: result._meta?.similarExamplesUsed || 0,
          lightPhotos: !!result._meta?.lightPhotos,
          ...dotted("server", { ...t, routeMs }),
        })
      );

      return {
        status: 200,
        data: {
          message: "Product analyzed successfully",
          ...result,
          _meta: { ...result._meta, timingId: String(timingId) },
        },
      };
    } catch (error) {
      console.error("AI analyze-product error:", error);
      after(() =>
        saveAiTiming(timingId, {
          source: session ? "dashboard" : "try",
          region: currentRegion(),
          userId: session?.user?.id || null,
          ok: false,
          error: String(error.message || error).slice(0, 300),
          images: urls.length,
          "server.routeMs": Date.now() - routeStart,
        })
      );
      return {
        status: error.status || 500,
        data: { errorMessage: error.message, _meta: { timingId: String(timingId) } },
      };
    }
  };

  if (!stream) {
    const { status, data } = await run();
    return NextResponse.json(data, { status });
  }

  const encoder = new TextEncoder();
  const body$ = new ReadableStream({
    async start(controller) {
      const send = (obj) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
        } catch {
          // the browser went away (e.g. the store changed photos) — keep going
          // so the timing row is still written
        }
      };
      const { status, data } = await run((name) => send({ phase: name }));
      send({ done: true, status, data });
      try {
        controller.close();
      } catch {
        // already closed by a disconnect
      }
    },
  });

  return new Response(body$, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
