import dbConnect from "@/lib/db";
import cloudinary from "@/lib/cloudinary";
import { requireApiKey, handlePreflight } from "@/lib/apiKeyMiddleware";
import { recordStorePhoto, isOwnCloudinaryUrl } from "@/lib/storePhotoSubmission";

export async function OPTIONS() {
  return handlePreflight();
}

/** Same shape the mobile API accepts, so one photo is checked by one rule. */
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/**
 * Generous next to the mobile API's own 1MB cap (CAPTURE_MAX_IMAGE_BYTES), which
 * still applies first to anything coming from the app. This is the backstop for
 * a direct caller holding the API key.
 */
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

function decodedBytes(base64) {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/**
 * POST /api/public/stores/:id/photo/upload
 *   body: { photo: "data:image/jpeg;base64,...", submittedBy? }
 *
 * The same shop front photograph rule as the sibling `photo` route - first one
 * published, later ones held for the admin - for a caller that sends the
 * photograph itself instead of a link to one already uploaded.
 *
 * Why it is separate rather than a branch of that route: the Discover website
 * calls `photo` and its behaviour had to stay exactly as it was, down to the
 * 202 it answers for a held photograph. Putting the upload beside it instead of
 * inside it makes that plain to read, and leaves one request shape per route.
 *
 * Who calls it: the iOS app, through the mobile API
 * (`/api/mobile/v1/capture/stores/:storeId/photo`), which keeps the app's own
 * request shape and forwards the photo here. That route used to put the photo
 * in Supabase's `storefronts` bucket, which Ree cannot read back - the Discover
 * project is Lovable Cloud and exposes no service key - so photographs taken in
 * the app were invisible to Ree, to the website and to the app itself. The
 * upload never actually ran in production either: it is behind
 * STOREFRONT_UPLOAD_ENABLED, which is off.
 *
 * Answers 201 whether the photograph was published or held. The sibling route's
 * 202 would read as a failure to the live app build, which accepts only
 * 200/201, and the app shows the shopper nothing either way - so a held photo
 * must not look like a lost one.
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

    const photo = typeof body.photo === "string" ? body.photo : "";
    const match = DATA_URL.exec(photo);
    if (!match) {
      return Response.json(
        { error: "`photo` must be a data:image/(jpeg|png|webp);base64 string" },
        { status: 400 },
      );
    }
    if (decodedBytes(match[2]) > MAX_PHOTO_BYTES) {
      return Response.json({ error: "That photo is too large" }, { status: 413 });
    }

    await dbConnect();

    // Converted to webp and given a random name, like every other upload here.
    // Deliberately NOT a name derived from the store id: a fixed name would let
    // one photograph overwrite another in storage, which is the exact problem
    // the review queue exists to prevent.
    let uploaded;
    try {
      uploaded = await cloudinary.v2.uploader.upload(photo, {
        folder: "nm-demo/storefronts",
        format: "webp",
      });
    } catch (uploadError) {
      console.error("Store photo upload to Cloudinary failed:", uploadError);
      return Response.json({ error: "Could not store that photo" }, { status: 502 });
    }

    if (!isOwnCloudinaryUrl(uploaded?.secure_url)) {
      console.error("Store photo upload returned an unexpected url:", uploaded?.secure_url);
      return Response.json({ error: "Could not store that photo" }, { status: 502 });
    }

    const result = await recordStorePhoto({
      storeId: id,
      url: uploaded.secure_url,
      publicId: uploaded.public_id || "",
      submittedBy: body.submittedBy,
    });

    if (!result.ok) {
      return Response.json({ error: "Store not found" }, { status: 404 });
    }

    return Response.json(
      {
        ok: true,
        status: result.status,
        // The app ignores the body, but a person calling this by hand should be
        // able to see where the photo went.
        storefront: result.status === "published" ? uploaded.secure_url : null,
        ...(result.status === "pending" ? { pendingId: result.pendingId } : {}),
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("Store photo upload error:", error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
