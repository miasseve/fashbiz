"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Spinner } from "@heroui/react";
import { toast } from "react-toastify";
import CompareCard from "./CompareCard";

// Plain-language names for each measured step, in page order. `who` says
// where it was measured: the store's browser or our server.
const STEPS = [
  { key: "clientUploadMs", label: "Photo upload (all photos)", who: "Browser" },
  { key: "clientAiWaitMs", label: "Waiting for the AI (after Next)", who: "Browser", headline: true },
  { key: "clientPriceMs", label: "Price suggestion", who: "Browser" },
  { key: "routeMs", label: "Server: whole AI request", who: "Server", headline: true },
  { key: "uploadMs", label: "Server: photo upload (Discover only)", who: "Server" },
  { key: "dbMs", label: "Database connect", who: "Server" },
  { key: "fabricsMs", label: "Fabric list", who: "Server" },
  { key: "collectionsMs", label: "Store's Shopify categories", who: "Server" },
  { key: "visionMs", label: "AI reading the photos", who: "Server" },
  { key: "similarMs", label: "Similar products search", who: "Server" },
  { key: "refineMs", label: "AI \"polish\" round (when it runs)", who: "Server" },
];

const REGION_NAMES = {
  iad1: "Washington, D.C. (US)",
  bom1: "Mumbai (India)",
  fra1: "Frankfurt (Germany)",
  arn1: "Stockholm (Sweden)",
  cdg1: "Paris (France)",
  lhr1: "London (UK)",
  dub1: "Dublin (Ireland)",
};

