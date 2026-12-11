// Opening hours seeded from the Discover app's Google Places cache.
//
// Exported from Lovable's SQL editor on 2026-12-11 with:
//   select store_id, hours, temporary_closure from store_hours;
// then filtered to the weeks Ree's own normalizeWeek() accepts - 35 of 72
// rows; the other 37 had no hours resolved. Sunday-first, exactly the shape
// User.openingHours and the mobile API already use, so nothing converts.
//
// This lives in code rather than being fetched because Supabase is
// unreachable from Ree (Lovable Cloud owns the key), and because a seed that
// is reviewed in a diff is safer than one typed into a form. Applied once by
// POST /api/admin/stores/import-hours. Once stores edit their own hours it
// is history - do not re-apply it.
export const STORE_HOURS_SEED = [
  { storeId: "6a8ddf243ebce92820cced88", hours: [null,{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"12:00","close":"18:00"}] },
  { storeId: "6a8dff2ece905110759c67d0", hours: [null,{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"}] },
  { storeId: "6a85a8f54ce6e5fb165985e2", hours: [null,{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"16:00"}] },
  { storeId: "6a8db73940033410c33bbef2", hours: [{"open":"12:00","close":"16:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"}] },
  { storeId: "6a86b0758b49d1ac3eced207", hours: [{"open":"12:00","close":"16:00"},null,null,{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"16:00"}] },
  { storeId: "6a845c183190bcacaffdeef1", hours: [null,null,{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:00"},{"open":"11:00","close":"14:00"}] },
  { storeId: "6953805129c1cadac982e6f4", hours: [null,null,{"open":"10:00","close":"18:00"},{"open":"15:00","close":"21:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"15:00"}] },
  { storeId: "6a8dfd17b1a86bc8e999cf69", hours: [null,null,{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"10:00","close":"15:00"}] },
  { storeId: "6a8dc9128b19940f58a02da4", hours: [null,null,null,{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},null] },
  { storeId: "6a79a07d644d82a378b052b0", hours: [null,{"open":"10:30","close":"17:30"},{"open":"10:30","close":"17:30"},{"open":"11:00","close":"14:00"},{"open":"10:30","close":"17:30"},{"open":"11:00","close":"15:00"},{"open":"11:00","close":"14:00"}] },
  { storeId: "6a8d9480407739d9f2c0b824", hours: [{"open":"11:00","close":"17:00"},null,{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"17:00"}] },
  { storeId: "6a86ba6b997e5e4994e8e3a9", hours: [null,{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"16:00"}] },
  { storeId: "6ada6a5dff4c7d3977d6235d", hours: [{"open":"12:00","close":"18:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"}] },
  { storeId: "6ae90ddee796b0abf3d025a8", hours: [{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"}] },
  { storeId: "6a86b1908b49d1ac3eced21c", hours: [null,{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"17:00"}] },
  { storeId: "6ae0988e608b02faa26b2397", hours: [{"open":"12:00","close":"17:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"}] },
  { storeId: "6adaf9893fba6b136b3e35d6", hours: [{"open":"12:00","close":"17:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"}] },
  { storeId: "6ae9c238c9e66c67b8edc7b0", hours: [null,null,{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"11:00","close":"17:00"}] },
  { storeId: "6af248cb51a4713270cbd313", hours: [{"open":"12:00","close":"18:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"}] },
  { storeId: "6a8dfc68b1a86bc8e999cf5b", hours: [{"open":"12:00","close":"16:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"}] },
  { storeId: "6ae38f84b9206ce1d5b71278", hours: [{"open":"12:00","close":"18:00"},{"open":"10:30","close":"18:30"},{"open":"10:30","close":"18:30"},{"open":"10:30","close":"18:30"},{"open":"10:30","close":"18:30"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"}] },
  { storeId: "6ae718660bdb8e8dd16e0fc9", hours: [{"open":"11:00","close":"18:00"},{"open":"10:00","close":"19:00"},{"open":"10:00","close":"19:00"},{"open":"10:00","close":"19:00"},{"open":"10:00","close":"19:00"},{"open":"10:00","close":"19:00"},{"open":"10:00","close":"19:00"}] },
  { storeId: "6ae5ea926f53a75bd2ab03c3", hours: [{"open":"12:00","close":"17:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"}] },
  { storeId: "6af23d86ef2341f033b521b1", hours: [null,{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"17:00"}] },
  { storeId: "6ada7492ed586f3106dc4137", hours: [{"open":"12:00","close":"17:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"},{"open":"10:00","close":"18:00"}] },
  { storeId: "6af7090a915cfaf2c70e1e9c", hours: [null,null,{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"11:00","close":"17:00"}] },
  { storeId: "6b0079697a7e1df24262336e", hours: [{"open":"11:00","close":"17:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"18:00"},{"open":"11:00","close":"17:00"}] },
  { storeId: "6b16f31a99fb77b71b2bd6bd", hours: [{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"}] },
  { storeId: "6b184aaf79937cf4f62378f3", hours: [null,null,{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"12:00","close":"18:00"},{"open":"11:00","close":"17:00"}] },
  { storeId: "6b18529b647777483892b2fc", hours: [null,null,{"open":"13:00","close":"18:00"},{"open":"13:00","close":"18:00"},{"open":"13:00","close":"18:00"},{"open":"13:00","close":"18:00"},{"open":"11:00","close":"15:00"}] },
  { storeId: "6b18536e647777483892b30a", hours: [null,null,null,{"open":"12:00","close":"17:30"},{"open":"12:00","close":"17:30"},{"open":"12:00","close":"17:30"},{"open":"11:00","close":"15:00"}] },
  { storeId: "6b18544c647777483892b313", hours: [null,{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"15:00"}] },
  { storeId: "6af252c9fe8e941d07f6b3e8", hours: [{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"},{"open":"11:00","close":"19:00"}] },
  { storeId: "6af370647d54f3e561bd0463", hours: [null,{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"17:30"},{"open":"11:00","close":"16:00"}] },
  { storeId: "6ae079bf8eb0e7bc9fce3dd4", hours: [{"open":"12:00","close":"18:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"},{"open":"10:30","close":"19:00"}] },
];
