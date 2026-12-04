"use client";
import { useEffect, useState } from "react";

/**
 * What the submit button says while a product is being saved.
 *
 * Saving is one server call (save + create on Shopify + place it in its
 * category), so the browser can't see the real steps. Instead, the text moves
 * on as time passes, in the same order those steps really happen, so a slow
 * save no longer looks stuck behind a silent spinner.
 */
// Kept short on purpose: no longer than "Submit Product Info", so the button
// never grows or gets cut off on a phone.
export const SAVE_STEPS_SHOP = [
  { at: 0, text: "Saving product…" },
  { at: 2500, text: "Adding to shop…" },
  { at: 7000, text: "Uploading photos…" },
  { at: 14000, text: "Almost done…" },
];

// Demo stores, Brand Collect and guest ("try it free") products are not sent
// to the store's Shopify.
export const SAVE_STEPS_NO_SHOP = [
  { at: 0, text: "Saving product…" },
  { at: 4000, text: "Almost done…" },
];

export const SAVE_FINISHING_TEXT = "Finishing up…";

/** The step text for `active`, moving on with time. "" when not active. */
export function useSaveText(active, steps = SAVE_STEPS_SHOP) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
    if (!active) return undefined;
    const timers = steps
      .map((step, i) => (i === 0 ? null : setTimeout(() => setIndex(i), step.at)))
      .filter(Boolean);
    return () => timers.forEach(clearTimeout);
  }, [active, steps]);

  return active ? steps[Math.min(index, steps.length - 1)].text : "";
}
