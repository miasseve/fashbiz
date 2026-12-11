// Shopfront photographs rescued from the Discover app's Supabase storage.
//
// Why they are here: Supabase holds a real photograph of the shop front for a
// handful of stores, but Ree cannot read it - the project is Lovable Cloud and
// exposes no service key. The photos were reachable anyway, because
// le-stores.com serves them to every visitor as signed links, so they were
// downloaded and re-uploaded to Ree's own Cloudinary. They are Ree's data now;
// nothing here depends on Supabase any more.
//
// Applied by POST /api/admin/stores/import-storefronts, which writes the url
// onto branding.storefrontUrl. Re-running is harmless. Once a store sets its
// own shopfront photo, this seed is history - do not re-apply it.
// Decades is deliberately filed against a DIFFERENT store id than Supabase
// has it under, and that is not a mistake. Supabase keyed the photograph to
// Decades, Larsbjørnsstræde 16, but the photograph shows door 27 under
// Nørrebro signage: it is Decades, Nørrebrogade 27. Someone photographed the
// Nørrebrogade shop in the Discover app, Ree matched the submission on shop
// NAME alone (POST /api/public/stores does not compare addresses) and handed
// back the first "Decades" it found, and Discover saved the picture there.
// le-stores.com still shows that shop's photograph on the wrong shop's page.
// Copying the error into Ree would have made it permanent, so it is corrected
// here. Same root cause as the silent overwrite - the store-submission match
// needs an address check.
export const STOREFRONT_SEED = [
  { storeId: "6a845c183190bcacaffdeef1", name: "Caludas", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982290/nm-demo/storefronts/6a845c183190bcacaffdeef1.jpg", publicId: "nm-demo/storefronts/6a845c183190bcacaffdeef1" },
  { storeId: "6adaf9893fba6b136b3e35d6", name: "CRUSH vintage", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982292/nm-demo/storefronts/6adaf9893fba6b136b3e35d6.jpg", publicId: "nm-demo/storefronts/6adaf9893fba6b136b3e35d6" },
  { storeId: "6a85a8f54ce6e5fb165985e2", name: "Lula secondhand luxuru", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982293/nm-demo/storefronts/6a85a8f54ce6e5fb165985e2.jpg", publicId: "nm-demo/storefronts/6a85a8f54ce6e5fb165985e2" },
  { storeId: "6a86ba6b997e5e4994e8e3a9", name: "Lula vintage", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982295/nm-demo/storefronts/6a86ba6b997e5e4994e8e3a9.webp", publicId: "nm-demo/storefronts/6a86ba6b997e5e4994e8e3a9" },
  { storeId: "6a86b1908b49d1ac3eced21c", name: "Magnolias", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982297/nm-demo/storefronts/6a86b1908b49d1ac3eced21c.jpg", publicId: "nm-demo/storefronts/6a86b1908b49d1ac3eced21c" },
  { storeId: "6ada7492ed586f3106dc4137", name: "McKorman", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982298/nm-demo/storefronts/6ada7492ed586f3106dc4137.jpg", publicId: "nm-demo/storefronts/6ada7492ed586f3106dc4137" },
  { storeId: "6ae079bf8eb0e7bc9fce3dd4", name: "Decades (Nørrebrogade 27)", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796983273/nm-demo/storefronts/6ae079bf8eb0e7bc9fce3dd4.jpg", publicId: "nm-demo/storefronts/6ae079bf8eb0e7bc9fce3dd4" },
];
