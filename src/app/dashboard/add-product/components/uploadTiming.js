// Browser-side speed measurement for add-product (admin "AI Speed" page).
//
// FirstStep adds each photo batch's upload time here; SecondStep reads the
// totals and sends them with the AI wait time to POST /api/ai/timing.
// Plain module state on purpose: both steps live on the same page, so it
// survives Next → Back, and a full page reload simply starts a fresh count.
// Measurement only — nothing in the upload behaves differently because of it.

let uploadMs = 0;
let resizeMs = 0;
let uploadCount = 0;

/** One photo batch finished uploading (ms from first pick to last photo done). */
export function addUploadBatch(ms, photos) {
  if (Number.isFinite(ms) && ms >= 0) uploadMs += ms;
  if (Number.isFinite(photos) && photos > 0) uploadCount += photos;
}

/** Time spent shrinking one photo in the browser before its upload. */
export function addResize(ms) {
  if (Number.isFinite(ms) && ms >= 0) resizeMs += ms;
}

export function getUploadTiming() {
  return { uploadMs: Math.round(uploadMs), resizeMs: Math.round(resizeMs), uploadCount };
}

/** Start a fresh count — called once a product's timings have been sent. */
export function resetUploadTiming() {
  uploadMs = 0;
  resizeMs = 0;
  uploadCount = 0;
}
