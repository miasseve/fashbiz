import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { auth } from "@/auth";
import { saveAiTiming, dotted, cleanMs } from "@/lib/aiTiming";

/**
 * POST /api/ai/timing   body: { id, client: { uploadMs, resizeMs, uploadCount, aiWaitMs, priceMs, fallback, early, headStartMs } }
 *
 * The store's browser reports what it measured on its side of an add-product
 * (photo upload, waiting for the AI) for the admin "AI Speed" page. `id` is
 * the timingId analyze-product returned, so both halves land on one row.
 *
 * Signed-in users only, and only the `client.*` fields can be written —
 * every value is clamped, so this can't be used to inject anything else.
 */
export async function POST(req) {
  const session = await auth().catch(() => null);
  if (!session?.user?.id) return NextResponse.json({ ok: false }, { status: 401 });

  try {
    const { id, client } = await req.json();
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const count = Number(client?.uploadCount);
    const fields = dotted("client", {
      uploadMs: cleanMs(client?.uploadMs),
      resizeMs: cleanMs(client?.resizeMs),
      uploadCount: Number.isInteger(count) && count >= 0 && count <= 20 ? count : undefined,
      aiWaitMs: cleanMs(client?.aiWaitMs),
      priceMs: cleanMs(client?.priceMs),
      fallback: typeof client?.fallback === "boolean" ? client.fallback : undefined,
      early: typeof client?.early === "boolean" ? client.early : undefined,
      headStartMs: cleanMs(client?.headStartMs),
    });

    if (Object.keys(fields).length > 0) {
      await saveAiTiming(new mongoose.Types.ObjectId(id), fields);
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
}
