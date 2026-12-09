/**
 * Smaller copies of product photos for lists and grids.
 *
 * Photos are stored at up to 1600px. Every list in the app was loading those
 * originals and letting the browser shrink them into a 150-250px box, so a
 * store with 300 items downloaded 300 full-size photos to show 300 thumbnails.
 * Cloudinary can resize on its side and pick a modern format, which is a far
 * smaller download for an identical-looking image.
 *
 * Deliberately a URL transform rather than next/image: next/image needs
 * explicit width/height (or fill + sizes) and changes layout behaviour, which
 * would risk breaking these screens. This is invisible to the layout — same
 * <img> tag, same CSS, just a smaller file.
 *
 * No imports on purpose, so client components can use it too (the similar
 * lightPhotoUrl() in aiPhotoSize.js pulls in the database and is server-only).
 *
 *   c_limit — never upscale, never crop; just cap the long side
 *   q_auto  — Cloudinary picks the quality
 *   f_auto  — WebP/AVIF when the browser supports it
 */

const MARKER = "/image/upload/";

/** Common widths, so call sites don't invent their own. */
export const THUMB = { card: 400, row: 200, detail: 800 };

/**
 * A resized Cloudinary copy of `url`. Anything that isn't a Cloudinary image
 * URL (an external link, a blob: preview, null) is returned untouched.
 *
 * @param {string} url
 * @param {number} width  cap for the long side, default 400
 * @returns {string}
 */
export function thumbUrl(url, width = THUMB.card) {
  if (typeof url !== "string") return url;

  const at = url.indexOf(MARKER);
  if (at < 0 || !/^https:\/\/res\.cloudinary\.com\//.test(url)) return url;

  const transform = `c_limit,w_${width},q_auto,f_auto`;
  const rest = url.slice(at + MARKER.length);
  if (rest.startsWith(`${transform}/`)) return url; // already asked for this size

  return `${url.slice(0, at + MARKER.length)}${transform}/${rest}`;
}
