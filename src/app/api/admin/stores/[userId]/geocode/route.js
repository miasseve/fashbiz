import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import User from "@/models/User";
import { geocodeStore } from "@/lib/storeGeocode";

// Up to four lookups, a second apart, before it gives up.
export const maxDuration = 60;

/**
 * POST /api/admin/stores/:userId/geocode
 *
 * Works out one shop's position from the address it has right now, and hands
 * it back WITHOUT saving. The admin sees the numbers and what they matched
 * before pressing Save, which matters because the lookup falls back to a
 * postcode when it cannot find the street: replacing a wrong street with the
 * middle of a postal district is not obviously an improvement, and only a
 * person looking at it can tell.
 *
 * This exists because nothing else can fix a wrong pin. Every automatic pass,
 * here and in Discover, only fills in coordinates that are MISSING, and
 * editing an address does not clear them - so a shop with the wrong position
 * keeps it forever. Three "Decades" shops shared one pin for that reason.
 */
export async function POST(request, { params }) {
  const session = await auth();
  if (!session || (session.user.role !== "admin" && session.user.role !== "developer")) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { userId } = await params;
    await dbConnect();

    const store = await User.findOne({ _id: userId, role: "store" })
      .select("_id storename address city zipcode country latitude longitude")
      .lean();

    if (!store) {
      return Response.json({ error: "Store not found" }, { status: 404 });
    }

    if (!(store.address || "").trim()) {
      return Response.json(
        { error: "This shop has no address to look up. Add the address first, then try again." },
        { status: 400 },
      );
    }

    const hit = await geocodeStore(store);

    if (!hit) {
      return Response.json(
        {
          error:
            "The map service could not find this address. Check the street and postcode, or set the position by hand.",
        },
        { status: 404 },
      );
    }

    return Response.json({
      ok: true,
      // Nothing is written. The admin presses Save.
      saved: false,
      latitude: hit.lat,
      longitude: hit.lng,
      // So the admin can judge it rather than trust it.
      precision: hit.precision,
      matched: hit.label,
      query: hit.query,
      current:
        store.latitude != null && store.longitude != null
          ? { latitude: store.latitude, longitude: store.longitude }
          : null,
    });
  } catch (error) {
    console.error("Admin single-store geocode error:", error);
    return Response.json({ error: error.message || "Something went wrong" }, { status: 500 });
  }
}
