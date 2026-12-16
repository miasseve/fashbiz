import dbConnect from "@/lib/db";
import { requireApiKey, handlePreflight } from "@/lib/apiKeyMiddleware";
import { recordStorePhoto, isOwnCloudinaryUrl } from "@/lib/storePhotoSubmission";

export async function OPTIONS() {
  return handlePreflight();
}

/**
 * POST /api/public/stores/:id/photo   body: { url, publicId?, submittedBy? }
 *
 * A shop front photograph taken in the Discover app. The photo is already in
 * Ree's Cloudinary by the time it gets here - the app uploads it with the
 * signed permission from /api/public/upload/sign - so this only records it.
 *
 * The rule, as the client asked for it: the first photograph a shop gets goes
 * live immediately, and every later one waits for her to accept or delete it.
 * Nothing replaces an existing picture on its own. That rule now lives in
 * `lib/storePhotoSubmission.js`, because the iOS app needs the same one; the
 * request shape, the url check and the status codes here are unchanged.
 *
 * This replaces writing to Supabase's `store_photos`, which was keyed by store
 * id and upserted, so a second photograph of the same shop silently replaced
 * the first - with no history and nobody told. It is also why a photograph of
 * Decades, Nørrebrogade 27 ended up on Decades, Larsbjørnsstræde 16: the app
 * submitted a shop, Ree matched it on name alone, and the picture followed the
 * wrong id. That match now compares addresses too.
 *
 * The iOS app cannot use this route: it sends the photograph itself, not a
 * link to one already uploaded. See `photo/upload` for that.
 */
export async function POST(req, { params }) {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;

  try {
    const { id } = await params;

    let body = {};
    try {
      body = await req.json();
    } catch {
      return Response.json({ error: "Expected a JSON body" }, { status: 400 });
    }

    if (!isOwnCloudinaryUrl(body.url)) {
      return Response.json({ error: "A Cloudinary https url is required" }, { status: 400 });
    }

    await dbConnect();

    const result = await recordStorePhoto({
      storeId: id,
      url: body.url,
      publicId: body.publicId,
      submittedBy: body.submittedBy,
    });

    if (!result.ok) {
      return Response.json({ error: "Store not found" }, { status: 404 });
    }

    if (result.status === "published") {
      return Response.json({ ok: true, status: "published" }, { status: 201 });
    }

    return Response.json(
      { ok: true, status: "pending", pendingId: result.pendingId },
      { status: 202 },
    );
  } catch (error) {
    console.error("Store photo submission error:", error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
