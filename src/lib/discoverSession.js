import crypto from "crypto";

// A small signed token Ree hands to Discover at login (see
// /api/public/auth/exchange). Discover sends it back on store-only actions
// (e.g. "mark as sold") so Ree can trust WHO is asking.
//
// Why it exists: the x-api-key only proves the request comes from Discover's
// server, not which user is behind it. The user id alone can't be trusted
// either — every product exposes its owner's id publicly as `store_id`.
//
// Signed with AUTH_SECRET (already set for NextAuth), so no new env var.
// Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256).

const TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function key() {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not configured");
  // Derived key, so this token can never be confused with a NextAuth one.
  return crypto.createHmac("sha256", secret).update("discover-session-v1").digest();
}

function sign(payload) {
  return crypto.createHmac("sha256", key()).update(payload).digest("base64url");
}

/** @returns {string} token for this user, valid for 30 days */
export function signDiscoverToken({ uid, role }) {
  const payload = Buffer.from(
    JSON.stringify({ uid: String(uid), role: role || null, exp: Date.now() + TTL_MS })
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/**
 * The token Discover sent on a store-only request: an `Authorization: Bearer`
 * header (used on GET, which has no body) or `token` in the JSON body (how
 * "mark as sold" has always sent it).
 * @returns {{ uid: string, role: string|null } | null}
 */
export function discoverSessionFrom(req, body) {
  const header = req.headers.get("authorization") || "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : null;
  return verifyDiscoverToken(bearer || body?.token);
}

/** @returns {{ uid: string, role: string|null } | null}  null when missing, forged or expired */
export function verifyDiscoverToken(token) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;

  try {
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;

    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data?.uid || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return { uid: String(data.uid), role: data.role || null };
  } catch {
    return null;
  }
}
