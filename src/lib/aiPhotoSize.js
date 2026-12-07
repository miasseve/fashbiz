import dbConnect from "@/lib/db";
import SiteSetting from "@/models/SiteSetting";

/**
 * "Light photos" for the AI (speed fix 6).
 *
 * The AI fetches each product photo from Cloudinary itself. Photos are stored
 * at up to 1600px, but for its detailed look the AI shrinks every photo to fit
 * 768px on the short side / 2048px on the long side — so for a normal portrait
 * phone photo it only ever uses about 768x1024. Asking Cloudinary for a
 * 1024px copy should give the AI the same picture with less to download.
 *
 * Turned ON in code (LIGHT_PHOTOS_ON below). It used to be an admin switch on
 * the AI Speed page (a SiteSetting); that page has been removed.
 *
 * Only the URL the AI is given changes. The stored photos, the product and
 * what the shop shows are untouched.
 */

export const LIGHT_PHOTO_TRANSFORM = "c_limit,w_1024,h_1024,q_auto";
const SETTING_KEY = "ai.lightPhotos";

/** The 1024px Cloudinary copy of a photo URL; any other URL is returned as is. */
export function lightPhotoUrl(url) {
  if (typeof url !== "string") return url;
  const marker = "/image/upload/";
  const at = url.indexOf(marker);
  if (!/^https:\/\/res\.cloudinary\.com\//.test(url) || at < 0) return url;
  const rest = url.slice(at + marker.length);
  if (rest.startsWith(`${LIGHT_PHOTO_TRANSFORM}/`)) return url; // already light
  return `${url.slice(0, at + marker.length)}${LIGHT_PHOTO_TRANSFORM}/${rest}`;
}

// ON for everyone since Dec 2026. The admin switch lived on the AI Speed page,
// which was removed, so the choice is made here in code now. Set to false to
// go back to full-size photos (one redeploy). While this is true the
// database setting below is not read at all.
const LIGHT_PHOTOS_ON = true;

// Read at most once a minute per server: the switch is flipped rarely, and
// every database round trip counts on the upload path.
const CACHE_MS = 60 * 1000;
let cached = null; // { at, on }

/** Whether light photos are used. Never throws — any problem means "off". */
export async function isLightPhotosOn() {
  if (LIGHT_PHOTOS_ON) return true;
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.on;
  try {
    await dbConnect();
    const row = await SiteSetting.findOne({ key: SETTING_KEY }).select("value").lean();
    cached = { at: Date.now(), on: row?.value === "on" };
  } catch (error) {
    console.error("[ai-photo-size] Could not read the switch, using full photos:", error.message);
    cached = { at: Date.now(), on: false };
  }
  return cached.on;
}

/** Flips the switch (admin only — the caller checks). Takes effect within a minute everywhere. */
export async function setLightPhotos(on) {
  await dbConnect();
  await SiteSetting.findOneAndUpdate(
    { key: SETTING_KEY },
    { $set: { value: on ? "on" : "off" } },
    { upsert: true }
  );
  cached = { at: Date.now(), on: !!on };
  return cached.on;
}
