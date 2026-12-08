"use client";

import React, { useState } from "react";
import { useSession } from "next-auth/react";
import { FiEye, FiLogOut } from "react-icons/fi";
import { stopImpersonation } from "@/actions/impersonationActions";

// Shown at the top of the dashboard ONLY when an admin is "logged in as" a
// store (session.user.impersonatedBy is set). It's a reminder that you're not
// in your own account, plus a one-click way back to admin. For a normal store
// owner signing in with their own password, impersonatedBy is null and this
// renders nothing.
export default function ImpersonationBanner() {
  const { data: session } = useSession();
  const [leaving, setLeaving] = useState(false);

  if (!session?.user?.impersonatedBy) return null;

  const storeLabel = session.user.storename || session.user.name || "this store";

  const handleExit = async () => {
    setLeaving(true);
    try {
      const res = await stopImpersonation();
      if (res?.status === 200) {
        // Full navigation so every component picks up the restored admin session.
        window.location.href = "/admin/stores-users";
      } else {
        // Session is gone/invalid — send them to login rather than stranding them.
        window.location.href = "/login";
      }
    } catch {
      window.location.href = "/login";
    }
  };

  return (
    <div className="sticky top-0 z-[60] flex items-center justify-between gap-[12px] bg-amber-500 px-[16px] py-[8px] text-white">
      <div className="flex items-center gap-[8px] min-w-0">
        <FiEye className="h-[16px] w-[16px] shrink-0" />
        <span className="truncate text-[13px] font-semibold">
          Admin view — you are logged in as <b>{storeLabel}</b>
        </span>
      </div>
      <button
        type="button"
        onClick={handleExit}
        disabled={leaving}
        className="inline-flex shrink-0 items-center gap-[6px] rounded-[8px] bg-white/20 px-[12px] py-[6px] text-[13px] font-semibold transition-colors hover:bg-white/30 disabled:opacity-60"
      >
        <FiLogOut className="h-[14px] w-[14px]" />
        {leaving ? "Exiting…" : "Exit to admin"}
      </button>
    </div>
  );
}
