import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import User from "@/models/User";
import { STORE_HOURS_SEED } from "@/lib/storeHoursSeed";
import { normalizeWeek } from "@/lib/mobile-api/storeHours";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function requireAdmin() {
  const session = await auth();
  if (!session || (session.user.role !== "admin" && session.user.role !== "developer")) {
    return null;
  }
  return session;
}

/**
 * POST /api/admin/stores/import-hours   body: { apply?: boolean }
 *
 * One-off: seed `User.openingHours` from the Discover app's cached Google
 * Places hours (see lib/storeHoursSeed.js).
 *
 * Why an admin route rather than a script: the live connection string only
 * exists in Vercel, and reading it there needs an OTP that goes to the client.
 * Running it in the deployment avoids copying a production database
 * credential onto anyone's laptop at all.
 *
 * Deliberately narrow:
 *   - Dry run unless `apply` is exactly true. The report is identical either
 *     way, so you can see precisely what it would change first.
 *   - Sets ONLY `openingHours`. No other field is read or written.
 *   - Skips any id that isn't a real `store`, so a stale export cannot create
 *     or alter anything else.
 *   - Re-runs are safe: a store whose hours already match is left alone.
 *   - Every week passes the same normalizeWeek() the mobile API applies, so a
 *     malformed week can't be stored any more than it could be served.
 *
 * updateOne, not save(): legacy store docs can fail full-document validation
 * on unrelated required fields they predate.
 */
export async function POST(request) {
  const session = await requireAdmin();
  if (!session) return json({ error: "Unauthorized" }, 401);

  try {
    let body = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }
    const apply = body.apply === true;

    await dbConnect();

    const results = { matched: 0, unchanged: 0, written: 0, skipped: 0, rejected: 0 };
    const changes = [];
    const skipped = [];

    for (const entry of STORE_HOURS_SEED) {
      const week = normalizeWeek(entry.hours);
      if (!week) {
        results.rejected++;
        continue;
      }

      const store = await User.findById(entry.storeId)
        .select("storename role openingHours")
        .lean()
        .catch(() => null);

      if (!store || store.role !== "store") {
        results.skipped++;
        skipped.push(entry.storeId);
        continue;
      }
      results.matched++;

      const current = Array.isArray(store.openingHours)
        ? store.openingHours.map((d) => (d && d.open && d.close ? { open: d.open, close: d.close } : null))
        : null;

      if (JSON.stringify(current) === JSON.stringify(week)) {
        results.unchanged++;
        continue;
      }

      changes.push({ id: String(store._id), name: store.storename, hadHours: current !== null });
      if (apply) {
        await User.updateOne({ _id: entry.storeId }, { $set: { openingHours: week } });
        results.written++;
      }
    }

    return json({
      ok: true,
      applied: apply,
      seedSize: STORE_HOURS_SEED.length,
      ...results,
      wouldChange: apply ? undefined : changes.length,
      changes,
      skipped,
    });
  } catch (error) {
    console.error("Import store hours error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
