"use client";
import React from "react";
import { HeroUIProvider } from "@heroui/react";
import { Provider } from "react-redux";
import store from "@/store";

/**
 * App-wide providers.
 *
 * NOTE: there is deliberately no <PersistGate> here any more.
 *
 * It used to wrap {children}, i.e. every page in the app. redux-persist
 * restores from localStorage, which doesn't exist on the server, so the gate
 * rendered its `loading` prop (`null`) during server rendering — and every
 * page went out as HTML with no content in it. All of the server rendering
 * Next.js was doing got thrown away at the last step.
 *
 * The Redux store itself still works exactly as before, and redux-persist
 * still rehydrates on the client; the only thing that's gone is the blocking.
 * The two places that genuinely need the saved state before rendering (the
 * cart and the add-product draft) wrap themselves in <PersistedState> instead.
 */
const Providers = ({ children }) => {
  return (
    <HeroUIProvider>
      <Provider store={store}>{children}</Provider>
    </HeroUIProvider>
  );
};

export default Providers;
