import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getAppRelease, setAppReleaseSettings, readAppStoreVersion } from "@/lib/appRelease";

async function requireAdmin() {
  const session = await auth();
  const role = session?.user?.role;
  if (role !== "admin" && role !== "developer") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

/**
 * GET /api/admin/app-release
 *
 * What the app is currently being told, and where that came from. `fresh=1`
 * skips the half-hour cache, for the few minutes after Apple approves a
 * release when the admin wants to see it land.
 */
export async function GET(request) {
  const unauthorized = await requireAdmin();
  if (unauthorized) return unauthorized;

  try {
    const { searchParams } = new URL(request.url);
    if (searchParams.get("fresh") === "1") await readAppStoreVersion({ force: true });
    const release = await getAppRelease();
    return NextResponse.json({ ok: true, ...release });
  } catch (error) {
    console.error("Admin app release read error:", error);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}

/**
 * POST /api/admin/app-release
 *
 * Sets the override and/or the minimum. Either may be "" to clear it. A field
 * left out is left alone, so the two can be changed independently.
 */
export async function POST(request) {
  const unauthorized = await requireAdmin();
  if (unauthorized) return unauthorized;

  try {
    const body = await request.json().catch(() => ({}));
    const release = await setAppReleaseSettings({
      latestOverride: body.latestOverride,
      minimum: body.minimum,
    });
    return NextResponse.json({ ok: true, ...release });
  } catch (error) {
    // These are the "1.0.3 is not a version" / "nobody could update to it"
    // messages, which the admin needs to read.
    return NextResponse.json({ error: error.message || "Something went wrong" }, { status: 400 });
  }
}
