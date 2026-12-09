import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { analyzeProductImages } from "@/lib/aiProductAnalysis";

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
  // NOTE: `storeId` is deliberately NOT read from the body. It used to be, and
  // nothing checked it belonged to the caller, so passing another store's id
  // used that competitor's approved listings as the style reference for your
  // own (SECURITY-ISSUES.md #1). It is taken from the session below instead.
  const { imageUrl, imageUrls, stream } = body || {};
  const urls = Array.isArray(imageUrls) && imageUrls.length > 0 ? imageUrls : imageUrl ? [imageUrl] : [];

  // Runs the analysis and returns { status, data } — the same body either way.
  const run = async (onPhase) => {
    try {
      // Both the similarity search and the store-collection lookup are keyed
      // off the SESSION user, never off anything the caller sent.
      //
      // No behaviour change for real users: the dashboard already sent its own
      // session id (SecondStep.jsx -> `storeId: user.id`), and the try-free
      // flow sends no storeId at all. A missing id means "no store-specific
      // similarity search", which is exactly how guest uploads already behave.
      const ownerUserId = session?.user?.id;
      const storeId = ownerUserId;

      const result = await analyzeProductImages(urls, storeId, { ownerUserId, onPhase });

      return {
        status: 200,
        data: { message: "Product analyzed successfully", ...result },
      };
    } catch (error) {
      console.error("AI analyze-product error:", error);
      return {
        status: error.status || 500,
        data: { errorMessage: error.message },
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
          // the browser went away (e.g. the store changed photos)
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
