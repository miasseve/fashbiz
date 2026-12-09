import React from "react";
import CartItems from "./components/CartItems";
import PersistedState from "@/components/PersistedState";
import { auth } from "@/auth";
import { redirect } from "next/navigation";

const page = async () => {
  const session = await auth();
  if (!session) {
    redirect("/login");
  }

  // The cart lives in persisted Redux state, so this is one of the two places
  // that waits for redux-persist before rendering. It used to be the whole app
  // (see components/PersistedState.jsx).
  return (
    <PersistedState>
      <CartItems storeUser={session.user} />
    </PersistedState>
  );
};

export default page;
