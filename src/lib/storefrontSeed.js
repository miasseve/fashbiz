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
export const STOREFRONT_SEED = [
  { storeId: "6a845c183190bcacaffdeef1", name: "Caludas", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982290/nm-demo/storefronts/6a845c183190bcacaffdeef1.jpg", publicId: "nm-demo/storefronts/6a845c183190bcacaffdeef1" },
  { storeId: "6adaf9893fba6b136b3e35d6", name: "CRUSH vintage", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982292/nm-demo/storefronts/6adaf9893fba6b136b3e35d6.jpg", publicId: "nm-demo/storefronts/6adaf9893fba6b136b3e35d6" },
  { storeId: "6a85a8f54ce6e5fb165985e2", name: "Lula secondhand luxuru", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982293/nm-demo/storefronts/6a85a8f54ce6e5fb165985e2.jpg", publicId: "nm-demo/storefronts/6a85a8f54ce6e5fb165985e2" },
  { storeId: "6a86ba6b997e5e4994e8e3a9", name: "Lula vintage", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982295/nm-demo/storefronts/6a86ba6b997e5e4994e8e3a9.webp", publicId: "nm-demo/storefronts/6a86ba6b997e5e4994e8e3a9" },
  { storeId: "6a86b1908b49d1ac3eced21c", name: "Magnolias", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982297/nm-demo/storefronts/6a86b1908b49d1ac3eced21c.jpg", publicId: "nm-demo/storefronts/6a86b1908b49d1ac3eced21c" },
  { storeId: "6ada7492ed586f3106dc4137", name: "McKorman", url: "https://res.cloudinary.com/dlkgz4a2j/image/upload/v1796982298/nm-demo/storefronts/6ada7492ed586f3106dc4137.jpg", publicId: "nm-demo/storefronts/6ada7492ed586f3106dc4137" },
];
