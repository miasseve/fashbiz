"use server";

import { auth, signIn, signOut } from "@/auth";
import dbConnect from "@/lib/db";
import User from "@/models/User";
import {
  signImpersonationToken,
  IMPERSONATION_ENABLED,
} from "@/lib/impersonationToken";

const ADMIN_ROLES = ["admin", "developer"];

/**
 * Admin clicks "Log in as this store" in /admin. We verify the CALLER is an
 * admin, confirm the target is a store, then swap the current browser session
 * to that store. The admin's id is carried along so they can switch back.
 * No password is touched or read — see src/lib/impersonationToken.js.
 */
export async function startImpersonation(targetUserId) {
  try {
    if (!IMPERSONATION_ENABLED) {
      return { status: 403, error: "Feature disabled" };
    }

    const session = await auth();
    if (!session?.user || !ADMIN_ROLES.includes(session.user.role)) {
      return { status: 403, error: "Not allowed" };
    }
    // Guard against nesting: an already-impersonated session isn't a real admin.
    if (session.user.impersonatedBy) {
      return { status: 400, error: "Already viewing as a store — exit first" };
    }

    await dbConnect();
    const target = await User.findById(targetUserId)
      .select("role firstname lastname storename")
      .lean();

    if (!target) return { status: 404, error: "Store not found" };
    if (target.role !== "store") {
      return { status: 400, error: "You can only log in as a store account" };
    }

    const token = signImpersonationToken({
      sub: String(targetUserId),
      by: String(session.user.id),
      byName: session.user.name || session.user.email || "Admin",
    });

    const result = await signIn("credentials", {
      impersonationToken: token,
      redirect: false,
    });
    if (result?.error) {
      return { status: 500, error: "Could not switch to that store" };
    }

    return {
      status: 200,
      storeName: target.storename || `${target.firstname} ${target.lastname}`,
    };
  } catch (err) {
    console.error("startImpersonation error:", err?.message);
    return { status: 500, error: "Something went wrong" };
  }
}

/**
 * "Exit" from the dashboard banner: switch the session back to the admin who
 * started the impersonation. Only works if the current session actually
 * carries an impersonatedBy marker (which only our own signed token could set).
 */
export async function stopImpersonation() {
  try {
    const session = await auth();
    const adminId = session?.user?.impersonatedBy;
    if (!adminId) {
      return { status: 400, error: "Not viewing as a store" };
    }

    await dbConnect();
    const admin = await User.findById(adminId).select("role").lean();
    if (!admin || !ADMIN_ROLES.includes(admin.role)) {
      // The original admin is gone or no longer an admin — don't silently
      // leave them logged in as the store; sign out cleanly instead.
      await signOut({ redirect: false });
      return { status: 403, error: "Original admin is no longer valid" };
    }

    // by:null → a normal admin session again, no impersonation marker.
    const token = signImpersonationToken({ sub: String(adminId), by: null, byName: null });
    const result = await signIn("credentials", {
      impersonationToken: token,
      redirect: false,
    });
    if (result?.error) {
      return { status: 500, error: "Could not switch back to admin" };
    }

    return { status: 200 };
  } catch (err) {
    console.error("stopImpersonation error:", err?.message);
    return { status: 500, error: "Something went wrong" };
  }
}
