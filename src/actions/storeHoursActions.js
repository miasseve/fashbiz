"use server";
import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import User from "@/models/User";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The same rule the mobile API applies in `lib/mobile-api/storeHours.js`
 * before it will serve a week, repeated here rather than imported because
 * that folder is a vendored copy of another project. Keep the two in step: a
 * week this accepts but that rejects is a week nobody ever sees.
 *
 * Seven entries, Sunday-first. A day is either null (closed) or a valid
 * HH:MM range that ends after it starts. All seven closed is treated as "no
 * hours set" rather than "closed all week" - a shop that never opens is not
 * a thing, and it keeps "unset" and "deliberately empty" from looking alike.
 */
function normalizeWeek(raw) {
  if (!Array.isArray(raw) || raw.length !== 7) return null;
  const week = [];
  let any = false;
  for (const day of raw) {
    if (day === null || day === undefined) {
      week.push(null);
      continue;
    }
    if (typeof day !== "object") return null;
    const open = typeof day.open === "string" ? day.open.trim() : "";
    const close = typeof day.close === "string" ? day.close.trim() : "";
    if (!open && !close) {
      week.push(null);
      continue;
    }
    if (!HHMM.test(open) || !HHMM.test(close) || close <= open) return null;
    week.push({ open, close });
    any = true;
  }
  return any ? week : [];
}

/**
 * Sets a store's opening hours.
 *
 * A store owner may set their own; an admin may set any. The owner is the
 * only person who actually knows about holidays, summer hours and early
 * closing, which is why this exists at all: hours were seeded once from
 * Google via the Discover app, and that data goes stale the moment a shop
 * changes its times. Hours entered here are free, current, and owe nothing
 * to an outside service.
 *
 * An empty week clears the hours, and both the app and the website then say
 * so plainly instead of showing times that are no longer true.
 */
export async function updateOpeningHours(hours, storeId) {
  try {
    const session = await auth();
    if (!session) return { status: 401, error: "Not authenticated" };

    const isAdmin = session.user.role === "admin" || session.user.role === "developer";
    const targetId = storeId && isAdmin ? storeId : session.user.id;

    // A store editing someone else's hours is never legitimate.
    if (storeId && !isAdmin && String(storeId) !== String(session.user.id)) {
      return { status: 403, error: "Not allowed" };
    }

    const week = normalizeWeek(hours);
    if (week === null) {
      return { status: 400, error: "Please give both an opening and a closing time, and make sure closing is later." };
    }

    await dbConnect();

    const store = await User.findById(targetId).select("role").lean();
    if (!store) return { status: 404, error: "Store not found" };
    if (store.role !== "store") return { status: 400, error: "That account is not a store" };

    // updateOne with a single field: a legacy store doc can fail
    // full-document validation on unrelated required fields it predates.
    await User.updateOne({ _id: targetId }, { $set: { openingHours: week } });

    return { status: 200, message: week.length ? "Opening hours saved" : "Opening hours cleared" };
  } catch (error) {
    return { status: 500, error: error.message };
  }
}

/** Current opening hours for a store — own by default, any for an admin. */
export async function getOpeningHours(storeId) {
  try {
    const session = await auth();
    if (!session) return { status: 401, error: "Not authenticated" };

    const isAdmin = session.user.role === "admin" || session.user.role === "developer";
    const targetId = storeId && isAdmin ? storeId : session.user.id;

    await dbConnect();
    const store = await User.findById(targetId).select("openingHours").lean();
    if (!store) return { status: 404, error: "Store not found" };

    const hours = Array.isArray(store.openingHours) && store.openingHours.length === 7
      ? store.openingHours.map((d) => (d && d.open && d.close ? { open: d.open, close: d.close } : null))
      : null;

    return { status: 200, hours };
  } catch (error) {
    return { status: 500, error: error.message };
  }
}
