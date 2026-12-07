"use client";

/**
 * Uploads a product photo straight from the browser to Cloudinary.
 *
 * Before, every photo went browser → our server → Cloudinary. Our server only
 * passed it on (folder nm-demo, as webp), and since the server moved to
 * Mumbai that meant a store in Denmark sent each photo to India and back out
 * again. Now our server only hands out a small signed permission
 * (/api/upload/sign) and the photo goes directly to Cloudinary.
 *
 * Same result as /api/upload: same folder, same webp format, same
 * { url, publicId }. If the direct upload fails for any reason other than a
 * slow connection, the photo is sent the old way instead, so this can never
 * leave a store unable to upload.
 */

// Cloudinary accepts a signature for 1 hour; reuse one for 45 minutes so only
// the first photo of a session waits for it (and FirstStep fetches it early).
const SIGNATURE_TTL_MS = 45 * 60 * 1000;
let signaturePromise = null;
let signatureAt = 0;

function getSignature() {
  if (signaturePromise && Date.now() - signatureAt < SIGNATURE_TTL_MS) return signaturePromise;
  signatureAt = Date.now();
  signaturePromise = fetch("/api/upload/sign", { method: "POST" })
    .then((res) => {
      if (!res.ok) throw new Error(`sign ${res.status}`);
      return res.json();
    })
    .catch((error) => {
      signaturePromise = null; // try again next time
      throw error;
    });
  return signaturePromise;
}

/** Fetches the upload permission ahead of time (e.g. when the photo step opens). */
export function prepareDirectUpload() {
  getSignature().catch(() => {});
}

class UploadTimeout extends Error {
  constructor() {
    super("Upload timed out. Please check your connection and try again.");
    this.code = "ECONNABORTED"; // same code axios uses, so existing messages apply
  }
}

async function uploadDirect(file, timeoutMs) {
  const sig = await getSignature();
  const form = new FormData();
  form.append("file", file);
  form.append("api_key", sig.apiKey);
  form.append("timestamp", String(sig.timestamp));
  form.append("signature", sig.signature);
  // Exactly the settings the permission was signed for (folder, format,
  // allowed file types) — Cloudinary rejects the upload if any differ.
  for (const [key, value] of Object.entries(sig.params || { folder: sig.folder, format: sig.format })) {
    form.append(key, String(value));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(sig.cloudName)}/image/upload`,
      { method: "POST", body: form, signal: controller.signal }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.secure_url) {
      // A rejected signature (e.g. a laptop that slept past the hour) gets a
      // fresh one next time.
      if (res.status === 401 || res.status === 403) signaturePromise = null;
      throw new Error(data?.error?.message || `Cloudinary ${res.status}`);
    }
    return { url: data.secure_url, publicId: data.public_id };
  } catch (error) {
    if (error.name === "AbortError") throw new UploadTimeout();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function uploadViaServer(file, timeoutMs) {
  const form = new FormData();
  form.append("file", file);
  form.append("isProfileImage", "false");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("/api/upload", { method: "POST", body: form, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) throw new Error(data?.error || "Failed to upload image.");
    return { url: data.url, publicId: data.publicId };
  } catch (error) {
    if (error.name === "AbortError") throw new UploadTimeout();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** @returns {Promise<{ url: string, publicId: string }>} */
export async function uploadProductPhoto(file, { timeoutMs = 60000 } = {}) {
  try {
    return await uploadDirect(file, timeoutMs);
  } catch (error) {
    // A slow connection would just be slow the old way too — don't make the
    // store wait twice. Anything else (blocked request, signature problem):
    // send it the old way.
    if (error.code === "ECONNABORTED") throw error;
    console.warn("[upload] Direct upload failed, using the server instead:", error.message);
    return uploadViaServer(file, timeoutMs);
  }
}