const isoDay = (d) => d.toISOString().slice(0, 10);
const secs = (ms) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`);
const regionName = (r) => (REGION_NAMES[r] ? `${REGION_NAMES[r]} · ${r}` : r || "unknown");

function summaryText(data) {
  const lines = [
    `AI add-product speed — ${data.from.slice(0, 10)} to ${new Date(new Date(data.to).getTime() - 1).toISOString().slice(0, 10)} (${data.source})`,
  ];
  for (const r of data.regions) {
    lines.push(
      "",
      `Server region: ${regionName(r.region)} — ${r.runs} uploads${r.failed ? `, ${r.failed} failed` : ""}` +
        (r.earlyRuns ? `, AI started early in ${r.earlyRuns}` : "") +
        (r.lightRuns ? `, light photos in ${r.lightRuns}` : "")
    );
    for (const s of STEPS) {
      const v = r.steps[s.key];
      if (!v || !v.count) continue;
      lines.push(`- ${s.label}: typical ${secs(v.p50)}, slow ${secs(v.p90)} (${v.count})`);
    }
  }
  if (!data.regions.length) lines.push("", "No uploads in this period.");
  return lines.join("\n");
}

const AiSpeedPage = () => {
  const today = useMemo(() => new Date(), []);
  const [from, setFrom] = useState(isoDay(new Date(today.getTime() - 7 * 864e5)));
  const [to, setTo] = useState(isoDay(today));
  const [source, setSource] = useState("dashboard");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ from, to, source });
      const res = await fetch(`/api/admin/ai-speed?${params}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load");
      setData(json);
    } catch (err) {
      toast.error(err.message || "Failed to load speed data");
    } finally {
      setLoading(false);
    }
  }, [from, to, source]);

  useEffect(() => {
    load();
  }, [load]);

  const copySummary = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(summaryText(data));
      toast.success("Summary copied");
    } catch {
      toast.error("Could not copy — select the text manually");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl font-bold sm:!pt-[30px] sm:!pr-[30px] sm:!pb-[20px] sm:!pl-[4px] p-1">AI Speed</h1>
        <p className="text-base text-gray-600 px-1 -mt-4">
          How long each step of adding a product takes. &quot;Typical&quot; is the median (half of uploads are
          faster); &quot;Slow&quot; is what the slowest 1 in 10 uploads take.
        </p>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl shadow-sm p-4 flex flex-wrap items-end gap-4">
        <label className="text-sm">
          <span className="block text-gray-500 mb-1">From</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="border rounded-lg px-3 py-2" />
        </label>
        <label className="text-sm">
          <span className="block text-gray-500 mb-1">To (incl.)</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="border rounded-lg px-3 py-2" />
        </label>
        <label className="text-sm">
          <span className="block text-gray-500 mb-1">Where</span>
          <select value={source} onChange={(e) => setSource(e.target.value)} className="border rounded-lg px-3 py-2">
            <option value="dashboard">Store dashboard</option>
            <option value="discover">Discover app</option>
            <option value="try">Try-it-free (guests)</option>
            <option value="all">All</option>
          </select>
        </label>
        <button
          onClick={copySummary}
          disabled={!data || loading}
          className="ml-auto px-4 py-2 rounded-lg font-semibold text-white bg-black hover:bg-gray-800 disabled:opacity-50"
        >
          Copy summary
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center items-center h-[40vh]">
          <Spinner size="lg" color="success" />
        </div>
      ) : !data || data.regions.length === 0 ? (
        <div className="bg-white rounded-xl shadow-sm p-8 text-center text-gray-500">
          No uploads measured in this period yet.
        </div>
      ) : (
        data.regions.map((r) => (
          <div key={r.region} className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b flex flex-wrap gap-x-6 gap-y-1 items-baseline">
              <h2 className="text-lg font-bold text-gray-900">Server: {regionName(r.region)}</h2>
              <span className="text-sm text-gray-600">{r.runs} uploads</span>
              {r.failed > 0 && <span className="text-sm text-red-600">{r.failed} failed</span>}
              <span className="text-sm text-gray-600">~{r.avgImages} photos each</span>
              <span className="text-sm text-gray-600">polish round ran in {r.refinedRuns}</span>
              {r.earlyRuns > 0 && (
                <span className="text-sm text-gray-600">AI started early in {r.earlyRuns}</span>
              )}
              {r.lightRuns > 0 && (
                <span className="text-sm text-gray-600">light photos in {r.lightRuns}</span>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500">
                  <tr>
                    <th className="text-left px-5 py-2 font-medium">Step</th>
                    <th className="text-left px-3 py-2 font-medium">Measured in</th>
                    <th className="text-right px-3 py-2 font-medium">Typical</th>
                    <th className="text-right px-3 py-2 font-medium">Slow</th>
                    <th className="text-right px-5 py-2 font-medium">Uploads</th>
                  </tr>
                </thead>
                <tbody>
                  {STEPS.filter((s) => r.steps[s.key]?.count).map((s) => {
                    const v = r.steps[s.key];
                    return (
                      <tr key={s.key} className={`border-t ${s.headline ? "font-semibold bg-amber-50/40" : ""}`}>
                        <td className="px-5 py-2 text-gray-900">{s.label}</td>
                        <td className="px-3 py-2 text-gray-500">{s.who}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{secs(v.p50)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{secs(v.p90)}</td>
                        <td className="px-5 py-2 text-right tabular-nums text-gray-500">{v.count}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}

      {/* Latest individual uploads, for spot checks */}
      {!loading && data?.recent?.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm overflow-hidden">
          <h2 className="px-5 py-4 border-b text-lg font-bold text-gray-900">Latest uploads</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500">
                <tr>
                  <th className="text-left px-5 py-2 font-medium">When</th>
                  <th className="text-left px-3 py-2 font-medium">Where</th>
                  <th className="text-left px-3 py-2 font-medium">Region</th>
                  <th className="text-right px-3 py-2 font-medium">Photos</th>
                  <th className="text-right px-3 py-2 font-medium">Upload</th>
                  <th className="text-right px-3 py-2 font-medium">AI wait</th>
                  <th className="text-right px-3 py-2 font-medium">AI reading</th>
                  <th className="text-right px-5 py-2 font-medium">Server total</th>
                </tr>
              </thead>
              <tbody>
                {data.recent.map((u) => (
                  <tr key={u.id} className={`border-t ${u.ok ? "" : "text-red-600"}`}>
                    <td className="px-5 py-2 whitespace-nowrap">{new Date(u.at).toLocaleString()}</td>
                    <td className="px-3 py-2">{u.source}{u.ok ? "" : " (failed)"}</td>
                    <td className="px-3 py-2">{u.region || "—"}</td>
                    <td className="px-3 py-2 text-right">{u.images}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{secs(u.client.uploadMs)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{secs(u.client.aiWaitMs)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{secs(u.server.visionMs)}</td>
                    <td className="px-5 py-2 text-right tabular-nums">{secs(u.server.routeMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Light-photos switch + side-by-side AI test (speed fix 6, step 3 models) */}
      <CompareCard />
    </div>
  );
};

export default AiSpeedPage;
