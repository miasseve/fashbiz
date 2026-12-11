// Shared between the admin CSV bulk-importer and the public "add a store"
// endpoint, so both use the exact same duplicate-detection rules.

import crypto from "crypto";

// Loose match: ignore case, punctuation and extra whitespace so
// "H&M" / "H & M." / "h and m " are treated as the same store name.
export function normalizeName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Street addresses, compared the same loose way as names but keeping
// non-ASCII letters, so "Nørrebrogade 27" survives intact.
export function normalizeAddress(address) {
  return String(address || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * True only when two stores give addresses that positively disagree.
 *
 * Why this exists: matching a submitted store on NAME alone put a photograph
 * of Decades, Nørrebrogade 27 onto Decades, Larsbjørnsstræde 16 — a different
 * shop kilometres away. Someone photographed one, the name matched the other,
 * and the picture was filed against it. Chains and repeat names make that the
 * normal case, not a freak one.
 *
 * Deliberately conservative: it answers "do we have positive evidence these
 * are different premises", not "are these the same shop". An address missing
 * on either side cannot contradict anything, so it still matches and nothing
 * that worked before stops working. One address being a longer form of the
 * other ("Godthåbsvej 57" / "Godthåbsvej 57, stue tv") is the same place.
 */
export function addressesConflict(existingAddress, submittedAddress) {
  const a = normalizeAddress(existingAddress);
  const b = normalizeAddress(submittedAddress);
  if (!a || !b) return false;
  if (a === b) return false;
  if (a.startsWith(b) || b.startsWith(a)) return false;
  return true;
}

// A "store" created without real login info (CSV import, a Discover user
// submitting a boutique that isn't listed yet, or an admin Add Store with
// the email left blank) is stubbed with an email on this internal-only
// domain instead of a real one — nobody has the password either. This is
// the single marker used everywhere to recognize that stub, including by
// registerUser() to "claim" it (take it over in place) instead of creating
// a duplicate account when the real owner signs up for real.
const UNCLAIMED_EMAIL_DOMAIN = "ree-unclaimed.internal";

export function makeUnclaimedEmail() {
  return `unverified-${crypto.randomUUID()}@${UNCLAIMED_EMAIL_DOMAIN}`;
}

export function isUnclaimedEmail(email) {
  return typeof email === "string" && email.toLowerCase().endsWith(`@${UNCLAIMED_EMAIL_DOMAIN}`);
}
