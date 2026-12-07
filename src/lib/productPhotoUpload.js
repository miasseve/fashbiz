import cloudinary from "@/lib/cloudinary";

/**
 * Direct-to-Cloudinary product photo uploads (the browser/app uploads the
 * photo itself instead of sending it through our server).
 *
 * The permission ("signature") is only valid for exactly these settings:
 *  - folder nm-demo, saved as webp — same as /api/upload, so the result is
 *    identical to a photo uploaded the old way
 *  - images only, stored as webp (allowed_formats) — nothing else can be
 *    stored with it, on any Cloudinary upload endpoint
 * Cloudinary accepts it for 1 hour after `timestamp`. It can't overwrite or
 * delete existing photos (no public_id/overwrite in it). The API secret never
 * leaves the server.
 */
// allowed_formats MUST be just "webp". Tested against Cloudinary:
//  - photos are converted to webp first, then checked — so jpg/png pass;
//  - listing the input types ("jpg,png,…") instead makes Cloudinary SKIP the
//    webp conversion (files stay jpg);
//  - without allowed_formats at all, the same signature also works on
//    Cloudinary's "raw" upload endpoint and could store any file (e.g. an
//    HTML page) in our account. "webp" blocks that.
export const PRODUCT_UPLOAD_PARAMS = {
  folder: "nm-demo",
  format: "webp",
  allowed_formats: "webp",
};

/** @returns {{ cloudName, apiKey, timestamp, signature, params }} */
export function signProductPhotoUpload() {
  const { cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret } = cloudinary.v2.config();
  if (!cloudName || !apiKey || !apiSecret) throw new Error("Uploads are not configured");

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = cloudinary.v2.utils.api_sign_request(
    { ...PRODUCT_UPLOAD_PARAMS, timestamp },
    apiSecret
  );
  return { cloudName, apiKey, timestamp, signature, params: { ...PRODUCT_UPLOAD_PARAMS } };
}

/**
 * True only for a photo that really lives in OUR Cloudinary product folder —
 * so a caller can't hand the AI (or a product) a picture from anywhere else.
 */
export function isOwnProductPhoto(photo) {
  if (!photo || typeof photo.url !== "string" || typeof photo.publicId !== "string") return false;
  const cloudName = cloudinary.v2.config().cloud_name;
  if (!cloudName) return false;
  const { url, publicId } = photo;
  return (
    url.startsWith(`https://res.cloudinary.com/${cloudName}/image/upload/`) &&
    publicId.startsWith(`${PRODUCT_UPLOAD_PARAMS.folder}/`) &&
    /^[\w\-/]+$/.test(publicId) &&
    url.includes(`/${publicId}.`)
  );
}
