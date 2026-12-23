import crypto from "crypto";

/**
 * Asking Apple, properly, which version of the iPhone app is actually released.
 *
 * Why this exists: the public `itunes.apple.com/lookup` endpoint is a
 * convenience, not a contract. It is cached per region and it lags - 1.0.4
 * went live on 22 Dec and the lookup was still answering "1.0.3" to our
 * server more than thirteen hours later, while answering "1.0.4" to a
 * laptop. It also returns an empty result outright often enough to notice.
 * Every hour of that lag is an hour nobody is told there is a new version,
 * which is the whole point of the feature.
 *
 * App Store Connect is the authoritative source. It needs credentials, so it
 * is allowed to be unavailable: `readReleasedVersion` answers null rather than
 * throwing, and the caller falls back to the lookup.
 *
 * Environment (Vercel → Settings → Environment Variables):
 *   APP_STORE_CONNECT_ISSUER_ID        the key's issuer id
 *   APP_STORE_CONNECT_KEY_IDENTIFIER   the key id
 *   APP_STORE_CONNECT_PRIVATE_KEY      the whole .p8 file, newlines and all
 *
 * The same three names the iOS workflow uses, but give this one its OWN key
 * with the least privilege that works. The CI key can ship builds; nothing
 * reading a version number should be able to.
 */

/** Apple caps the token's life at 20 minutes. Well under it, to allow for clock drift. */
const TOKEN_TTL_SECONDS = 15 * 60;

const API = "https://api.appstoreconnect.apple.com/v1";

/**
 * A version counts as the released one in either vocabulary: `appVersionState`
 * is the current field, `appStoreState` the older one, and which arrives
 * depends on the API version Apple serves us.
 */
const LIVE_STATES = new Set(["READY_FOR_DISTRIBUTION", "READY_FOR_SALE"]);

function credentials() {
  const issuerId = process.env.APP_STORE_CONNECT_ISSUER_ID;
  const keyId = process.env.APP_STORE_CONNECT_KEY_IDENTIFIER;
  const privateKey = process.env.APP_STORE_CONNECT_PRIVATE_KEY;
  if (!issuerId || !keyId || !privateKey) return null;
  return {
    issuerId,
    keyId,
    // Pasting a .p8 into an environment variable usually turns its newlines
    // into the two characters \ and n. Accept both.
    privateKey: privateKey.includes("\\n")
      ? privateKey.replace(/\\n/g, "\n")
      : privateKey,
  };
}

/** True when the three variables are set, so admin can say whether this is on. */
export function appStoreConnectConfigured() {
  return credentials() !== null;
}

const base64url = (input) => Buffer.from(input).toString("base64url");

/**
 * An ES256 JWS, signed with Node's own crypto - no dependency for ~12 lines.
 * `ieee-p1363` is the part worth knowing: JWS wants the raw r||s signature,
 * and Node emits DER unless asked otherwise. Get that wrong and Apple answers
 * 401 with nothing useful in it.
 */
function bearerToken({ issuerId, keyId, privateKey }) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      iss: issuerId,
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
      aud: "appstoreconnect-v1",
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${signature.toString("base64url")}`;
}

/**
 * The version currently on sale, or null if that cannot be established -
 * credentials missing, Apple unreachable, a bad key, anything. Never throws:
 * the caller has a fallback and a shopper must never wait on this.
 *
 * @param {string} appStoreId   the numeric App Store id
 * @param {number} timeoutMs
 * @returns {Promise<{version: string, state: string}|null>}
 */
export async function readReleasedVersion(appStoreId, { timeoutMs = 6000 } = {}) {
  const creds = credentials();
  if (!creds) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const token = bearerToken(creds);
    // No `fields[...]`: Apple 400s on a field its current API version does not
    // know, and the defaults already carry versionString and the state.
    const res = await fetch(
      `${API}/apps/${encodeURIComponent(appStoreId)}/appStoreVersions?limit=50`,
      {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        signal: controller.signal,
        cache: "no-store",
      },
    );
    if (!res.ok) {
      console.error(
        `[app-store-connect] versions request failed: ${res.status} ${res.statusText}`,
      );
      return null;
    }
    const body = await res.json();
    const rows = Array.isArray(body?.data) ? body.data : [];

    for (const row of rows) {
      const attributes = row?.attributes ?? {};
      const state = attributes.appVersionState ?? attributes.appStoreState;
      const version = attributes.versionString;
      if (typeof version === "string" && LIVE_STATES.has(state)) {
        return { version: version.trim(), state };
      }
    }
    // Reached Apple, and it says nothing is on sale. That is an answer, but
    // not one to act on - fall back rather than report "no update".
    return null;
  } catch (error) {
    console.error("[app-store-connect] Could not read the released version:", error.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
