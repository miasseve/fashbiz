"use client";
import React, { useEffect, useState } from "react";
import { Spinner } from "@heroui/react";
import { MdVisibility, MdVisibilityOff, MdCheckCircle, MdCancel } from "react-icons/md";
import { toast } from "react-toastify";
import {
  setShopifyStorefrontPassword,
  hasShopifyStorefrontPassword,
} from "@/actions/siteSettingsActions";

const SettingsPage = () => {
  // Shopify storefront password — Shopify's launch/coming-soon password
  // wall. Stored here so Ree can auto-append ?password=... to every
  // storefront link it generates, instead of needing to disable the wall
  // in Shopify itself.
  const [passwordSet, setPasswordSet] = useState(false);
  const [passwordInput, setPasswordInput] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  // One-off: seed store opening hours from the Discover app's cached Google
  // Places data. Runs here rather than as a script because the live database
  // connection only exists in Vercel, behind an OTP that goes to the client.
  const [hoursBusy, setHoursBusy] = useState(false);
  const [hoursReport, setHoursReport] = useState(null);

  // What version of the iPhone app shoppers are told to run. Normally nothing
  // to do here: Ree reads the live App Store version from Apple itself, so the
  // prompt appears by itself when Apple approves a release. The two fields are
  // for the exceptions - see @/lib/appRelease.
  const [release, setRelease] = useState(null);
  const [releaseBusy, setReleaseBusy] = useState(false);
  const [overrideInput, setOverrideInput] = useState("");
  const [minimumInput, setMinimumInput] = useState("");

  const loadRelease = async (fresh = false) => {
    setReleaseBusy(true);
    try {
      const res = await fetch(`/api/admin/app-release${fresh ? "?fresh=1" : ""}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not read the app version");
      setRelease(data);
      // The box shows what is saved. On an explicit "Check Apple now" it is
      // filled with whatever Apple just said instead, so the answer can be
      // confirmed with Save rather than retyped by hand.
      if (fresh && data.appStoreVersion) {
        setOverrideInput(data.appStoreVersion);
      } else {
        setOverrideInput(data.savedVersion || "");
      }
      setMinimumInput(data.minimum || "");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setReleaseBusy(false);
    }
  };

  const saveRelease = async () => {
    setReleaseBusy(true);
    try {
      const res = await fetch("/api/admin/app-release", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ latestOverride: overrideInput, minimum: minimumInput }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save");
      setRelease(data);
      setOverrideInput(data.savedVersion || "");
      setMinimumInput(data.minimum || "");
      toast.success("Saved. Shoppers on an older version are offered it from now on.");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setReleaseBusy(false);
    }
  };

  useEffect(() => {
    loadRelease();
    // Read once when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Shop front photos sent from the Discover app for shops that already had
  // one. The first photo a shop gets goes live on its own; everything after
  // waits here, so nothing replaces a picture without someone agreeing to it.
  const [pending, setPending] = useState([]);
  const [pendingLoading, setPendingLoading] = useState(true);
  const [reviewingId, setReviewingId] = useState(null);

  const fetchPending = async () => {
    try {
      const res = await fetch("/api/admin/stores/pending-photos");
      const data = await res.json();
      if (res.ok) setPending(data.pending || []);
    } catch {
      /* the panel simply shows nothing waiting */
    } finally {
      setPendingLoading(false);
    }
  };

  useEffect(() => {
    fetchPending();
  }, []);

  const reviewPhoto = async (id, action) => {
    if (action === "reject" && !confirm("Delete this photo? The shop keeps the picture it has now.")) return;
    setReviewingId(id);
    try {
      const res = await fetch("/api/admin/stores/pending-photos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not save that");
        return;
      }
      toast.success(action === "approve" ? "Photo is now live on the shop" : "Photo deleted");
      setPending((list) => list.filter((p) => p.id !== id));
    } catch {
      toast.error("Could not save that");
    } finally {
      setReviewingId(null);
    }
  };

  // One-off: the shop front photographs rescued from the Discover app's
  // storage and re-uploaded to Ree's own Cloudinary.
  const [shopBusy, setShopBusy] = useState(false);
  const [shopReport, setShopReport] = useState(null);

  // Brand check. Read-only on purpose: it reports what is wrong and leaves
  // deciding what to do about it to a separate step that does not exist yet.
  const [brandBusy, setBrandBusy] = useState(false);
  const [brandReport, setBrandReport] = useState(null);

  const runBrandCheck = async () => {
    setBrandBusy(true);
    try {
      const res = await fetch("/api/admin/brand-backfill/preview?sample=12");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Check failed");
      setBrandReport(data);
      toast.success(
        `${data.counts.uploadedBeforeFixWithRealBrand} product(s) could be affected across ${data.counts.storesAffected} shop(s)`,
      );
    } catch (error) {
      toast.error(error.message || "Check failed");
    } finally {
      setBrandBusy(false);
    }
  };

  // The repair runs in batches because each product is two Shopify calls and a
  // route is stopped at 60 seconds. The loop lives here rather than on the
  // server for the same reason: each batch is its own short request.
  const [fixBusy, setFixBusy] = useState(false);
  const [fixReport, setFixReport] = useState(null);

  const runBrandFix = async (dryRun) => {
    if (
      !dryRun &&
      !confirm(
        "Write the brand onto these products in the shops' live Shopify stores?\n\nOnly two things change per product: the vendor becomes the brand, and the brand is added as a tag. Title, price, photos, description and stock are not touched. Nothing is written to Ree.",
      )
    ) {
      return;
    }

    setFixBusy(true);
    const totals = { fixed: 0, "already-correct": 0, skipped: 0, error: 0 };
    const problems = [];
    let cursor = null;
    let batches = 0;

    try {
      // Bounded so a bug upstream can never spin here forever: 114 products at
      // 20 a batch is 6 runs, and 40 is far beyond any real total.
      while (batches < 40) {
        const res = await fetch("/api/admin/brand-backfill/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cursor, dryRun }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Repair failed");

        batches += 1;
        for (const [k, v] of Object.entries(data.tally || {})) {
          totals[k] = (totals[k] || 0) + v;
        }
        // Failures first, and only a handful of skips after them. Skips run to
        // the hundreds and are expected (a shop on Ree's own shop, a product
        // with no real brand), so in batch order they pushed the few genuine
        // failures below the fold where nobody saw them.
        problems.push(
          ...(data.results || []).filter((r) => r.status === "error" || r.status === "skipped"),
        );
        problems.sort((a, b) => (a.status === "error" ? -1 : 0) - (b.status === "error" ? -1 : 0));
        setFixReport({ dryRun, totals: { ...totals }, problems: [...problems], running: true });

        if (data.done || !data.processed) break;
        cursor = data.nextCursor;
      }

      setFixReport({ dryRun, totals, problems, running: false });
      toast.success(
        dryRun
          ? `Dry run: ${totals.fixed || 0} product(s) would be fixed. Nothing was written.`
          : `Done. ${totals.fixed || 0} product(s) fixed.`,
      );
      runBrandCheck();
    } catch (error) {
      setFixReport({ dryRun, totals, problems, running: false, failed: error.message });
      toast.error(error.message || "Repair failed");
    } finally {
      setFixBusy(false);
    }
  };

  const runStorefrontImport = async (apply) => {
    if (apply && !confirm("Set these shop front photos on the live stores? Only the shop front photo is changed.")) return;
    setShopBusy(true);
    try {
      const res = await fetch("/api/admin/stores/import-storefronts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apply }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Import failed");
        return;
      }
      setShopReport(data);
      toast.success(apply ? `Set photos for ${data.written} store(s)` : `Preview: ${data.changes.length} store(s) would change`);
    } catch {
      toast.error("Import failed");
    } finally {
      setShopBusy(false);
    }
  };

  const runHoursImport = async (apply) => {
    if (apply && !confirm("Write these opening hours to the live stores? Only `openingHours` is changed, and only on stores listed in the preview.")) return;
    setHoursBusy(true);
    try {
      const res = await fetch("/api/admin/stores/import-hours", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apply }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Import failed");
        return;
      }
      setHoursReport(data);
      toast.success(apply ? `Saved hours for ${data.written} store(s)` : `Preview: ${data.changes.length} store(s) would change`);
    } catch {
      toast.error("Import failed");
    } finally {
      setHoursBusy(false);
    }
  };

  const fetchStatus = async () => {
    try {
      const res = await hasShopifyStorefrontPassword();
      if (res.status === 200) setPasswordSet(res.isSet);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, []);

  const handleSave = async () => {
    if (!passwordInput.trim()) return;
    setSaving(true);
    try {
      const res = await setShopifyStorefrontPassword(passwordInput);
      if (res.status === 200) {
        toast.success("Storefront password saved");
        setPasswordInput("");
        setPasswordSet(true);
      } else {
        toast.error(res.error || "Failed to save");
      }
    } catch {
      toast.error("Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    if (!confirm("Remove the stored storefront password? leStores AI-generated links will stop bypassing the Shopify password wall.")) return;
    setSaving(true);
    try {
      const res = await setShopifyStorefrontPassword("");
      if (res.status === 200) {
        toast.success("Storefront password removed");
        setPasswordSet(false);
      } else {
        toast.error(res.error || "Failed to remove");
      }
    } catch {
      toast.error("Failed to remove");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl font-bold sm:!pt-[30px] sm:!pr-[30px] sm:!pb-[20px] sm:!pl-[4px] p-1">
          Settings
        </h1>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <h3 className="text-2xl font-bold text-gray-900 mb-1">Shopify Storefront Password</h3>
        <p className="text-md text-gray-600 mb-4">
          If the Shopify storefront has a password wall enabled (Shopify's "coming soon" screen),
          enter it here — every webstore/product link leStores AI generates will automatically include it,
          so shared links open straight to the product instead of the password prompt.
        </p>

        {loading ? (
          <Spinner size="sm" />
        ) : (
          <>
            <div className="flex items-center gap-2 mb-4">
              {passwordSet ? (
                <span className="inline-flex items-center gap-1 text-md font-semibold text-green-700">
                  <MdCheckCircle /> Password is set
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-md font-semibold text-gray-400">
                  <MdCancel /> No password set
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
              <div className="flex-1">
                <label className="block text-md font-semibold text-gray-700 mb-1.5">
                  {passwordSet ? "Update password" : "Storefront password"}
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="Enter the Shopify storefront password"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-md pr-10 focus:outline-none focus:ring-2 focus:ring-gray-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    {showPassword ? <MdVisibilityOff /> : <MdVisibility />}
                  </button>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving || !passwordInput.trim()}
                  className="flex items-center gap-2 bg-gray-900 text-white text-md font-semibold px-5 py-2.5 rounded-lg hover:bg-gray-700 disabled:opacity-50 transition-colors"
                >
                  {saving ? <Spinner size="sm" color="white" /> : null}
                  Save
                </button>
                {passwordSet && (
                  <button
                    type="button"
                    onClick={handleClear}
                    disabled={saving}
                    className="text-md font-semibold text-red-600 border border-red-200 px-5 py-2.5 rounded-lg hover:bg-red-50 disabled:opacity-50 transition-colors"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* The notification bell's "photo waiting" links straight here, so it
          needs a target to scroll to. scroll-mt clears the sticky header. */}
      <div
        id="photos-waiting"
        className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 scroll-mt-[90px]"
      >
        <h3 className="text-2xl font-bold text-gray-900 mb-1">
          Photos Waiting for You
          {pending.length > 0 && (
            <span className="ml-2 inline-flex items-center justify-center bg-amber-100 text-amber-800 text-[14px] font-semibold rounded-full px-2.5 py-0.5 align-middle">
              {pending.length}
            </span>
          )}
        </h3>
        <p className="text-md text-gray-600 mb-4">
          When someone photographs a shop that already has a picture, the new one waits here
          instead of replacing it. Nothing on a shop changes until you choose.
        </p>

        {pendingLoading ? (
          <Spinner size="sm" />
        ) : pending.length === 0 ? (
          <p className="text-md text-gray-500">Nothing waiting.</p>
        ) : (
          <div className="space-y-5">
            {pending.map((p) => (
              <div key={p.id} className="border border-gray-200 rounded-lg p-4">
                <p className="font-semibold text-gray-900">{p.storeName}</p>
                {p.storeAddress && <p className="text-md text-gray-500 mb-3">{p.storeAddress}</p>}

                <div className="flex flex-wrap gap-4 mb-3">
                  <div>
                    <span className="block text-[13px] font-semibold text-gray-500 mb-1">Showing now</span>
                    {p.currentUrl ? (
                      <img
                        src={p.currentUrl}
                        alt="Current shop front"
                        className="w-[200px] h-[140px] object-cover rounded-lg border border-gray-200"
                      />
                    ) : (
                      <div className="w-[200px] h-[140px] rounded-lg border border-gray-200 bg-gray-50" />
                    )}
                  </div>
                  <div>
                    <span className="block text-[13px] font-semibold text-gray-500 mb-1">New photo</span>
                    <img
                      src={p.submittedUrl}
                      alt="Submitted shop front"
                      className="w-[200px] h-[140px] object-cover rounded-lg border border-amber-300"
                    />
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => reviewPhoto(p.id, "approve")}
                    disabled={reviewingId === p.id}
                    className="bg-gray-900 text-white text-md font-semibold px-5 py-2.5 rounded-lg hover:bg-gray-700 disabled:opacity-50 transition-colors"
                  >
                    Use the new photo
                  </button>
                  <button
                    type="button"
                    onClick={() => reviewPhoto(p.id, "reject")}
                    disabled={reviewingId === p.id}
                    className="text-md font-semibold text-red-600 border border-red-200 px-5 py-2.5 rounded-lg hover:bg-red-50 disabled:opacity-50 transition-colors"
                  >
                    Delete it
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <h3 className="text-2xl font-bold text-gray-900 mb-1">Shop Front Photos</h3>
        <p className="text-md text-gray-600 mb-4">
          Six shops have a real photograph of the shop itself, which until now only the
          Discover website could show. They now live in Ree&rsquo;s own image storage. This
          puts them on those shops, where they replace the stand-in picture the app is
          currently using. Preview first — nothing is saved until you click Save.
        </p>

        <div className="flex gap-2 mb-4">
          <button
            type="button"
            onClick={() => runStorefrontImport(false)}
            disabled={shopBusy}
            className="flex items-center gap-2 text-md font-semibold border border-gray-300 px-5 py-2.5 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors"
          >
            {shopBusy ? <Spinner size="sm" /> : null}
            Preview
          </button>
          <button
            type="button"
            onClick={() => runStorefrontImport(true)}
            disabled={shopBusy || !shopReport || shopReport.applied || shopReport.changes.length === 0}
            className="flex items-center gap-2 bg-gray-900 text-white text-md font-semibold px-5 py-2.5 rounded-lg hover:bg-gray-700 disabled:opacity-50 transition-colors"
          >
            {shopBusy ? <Spinner size="sm" color="white" /> : null}
            Save these photos
          </button>
        </div>

        {shopReport && (
          <div className="border border-gray-200 rounded-lg p-4 text-md">
            <p className="font-semibold mb-2">
              {shopReport.applied
                ? `Saved. ${shopReport.written} store(s) updated.`
                : `Preview — ${shopReport.changes.length} store(s) would change. Nothing saved yet.`}
            </p>
            <p className="text-gray-600 mb-2">
              {shopReport.matched} matched a real store · {shopReport.unchanged} already correct ·{" "}
              {shopReport.skipped} not found in Ree
            </p>
            {shopReport.changes.length > 0 && (
              <ul className="list-disc pl-5 text-gray-700">
                {shopReport.changes.map((c) => (
                  <li key={c.id}>
                    {c.name}
                    {c.replacing ? " (replacing an existing photo)" : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <h3 className="text-2xl font-bold text-gray-900 mb-1">Store Opening Hours</h3>
        <p className="text-md text-gray-600 mb-4">
          The iPhone app shows &ldquo;Hours not listed&rdquo; on every shop, because Ree has
          never held opening times of its own. This copies in the hours the Discover website
          already had — 35 shops. Preview first: it shows exactly which shops would change and
          saves nothing until you click Save. Only opening hours are touched. Afterwards, a
          shop editing its own hours always wins.
        </p>

        <div className="flex gap-2 mb-4">
          <button
            type="button"
            onClick={() => runHoursImport(false)}
            disabled={hoursBusy}
            className="flex items-center gap-2 text-md font-semibold border border-gray-300 px-5 py-2.5 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors"
          >
            {hoursBusy ? <Spinner size="sm" /> : null}
            Preview
          </button>
          <button
            type="button"
            onClick={() => runHoursImport(true)}
            disabled={hoursBusy || !hoursReport || hoursReport.applied || hoursReport.changes.length === 0}
            className="flex items-center gap-2 bg-gray-900 text-white text-md font-semibold px-5 py-2.5 rounded-lg hover:bg-gray-700 disabled:opacity-50 transition-colors"
          >
            {hoursBusy ? <Spinner size="sm" color="white" /> : null}
            Save these hours
          </button>
        </div>

        {hoursReport && (
          <div className="border border-gray-200 rounded-lg p-4 text-md">
            <p className="font-semibold mb-2">
              {hoursReport.applied
                ? `Saved. ${hoursReport.written} store(s) updated.`
                : `Preview — ${hoursReport.changes.length} store(s) would change. Nothing saved yet.`}
            </p>
            <p className="text-gray-600 mb-2">
              {hoursReport.matched} matched a real store · {hoursReport.unchanged} already correct ·{" "}
              {hoursReport.skipped} not found in Ree
            </p>
            {hoursReport.changes.length > 0 && (
              <ul className="list-disc pl-5 text-gray-700 max-h-64 overflow-auto">
                {hoursReport.changes.map((c) => (
                  <li key={c.id}>
                    {c.name}
                    {c.hadHours ? " (replacing existing hours)" : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div
        id="app-version"
        className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 scroll-mt-[90px]"
      >
        <h3 className="text-2xl font-bold text-gray-900 mb-1">iPhone App Version</h3>
        <p className="text-md text-gray-600 mb-3 bg-gray-50 border border-gray-200 rounded-lg p-3">
          <strong className="text-gray-900">
            After Apple approves a new version, type it in below and press Save.
          </strong>{" "}
          Anyone on an older version is then offered the update the next time they open the app.
          Ree also asks Apple on its own, but Apple&apos;s public listing is cached and has been
          hours behind a release — saving it here takes effect at once.
        </p>

        <div className="border border-gray-200 rounded-lg p-4 text-md mb-4">
          {release ? (
            <>
              <p className="mb-1">
                <span className="text-gray-600">On the App Store:</span>{" "}
                <strong>{release.appStoreVersion || "Apple did not answer"}</strong>{" "}
                <span className="text-gray-600">
                  {release.readFrom === "appStoreConnect"
                    ? "(asked Apple directly)"
                    : release.readFrom === "lookup"
                      ? "(from the public listing, which can lag a release)"
                      : ""}
                </span>
              </p>
              {!release.appStoreConnectConfigured && (
                <p className="text-amber-700 mb-1">
                  Reading the version from the public App Store listing, which is cached and
                  can be hours behind a release. Connecting Ree to App Store Connect would
                  make this exact — ask your developer.
                </p>
              )}
              {release.highestSeen && release.source === "remembered" && (
                <p className="text-amber-700 mb-1">
                  Apple is currently reporting an older version than it has before, so the
                  highest one seen ({release.highestSeen}) is being used instead.
                </p>
              )}
              <p className="mb-1">
                <span className="text-gray-600">Shoppers are offered:</span>{" "}
                <strong>{release.latest || "nothing — the app stays quiet"}</strong>
                {release.source === "override" && (
                  <span className="text-gray-600"> (the version saved below)</span>
                )}
              </p>
              <p>
                <span className="text-gray-600">Oldest version still allowed:</span>{" "}
                <strong>{release.minimum || "no limit — nobody is blocked"}</strong>
              </p>
            </>
          ) : (
            <p className="text-gray-600">Reading…</p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 mb-4">
          <div>
            <label htmlFor="app-override" className="block text-md font-semibold mb-1">
              Current version on the App Store
            </label>
            <input
              id="app-override"
              type="text"
              inputMode="decimal"
              value={overrideInput}
              onChange={(e) => setOverrideInput(e.target.value)}
              placeholder="e.g. 1.0.4"
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-md"
            />
            <p className="text-sm text-gray-600 mt-1">
              The version Apple has approved and released. Shoppers on anything older are
              offered the update. You do not have to clear it — if Apple later reports a newer
              one, the newer one wins.
            </p>
          </div>
          <div>
            <label htmlFor="app-minimum" className="block text-md font-semibold mb-1">
              Block anything older than
            </label>
            <input
              id="app-minimum"
              type="text"
              value={minimumInput}
              onChange={(e) => setMinimumInput(e.target.value)}
              placeholder="leave empty — block nobody"
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-md"
            />
            <p className="text-sm text-gray-600 mt-1">
              Shoppers on an older version cannot use the app until they update. Only for a build
              that is genuinely broken — leave this empty otherwise.
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => loadRelease(true)}
            disabled={releaseBusy}
            className="flex items-center gap-2 text-md font-semibold border border-gray-300 px-5 py-2.5 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors"
          >
            {releaseBusy ? <Spinner size="sm" /> : null}
            Check Apple now
          </button>
          <button
            type="button"
            onClick={saveRelease}
            disabled={releaseBusy}
            className="flex items-center gap-2 bg-gray-900 text-white text-md font-semibold px-5 py-2.5 rounded-lg hover:bg-gray-700 disabled:opacity-50 transition-colors"
          >
            Save
          </button>
        </div>
      </div>

      <div
        id="brand-check"
        className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 scroll-mt-[90px]"
      >
        <h3 className="text-2xl font-bold text-gray-900 mb-1">Brand Check</h3>
        <p className="text-md text-gray-600 mb-3 bg-gray-50 border border-gray-200 rounded-lg p-3">
          You do not need to run this. Every morning Ree checks the products uploaded in the last
          two days, puts right any that reached Shopify without their brand, and only tells you if
          it found something. This is here for when you want to look yourself.
        </p>
        <p className="text-md text-gray-600 mb-4">
          For a product to appear under its brand on a shop&rsquo;s website, Shopify needs the
          brand written on the product. Older Ree uploads wrote the shop&rsquo;s name instead, so
          they show up under no brand at all. That was fixed on 8 December, but only for uploads
          made since. This checks how many older products are still affected.{" "}
          <strong>It only looks. Nothing is changed, in Ree or in Shopify.</strong>
        </p>

        <div className="flex gap-2 mb-4">
          <button
            type="button"
            onClick={runBrandCheck}
            disabled={brandBusy}
            className="flex items-center gap-2 text-md font-semibold border border-gray-300 px-5 py-2.5 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors"
          >
            {brandBusy ? <Spinner size="sm" /> : null}
            Check
          </button>
          <button
            type="button"
            onClick={() => runBrandFix(true)}
            disabled={brandBusy || fixBusy || !brandReport}
            className="flex items-center gap-2 text-md font-semibold border border-gray-300 px-5 py-2.5 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors"
          >
            {/* Only this button's own spinner. Showing `fixBusy` on both made
                a dry run look as though it had started the real repair too. */}
            {fixBusy && fixReport?.dryRun ? <Spinner size="sm" /> : null}
            Dry run
          </button>
          <button
            type="button"
            onClick={() => runBrandFix(false)}
            disabled={brandBusy || fixBusy || !brandReport}
            className="flex items-center gap-2 bg-gray-900 text-white text-md font-semibold px-5 py-2.5 rounded-lg hover:bg-gray-700 disabled:opacity-50 transition-colors"
          >
            {fixBusy && fixReport && !fixReport.dryRun ? <Spinner size="sm" color="white" /> : null}
            Fix them
          </button>
        </div>

        {fixReport && (
          <div className="border border-gray-200 rounded-lg p-4 text-md mb-4">
            <p className="font-semibold mb-1">
              {fixReport.running
                ? "Working…"
                : fixReport.failed
                  ? `Stopped: ${fixReport.failed}`
                  : fixReport.dryRun
                    ? "Dry run finished. Nothing was written."
                    : "Finished."}
            </p>
            <p className="text-gray-600">
              {fixReport.totals.fixed || 0} {fixReport.dryRun ? "would be fixed" : "fixed"} ·{" "}
              {fixReport.totals["already-correct"] || 0} already correct ·{" "}
              {fixReport.totals.skipped || 0} skipped · {fixReport.totals.error || 0} failed
            </p>
            {fixReport.problems.length > 0 && (
              <>
                {fixReport.problems.some((p) => p.status === "error") && (
                  <p className="text-[13px] text-gray-500 mt-2">
                    Failures are listed first. &ldquo;Skipped&rdquo; is expected and usually means
                    the shop has no Shopify of its own, or the product has no real brand.
                  </p>
                )}
                <ul className="list-disc pl-5 text-gray-700 max-h-40 overflow-auto mt-2">
                  {fixReport.problems.map((p) => (
                    <li
                      key={p.productId}
                      className={p.status === "error" ? "text-red-600 font-medium" : undefined}
                    >
                      {p.title} ({p.store}) — {p.status}: {p.reason}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        {brandReport && (
          <div className="border border-gray-200 rounded-lg p-4 text-md">
            <p className="font-semibold mb-2">
              {brandReport.counts.fixable} product(s) can actually be fixed
              {brandReport.estimatedNeedingFix != null &&
                ` — around ${brandReport.estimatedNeedingFix} of them still need it`}
              .
            </p>
            <p className="text-gray-600 mb-3">
              {brandReport.counts.uploadedBeforeFixWithRealBrand} old product(s) have a brand
              across {brandReport.counts.storesAffected} shop(s), but{" "}
              <strong>{brandReport.counts.onBaseStore} of them sit on Ree&rsquo;s own shop</strong>{" "}
              because those shops have no Shopify of their own. Brand tags are deliberately never
              written there, so those cannot be repaired and are not counted above. Only{" "}
              {brandReport.counts.storesWithOwnShopify} shop(s) have their own Shopify.
            </p>
            <p className="text-gray-600 mb-3">
              {brandReport.counts.uploadedAfterFix} uploaded since the fix are already fine ·
              checked {brandReport.sample.checked} for real:{" "}
              {brandReport.sample.tally["needs-fixing"] || 0} need it,{" "}
              {brandReport.sample.tally["already-correct"] || 0} already correct,{" "}
              {brandReport.sample.tally["could-not-check"] || 0} could not be checked
            </p>

            {brandReport.stores.length > 0 && (
              <>
                <p className="font-semibold mb-1">By shop</p>
                <ul className="list-disc pl-5 text-gray-700 max-h-40 overflow-auto mb-3">
                  {brandReport.stores.map((s) => (
                    <li key={s.storeId}>
                      {s.storeName} — {s.count}
                      {s.ownShopify ? (
                        <span className="text-green-700 font-semibold"> · own Shopify, fixable</span>
                      ) : (
                        <span className="text-gray-400"> · on Ree&rsquo;s shop, cannot fix</span>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}

            {brandReport.checked.length > 0 && (
              <>
                <p className="font-semibold mb-1">What we actually found on Shopify</p>
                <ul className="pl-0 text-gray-700 max-h-56 overflow-auto space-y-1">
                  {brandReport.checked.map((c) => (
                    <li key={c.productId} className="border-b border-gray-100 pb-1">
                      <span
                        className={
                          c.verdict === "needs-fixing"
                            ? "text-red-600 font-semibold"
                            : c.verdict === "already-correct"
                              ? "text-green-700 font-semibold"
                              : "text-gray-400 font-semibold"
                        }
                      >
                        {c.verdict === "needs-fixing"
                          ? "Needs it"
                          : c.verdict === "already-correct"
                            ? "Already fine"
                            : "Can't check"}
                      </span>{" "}
                      — {c.title} ({c.store}): brand is &ldquo;{c.brandInRee}&rdquo;
                      {c.vendorOnShopify !== undefined &&
                        `, Shopify says "${c.vendorOnShopify || "(empty)"}"`}
                      {c.detail ? ` — ${c.detail}` : ""}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default SettingsPage;
