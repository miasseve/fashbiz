import cloudinary from "@/lib/cloudinary";
import { NextResponse } from "next/server";

// Exactly what /api/upload asks Cloudinary for, so a photo uploaded directly
// lands in the same folder, in the same format, with the same kind of URL.
const UPLOAD_PARAMS = { folder: "nm-demo", format: "webp" };

/**
 * POST /api/upload/sign
 *
 * A signed permission for the browser to upload ONE kind of photo straight to
 * Cloudinary (folder nm-demo, saved as webp), instead of sending the photo to
 * our server first and our server passing it on. With the server in Mumbai,
 * the old way sent every photo from the store (e.g. Denmark) to Mumbai and
 * then on to Cloudinary; now it goes straight there.
 *
 * Only the signature leaves the server — never the API secret. Cloudinary
 * accepts a signature for an hour after its timestamp, and only for these
 * exact parameters (folder + format), so it can't be used to write anything
 * else. Open to the same callers as /api/upload (the "try it free" flow
 * uploads without logging in).
 */
export async function POST() {
  try {
    const { cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret } =
      cloudinary.v2.config();
    if (!cloudName || !apiKey || !apiSecret) {
      return NextResponse.json({ error: "Uploads are not configured" }, { status: 500 });
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const signature = cloudinary.v2.utils.api_sign_request(
      { ...UPLOAD_PARAMS, timestamp },
      apiSecret
    );

    return NextResponse.json(
      { cloudName, apiKey, timestamp, signature, ...UPLOAD_PARAMS },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[upload/sign]", error.message);
    return NextResponse.json({ error: "Could not prepare the upload" }, { status: 500 });
  }
}
