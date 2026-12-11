// Maps a real store User doc to the flat shape Discover expects (matches
// the single-store detail route's existing response shape, so both the
// list and detail endpoints stay identical).
export function serializePublicStore(store) {
  return {
    id: String(store._id),
    name: store.storename,
    address: store.address || null,
    city: store.city || null,
    state: store.state || null,
    zipcode: store.zipcode || null,
    country: store.country || null,
    lat: store.latitude ?? null,
    lng: store.longitude ?? null,
    businessNumber: store.businessNumber || null,
    verified: store.isVerified !== false,
    logo: store.branding?.logoUrl || null,
    // A photograph of the shop itself. Distinct from `logo` and from a product
    // `thumbnail`, and the only one of the three that actually depicts the
    // premises - which is why it outranks them on a store card.
    storefront: store.branding?.storefrontUrl || null,
    description: store.branding?.storeDescription || null,
    phone: store.phone || null,
    // Sunday-first week of { open, close } or null per day; null when the
    // store has none. Additive: existing callers that don't read it are
    // unaffected, and the mobile API uses it so "Hours not listed" stops
    // being the answer for every store.
    openingHours: Array.isArray(store.openingHours) && store.openingHours.length === 7
      ? store.openingHours.map((d) => (d && d.open && d.close ? { open: d.open, close: d.close } : null))
      : null,
  };
}

export const PUBLIC_STORE_FIELDS =
  "storename address city state zipcode country latitude longitude businessNumber isVerified branding phone openingHours";
