import dbConnect from "@/lib/db";
import Account from "@/models/Account";
import User from "@/models/User";
import Product from "@/models/Product";

/**
 * Everything the Add Product page needs before it can show, in as few
 * database round trips as possible.
 *
 * The page used to call getUserProductCount(), checkStripeIsConnected() and
 * getUser() one after another. Between them that was 5–7 database calls in a
 * row (the store's user record 3 times, its Account twice, the product count up
 * to twice), and with the server in the US and the database in Mumbai every
 * call costs ~0.2s — so the spinner sat there for 1–2s on every click.
 *
 * This does the same checks with the same answers, in 2 round trips:
 *   1. the user + their Account record(s), side by side
 *   2. the product count(s) needed (+ the demo→live mode fix), side by side
 *
 * The three original functions are untouched — other screens still use them.
 *
 * @returns {{
 *   productCount: { status: 200, count: number, isDemo: boolean, demoLimitReached: boolean },
 *   stripeResponse: { status: number, error?: string },
 *   user: { isActive?: boolean, productLimitUpsell?: object } | null,
 * }}
 */
export async function getAddProductPageData(userId) {
  if (!userId) throw new Error("User is not authenticated");

  await dbConnect();

  // ── Trip 1 ──────────────────────────────────────────────────────────────
  // All of the store's Account records (normally exactly one). The old code
  // looked them up two ways — findOne({userId}) and findOne({userId, mode:
  // "demo"}) — so both are picked from this one list, in the same order a
  // findOne would have returned them.
  const [user, accounts] = await Promise.all([
    User.findById(userId).select("isActive productLimitUpsell").lean(),
    Account.find({ userId }).lean(),
  ]);

  const isActive = !!user?.isActive;
  const account = accounts[0] || null; // = checkStripeIsConnected's Account.findOne({ userId })
  const demoAccount = accounts.find((a) => a.mode === "demo") || null; // = getUserProductCount's

  // Same rule as getUserProductCount: count only demo products while the store
  // is in free demo mode (no Stripe account id, no plan).
  const countDemoOnly = !!(demoAccount && !demoAccount.accountId && !isActive);

  const stripeComplete = !!(account?.accountId && account?.isAccountComplete);
  // checkStripeIsConnected's demo-limit check — only matters in this case.
  const stripeNeedsDemoCount = !!(account && !stripeComplete && account.mode === "demo" && !isActive);

  // ── Trip 2 ──────────────────────────────────────────────────────────────
  const needDemoCount = countDemoOnly || stripeNeedsDemoCount;
  const [demoCount, allCount] = await Promise.all([
    needDemoCount ? Product.countDocuments({ userId, isDemo: true }) : null,
    countDemoOnly ? null : Product.countDocuments({ userId }),
    // checkStripeIsConnected also flips a fully connected store out of "demo".
    stripeComplete && account.mode === "demo"
      ? Account.updateOne({ _id: account._id }, { $set: { mode: "live" } })
      : null,
  ]);

  const productCount = countDemoOnly
    ? {
        status: 200,
        count: demoCount,
        isDemo: true,
        demoLimitReached: demoCount >= demoAccount.demoProductLimit,
      }
    : { status: 200, count: allCount, isDemo: false, demoLimitReached: false };

  // Same order of checks and the same messages as checkStripeIsConnected.
  // (Its `data` field — the whole Account as JSON — is left out: the page
  // only ever reads `status`, and it doesn't need to travel to the browser.)
  let stripeResponse;
  if (!account) {
    stripeResponse = {
      status: 404,
      error: "Please connect your stripe account for secure payment processing.",
    };
  } else if (stripeComplete) {
    stripeResponse = { status: 200 };
  } else if (stripeNeedsDemoCount && demoCount >= account.demoProductLimit) {
    stripeResponse = {
      status: 400,
      error:
        "You've reached your free demo limit. Subscribe to a plan to upload more products and go live.",
    };
  } else if (!account.isAccountComplete) {
    stripeResponse = { status: 400, error: "Stripe is not connected please fill all the details" };
  } else {
    stripeResponse = { status: 200 };
  }

  return { productCount, stripeResponse, user: user || null };
}
