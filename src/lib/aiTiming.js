import mongoose from "mongoose";
import dbConnect from "@/lib/db";
import AiTiming from "@/models/AiTiming";

// Helpers for the add-product speed measurements (admin "AI Speed" page).
// Nothing here may ever break or slow down an upload: every write is
// best-effort, and the routes call it from next/server `after()`, i.e. once
// the response has already gone to the store.

/** A fresh id the route hands to the browser so client timings join the same row. */
export function newTimingId() {
  return new mongoose.Types.ObjectId();
}

/** Vercel region running this code ("iad1", "bom1", …) — null locally. */
export function currentRegion() {
  return process.env.VERCEL_REGION || null;
}

/**
 * Upserts fields onto one timing row. Order-independent on purpose: the
 * server's write (after the response) and the browser's write (after the
 * form fills) can land in either order and end up in the same document.
 */
export async function saveAiTiming(id, fields) {
  try {
    await dbConnect();
    await AiTiming.updateOne({ _id: id }, { $set: fields }, { upsert: true, runValidators: false });
  } catch (error) {
    console.error("[ai-timing] could not save timing:", error.message);
  }
}

/** Flattens { server: { a: 1 } } into { "server.a": 1 } so $set never wipes the sibling group. */
export function dotted(prefix, obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) out[`${prefix}.${k}`] = v;
  }
  return out;
}

/** Keeps a browser-reported duration sane: a whole number of ms within 0..10 min, else dropped. */
export function cleanMs(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 10 * 60 * 1000) return undefined;
  return Math.round(n);
}
