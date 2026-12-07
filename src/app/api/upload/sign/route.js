import { NextResponse } from "next/server";
import { signProductPhotoUpload } from "@/lib/productPhotoUpload";

/**
 * POST /api/upload/sign
 *
 * A signed permission for the browser to upload a product photo straight to
 * Cloudinary, instead of sending the photo to our server first and our
 * server passing it on. With the server in Mumbai, the old way sent every
 * photo from the store (e.g. Denmark) to Mumbai and then on to Cloudinary;
 * now it goes straight there.
 *
 * What the permission allows (and doesn't) is in src/lib/productPhotoUpload.js
 * — in short: image files only, into the product folder, as webp, for an
 * hour. Open to the same callers as /api/upload (the "try it free" flow
 * uploads without logging in).
 */
export async function POST() {
  try {
    const sig = signProductPhotoUpload();
    return NextResponse.json(
      // folder/format also at the top level for pages loaded before
      // `params` existed (they send only those two and fall back to
      // /api/upload when Cloudinary rejects the signature).
      { ...sig, folder: sig.params.folder, format: sig.params.format },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[upload/sign]", error.message);
    return NextResponse.json({ error: "Could not prepare the upload" }, { status: 500 });
  }
}
