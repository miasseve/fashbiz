import { NextResponse } from "next/server";
import { requireApiKey, handlePreflight } from "@/lib/apiKeyMiddleware";
import { getAppRelease } from "@/lib/appRelease";

export { handlePreflight as OPTIONS };

/**
 * GET /api/public/app-release
 *
 * READ ONLY. What version of the iOS app is current, and what version is the
 * oldest still allowed. The mobile BFF calls this on the app's launch path, so
 * it answers from a cache and never waits long on Apple - see
 * `@/lib/appRelease`.
 *
 * `latest` is null when nothing is known (Apple unreachable and no override).
 * The app shows nothing in that case, which is the right answer: a shopper
 * should never be nagged on a guess.
 */
export async function GET(request) {
  const unauthorized = requireApiKey(request);
  if (unauthorized) return unauthorized;

  try {
    const release = await getAppRelease();
    // Short, and shared: the answer is the same for every shopper, and a stale
    // minute here is harmless next to a database read per app launch.
    return NextResponse.json(
      {
        latest: release.latest,
        minimum: release.minimum,
        storeUrl: release.storeUrl,
      },
      { headers: { "cache-control": "public, max-age=300, s-maxage=900" } },
    );
  } catch (error) {
    console.error("App release error:", error);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
