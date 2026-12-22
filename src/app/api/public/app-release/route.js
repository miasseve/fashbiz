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
    // Never `public`, never `s-maxage`. This route is gated by the API key, and
    // on Vercel a publicly cacheable response is held at the edge and served to
    // anyone who asks - which is exactly what happened on the first deploy:
    // the BFF's authenticated call was cached, and a request with no key at all
    // got a 200 off the CDN. A key that can be skipped by arriving second is
    // not a key. Nothing is lost by this: the Apple lookup is already cached
    // for half an hour in-process by @/lib/appRelease, and the BFF route in
    // front of this does the public caching.
    return NextResponse.json(
      {
        latest: release.latest,
        minimum: release.minimum,
        storeUrl: release.storeUrl,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    console.error("App release error:", error);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
