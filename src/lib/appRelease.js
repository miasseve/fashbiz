import dbConnect from "@/lib/db";
import SiteSetting from "@/models/SiteSetting";

/**
 * What version of the iOS app is current, so the app itself can tell a
 * shopper to update.
 *
 * Why this exists: iOS has no mechanism for telling people to update. Android
 * has one (Google's In-App Updates API); Apple has nothing equivalent, so the
 * app has to ask and prompt on its own. Until this, every release meant
 * telling the client, who told the shops, who told nobody - and anyone with
 * automatic updates off simply stayed on an old build forever.
 *
 * Where "current" comes from, in order:
 *
 *  1. The admin override, if one is set. Exact and immediate.
 *  2. Apple's own lookup for the bundle id. This is the point of the whole
 *     thing: the moment Apple approves a release, the live version changes
 *     here by itself, and the app starts prompting with no release step, no
 *     admin visit and nobody to remind. Apple's CDN can lag a few hours after
 *     approval, which is what the override is for.
 *
 * Separately, `minimum` blocks old builds outright. It is empty unless an
 * admin sets it, so nobody is ever locked out by accident - see the admin
 * Settings page.
 */

export const IOS_BUNDLE_ID = "com.lestores.app";

/** leStores on the App Store, by Mia Sevestre. */
export const IOS_APP_STORE_ID = "6833872302";

/** No country in the path: the App Store sends each shopper to their own. */
export const IOS_STORE_URL = `https://apps.apple.com/app/id${IOS_APP_STORE_ID}`;

const LATEST_OVERRIDE_KEY = "ios.latestVersionOverride";
const MINIMUM_KEY = "ios.minimumVersion";

/** Marketing versions only ("1.0.3"), which is what the App Store reports. */
const VERSION_PATTERN = /^\d{1,4}(\.\d{1,4}){0,3}$/;

export function isValidVersion(value) {
  return typeof value === "string" && VERSION_PATTERN.test(value.trim());
}

/**
 * Compares two marketing versions segment by segment, as numbers - so 1.0.10
 * is correctly newer than 1.0.9, which a string comparison gets wrong. A
 * missing segment counts as zero, so "1.1" equals "1.1.0".
 *
 * @returns {number} negative if a < b, 0 if equal, positive if a > b
 */
export function compareVersions(a, b) {
  const parse = (v) =>
    String(v ?? "")
      .trim()
      .split(".")
      .map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

// Apple is asked at most twice an hour per server. The answer changes a few
// times a year, and this sits on the app's launch path - a slow or unreachable
// Apple must never be something a shopper waits for.
const LOOKUP_CACHE_MS = 30 * 60 * 1000;
const LOOKUP_TIMEOUT_MS = 4000;
let lookupCache = null; // { at, version }

/**
 * The live App Store version, or null if Apple cannot be reached or does not
 * recognise the bundle id (which is also the honest answer before the first
 * release). Never throws.
 */
export async function readAppStoreVersion({ force = false } = {}) {
  if (!force && lookupCache && Date.now() - lookupCache.at < LOOKUP_CACHE_MS) {
    return lookupCache.version;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(IOS_BUNDLE_ID)}`,
      {
        headers: { accept: "application/json" },
        signal: controller.signal,
        // Next caches fetches in its Data Cache unless told not to, and it
        // froze Apple's answer: 1.0.4 went live on the App Store and this kept
        // reporting 1.0.3 for hours, so nobody was offered the update - the
        // feature silently failing in the one situation it exists for. The
        // half-hour cache above is deliberate and is the only one wanted here.
        cache: "no-store",
      },
    );
    if (!res.ok) throw new Error(`lookup returned ${res.status}`);
    const body = await res.json();
    const version = body?.results?.[0]?.version;
    const value = isValidVersion(version) ? version.trim() : null;
    lookupCache = { at: Date.now(), version: value };
    return value;
  } catch (error) {
    // Keep whatever was last known rather than falling back to "no update":
    // a blip at Apple should not silently stop the prompt.
    if (lookupCache) return lookupCache.version;
    console.error("[app-release] Could not read the App Store version:", error.message);
    lookupCache = { at: Date.now(), version: null };
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The two admin-set values. Never throws; a failure reads as "none set". */
async function readSettings() {
  try {
    await dbConnect();
    const rows = await SiteSetting.find({
      key: { $in: [LATEST_OVERRIDE_KEY, MINIMUM_KEY] },
    })
      .select("key value")
      .lean();
    const byKey = Object.fromEntries(rows.map((r) => [r.key, (r.value || "").trim()]));
    return {
      latestOverride: isValidVersion(byKey[LATEST_OVERRIDE_KEY]) ? byKey[LATEST_OVERRIDE_KEY] : "",
      minimum: isValidVersion(byKey[MINIMUM_KEY]) ? byKey[MINIMUM_KEY] : "",
    };
  } catch (error) {
    console.error("[app-release] Could not read the settings:", error.message);
    return { latestOverride: "", minimum: "" };
  }
}

/**
 * What the app is told. `latest` may be null, which means "nothing to say" -
 * the app then shows nothing at all rather than guessing.
 *
 * @returns {Promise<{latest: string|null, minimum: string, storeUrl: string,
 *   source: "override"|"appStore"|"unknown", appStoreVersion: string|null}>}
 */
export async function getAppRelease() {
  const [appStoreVersion, settings] = await Promise.all([
    readAppStoreVersion(),
    readSettings(),
  ]);
  const latest = settings.latestOverride || appStoreVersion || null;
  return {
    latest,
    minimum: settings.minimum,
    storeUrl: IOS_STORE_URL,
    source: settings.latestOverride ? "override" : appStoreVersion ? "appStore" : "unknown",
    appStoreVersion,
  };
}

/**
 * Writes the admin values. An empty string clears one. The caller checks that
 * the person is an admin.
 *
 * A minimum above the version that is actually downloadable would lock every
 * shopper out of an app they cannot fix, so it is refused.
 */
export async function setAppReleaseSettings({ latestOverride, minimum }) {
  const clean = (value) => {
    if (value === undefined) return undefined;
    const trimmed = String(value ?? "").trim();
    if (trimmed === "") return "";
    if (!isValidVersion(trimmed)) throw new Error(`"${trimmed}" is not a version like 1.0.3`);
    return trimmed;
  };

  const nextOverride = clean(latestOverride);
  const nextMinimum = clean(minimum);

  if (nextMinimum) {
    const appStoreVersion = await readAppStoreVersion();
    const ceiling = nextOverride || appStoreVersion;
    if (ceiling && compareVersions(nextMinimum, ceiling) > 0) {
      throw new Error(
        `A minimum of ${nextMinimum} is higher than the version on the App Store (${ceiling}), so nobody could update to it`,
      );
    }
  }

  await dbConnect();
  const writes = [];
  if (nextOverride !== undefined) {
    writes.push([LATEST_OVERRIDE_KEY, nextOverride]);
  }
  if (nextMinimum !== undefined) {
    writes.push([MINIMUM_KEY, nextMinimum]);
  }
  await Promise.all(
    writes.map(([key, value]) =>
      SiteSetting.findOneAndUpdate({ key }, { $set: { value } }, { upsert: true }),
    ),
  );

  return getAppRelease();
}
