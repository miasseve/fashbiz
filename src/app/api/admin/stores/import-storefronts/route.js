import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import User from "@/models/User";
import { STOREFRONT_SEED } from "@/lib/storefrontSeed";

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
 * POST /api/admin/stores/import-storefronts   body: { apply?: boolean }
 *
 * One-off: set `branding.storefrontUrl` from lib/storefrontSeed.js - the shop
 * front photographs the Discover app had kept in Supabase, re-uploaded to
 * Ree's own Cloudinary because Supabase itself is unreachable (Lovable Cloud,
 * no service key).
 *
 * Deliberately narrow, same shape as the hours import:
 *   - Dry run unless `apply` is exactly true, and the report is identical
 *     either way, so what it would do is visible before it does it.
 *   - Writes ONLY branding.storefrontUrl and branding.storefrontPublicId.
 *   - Skips anything that isn't a real `store`.
 *   - Refuses a url that isn't https on Cloudinary, so a bad seed cannot put
 *     an arbitrary link on a store card.
 *   - Re-runs are harmless: a store already pointing at the same url is left
 *     alone, and it flags any store whose existing photo it would replace.
 *
 * Dot-path $set rather than save(): it must not disturb the rest of
 * `branding`, and legacy docs can fail full-document validation on unrelated
 * required fields they predate.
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

    for (const entry of STOREFRONT_SEED) {
      let ok = false;
      try {
        const u = new URL(entry.url);
        ok = u.protocol === "https:" && u.hostname === "res.cloudinary.com";
      } catch {
        ok = false;
      }
      if (!ok) {
        results.rejected++;
        continue;
      }

      const store = await User.findById(entry.storeId)
        .select("storename role branding")
        .lean()
        .catch(() => null);

      if (!store || store.role !== "store") {
        results.skipped++;
        skipped.push(entry.name || entry.storeId);
        continue;
      }
      results.matched++;

      const current = store.branding?.storefrontUrl || "";
      if (current === entry.url) {
        results.unchanged++;
        continue;
      }

      changes.push({ id: String(store._id), name: store.storename, replacing: current || null });
      if (apply) {
        await User.updateOne(
          { _id: entry.storeId },
          {
            $set: {
              "branding.storefrontUrl": entry.url,
              "branding.storefrontPublicId": entry.publicId || "",
            },
          },
        );
        results.written++;
      }
    }

    return json({ ok: true, applied: apply, seedSize: STOREFRONT_SEED.length, ...results, changes, skipped });
  } catch (error) {
    console.error("Import storefronts error:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
