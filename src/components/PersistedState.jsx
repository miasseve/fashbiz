"use client";

import React from "react";
import { PersistGate } from "redux-persist/integration/react";
import { persistor } from "@/store";

/**
 * Waits for redux-persist to restore saved state before rendering `children`.
 *
 * This used to sit at the ROOT, around every page in the app (see
 * `Providers.jsx`). That was the cause of the blank first paint: redux-persist
 * restores from localStorage, which does not exist on the server, so during
 * server rendering the gate always rendered its `loading` prop — `null` — and
 * every page's HTML went out containing no content at all. The live home page
 * was 22KB of HTML with *zero* characters of visible text. Nothing could
 * appear until the JS bundle had downloaded, hydrated and read localStorage,
 * and search engines saw an empty page.
 *
 * Only two things in the app actually need the saved state before they render:
 * the cart, and the add-product draft (which step you were on, the consignor
 * you picked). Everything else was being held back for them. So the gate now
 * wraps just those, and every other page is server-rendered again.
 *
 * `loading={null}` is kept deliberately: these subtrees behaved that way
 * before, so nothing new flashes on screen — the difference is that the page
 * AROUND them now renders immediately instead of waiting.
 */
export default function PersistedState({ children, loading = null }) {
  return (
    <PersistGate loading={loading} persistor={persistor}>
      {children}
    </PersistGate>
  );
}
