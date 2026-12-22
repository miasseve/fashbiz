/**
 * Turning a shop's address into a point on the map.
 *
 * Lifted out of `/api/admin/stores/geocode-pending` so the backlog pass and
 * the single-shop lookup on the store page are the same code. They were about
 * to be two copies of a thing with real subtleties in it (the CVR formatting
 * quirks below, the one-request-per-second rule), and two copies drift.
 *
 * Why a single-shop lookup exists at all: every automatic pass, here and in
 * Discover, only fills in coordinates that are MISSING. Nothing ever re-checks
 * a shop that already has a position, and editing an address does not clear
 * one - so a shop whose position is simply wrong stays wrong forever, with no
 * way to put it right short of typing coordinates by hand. Three "Decades"
 * records sat on one pin for exactly that reason (Dec 2026).
 */

/** Nominatim's usage policy: at most one request a second. */
export const NOMINATIM_DELAY_MS = 1100;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function lookup(query) {
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", query);
    url.searchParams.set("format", "json");
    url.searchParams.set("limit", "1");
    const res = await fetch(url, {
      headers: { "User-Agent": "ree-admin-geocoder/1.0" },
    });
    if (!res.ok) return null;
    const hits = await res.json();
    const hit = hits[0];
    if (!hit) return null;
    const lat = Number(hit.lat);
    const lng = Number(hit.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng, label: typeof hit.display_name === "string" ? hit.display_name : "" };
  } catch {
    return null;
  }
}

// A big chunk of this backlog comes from bulk-imported CVR registry data,
// which turned out to have two real formatting quirks that silently defeat
// a plain address lookup: " - " used as the field separator instead of a
// comma (so a street/postal/city block reads as one run-on phrase), and a
// "C/O <name>," addressee prefix — sometimes duplicated — that isn't a
// geocodable place at all. Neither is something Discover's own auto-geocode
// pass (a single plain query) can work around.
function stripCareOf(address) {
  return address.replace(/^(?:c\/o\s+[^,-]+[,-]\s*)+/gi, "").trim();
}

/**
 * Increasingly coarse queries, so a bad street-level address still lands the
 * pin somewhere real (its postal code/city) instead of nowhere.
 *
 * Each carries how exact it is. A backlog pass wants any answer - approximate
 * beats missing for a shop that has no pin at all. Someone correcting one
 * shop's pin needs to know the difference, because replacing a wrong street
 * with a postcode centroid is not obviously an improvement.
 */
export function buildQueryVariants(store) {
  const rawAddress = (store.address || "").trim();
  const cleanedAddress = rawAddress.replace(/\s+-\s+/g, ", ");
  const noCareOf = stripCareOf(cleanedAddress);
  const zip = (store.zipcode || "").trim();
  const city = (store.city || "").trim();
  const country = store.country || "DK";

  const withLocation = (addr) => {
    const parts = [addr];
    if (zip && !addr.includes(zip)) parts.push(zip);
    if (city && !addr.toLowerCase().includes(city.toLowerCase())) parts.push(city);
    parts.push(country);
    return parts.filter(Boolean).join(", ");
  };

  const variants = [];
  if (cleanedAddress) variants.push({ query: withLocation(cleanedAddress), precision: "address" });
  if (noCareOf && noCareOf !== cleanedAddress) {
    variants.push({ query: withLocation(noCareOf), precision: "address" });
  }
  if (zip && city) variants.push({ query: [zip, city, country].join(", "), precision: "area" });
  if (zip) variants.push({ query: [zip, country].join(", "), precision: "area" });

  const seen = new Set();
  return variants.filter((v) => !seen.has(v.query) && seen.add(v.query));
}

/**
 * @returns {Promise<{lat:number,lng:number,query:string,precision:"address"|"area",label:string}|null>}
 */
export async function geocodeStore(store) {
  const variants = buildQueryVariants(store);
  for (let i = 0; i < variants.length; i++) {
    const { query, precision } = variants[i];
    const hit = await lookup(query);
    if (hit) return { ...hit, query, precision };
    if (i < variants.length - 1) await sleep(NOMINATIM_DELAY_MS);
  }
  return null;
}
