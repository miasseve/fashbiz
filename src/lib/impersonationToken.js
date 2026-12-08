import crypto from "crypto";

// Admin-only "Log in as this store" (impersonation).
//
// An admin in /admin clicks "Log in as store"; a server action
// (src/actions/impersonationActions.js) checks the admin's own session and
// then mints one of these tokens. The token stands in for the password in
// NextAuth's authorize() (src/auth.config.js), so we can open a real store
// session WITHOUT ever needing or exposing the store's password — passwords
// are bcrypt-hashed and can't be read back anyway.
//
// Security: the token is signed with AUTH_SECRET (never sent to the browser),
// so only our own admin-gated server action can produce a valid one. A forged
// or altered token fails the signature check. Tokens live ~2 minutes — long
// enough for the sign-in round trip, too short to be useful if leaked.
//
// Payload:
//   sub    = the user id to log in AS
//   by     = the real admin's id (null when switching back to the admin)
//   byName = the real admin's name, just for the "Viewing as …" banner
//
// Format: base64url(JSON) + "." + base64url(HMAC-SHA256), same as the
// Discover token in src/lib/discoverSession.js.

// Master switch. Set to false (or comment out the button/banner) to turn the
// whole feature off without removing the code — admin stays normal admin.
export const IMPERSONATION_ENABLED = true;

const TTL_MS = 2 * 60 * 1000; // 2 minutes

function key() {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not configured");
  // Derived key so this token can never be confused with a NextAuth session
  // cookie or a Discover token.
  return crypto.createHmac("sha256", secret).update("impersonation-v1").digest();
}

function sign(payload) {
  return crypto.createHmac("sha256", key()).update(payload).digest("base64url");
}

/** @returns {string} token valid for ~2 minutes */
export function signImpersonationToken({ sub, by = null, byName = null }) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: String(sub),
      by: by ? String(by) : null,
      byName: byName || null,
      exp: Date.now() + TTL_MS,
    })
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** @returns {{ sub: string, by: string|null, byName: string|null } | null} null when missing, forged or expired */
export function verifyImpersonationToken(token) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;

  try {
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;

    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data?.sub || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return { sub: String(data.sub), by: data.by ? String(data.by) : null, byName: data.byName || null };
  } catch {
    return null;
  }
}
