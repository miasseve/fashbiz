import { requireApiKey, handlePreflight } from "@/lib/apiKeyMiddleware";
import { signProductPhotoUpload } from "@/lib/productPhotoUpload";

export async function OPTIONS() {
  return handlePreflight();
}

/**
 * POST /api/public/upload/sign   (x-api-key)
 *
 * Discover's version of /api/upload/sign: lets the app upload capture photos
 * straight to Cloudinary, then send only the photo links to
 * /api/public/analyze-product — instead of sending each photo as text to
 * Discover's server, on to Ree and only then to Cloudinary.
 *
 * Same limits as the dashboard's: image files only, product folder, webp,
 * one hour (see src/lib/productPhotoUpload.js).
 */
export async function POST(req) {
  const unauthorized = requireApiKey(req);
  if (unauthorized) return unauthorized;

  try {
    return Response.json(signProductPhotoUpload(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[public/upload/sign]", error.message);
    return Response.json({ error: "Could not prepare the upload" }, { status: 500 });
  }
}
