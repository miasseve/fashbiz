"use client";
import React, { useEffect, useState } from "react";
import { Spinner } from "@heroui/react";
import { toast } from "react-toastify";

// Admin → AI Speed: the "light photos" switch and the side-by-side AI test.
// Talks to /api/admin/ai-compare. Test runs never reach the speed report.

const secs = (ms) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`);
const sum = (arr) => (arr || []).reduce((a, b) => a + (b || 0), 0);

const TIME_ROWS = [
  ["Whole AI run", (r) => r.ms],
  ["AI reading the photos", (r) => r.timings?.visionMs],
  ["Similar products search", (r) => r.timings?.similarMs],
  ["AI \"polish\" round", (r) => (r.refined ? r.timings?.refineMs : null)],
  ["Store's Shopify categories", (r) => r.timings?.collectionsMs],
];

const ANSWER_ROWS = [
  ["Title", "title"],
  ["Brand", "brand"],
  ["Size", "size"],
  ["Category", "category"],
  ["Subcategory", "subcategory"],
  ["Color", "color"],
  ["Fabric", "fabric"],
  ["Condition", "condition"],
  ["Price on tag", "price_tag"],
  ["Store category", "store_category"],
  ["Confidence", "confidence"],
  ["Description", "description"],
];

const show = (v) => (v == null || v === "" ? "—" : String(v));
const setupName = (s) => `${s.light ? "Light photos" : "Full photos"} · ${s.model}`;

function resultText(res) {
  const [a, b] = res.results;
  const lines = [
    `AI test on "${res.product.title}" (${res.product.photos.length} photos)`,
    `Photo size sent to the AI: full ${sum(res.photoKb.full)} KB, light ${sum(res.photoKb.light)} KB`,
    "",
    `A = ${setupName(a)}   B = ${setupName(b)}`,
  ];
  for (const [label, get] of TIME_ROWS) lines.push(`${label}: A ${secs(get(a))} | B ${secs(get(b))}`);
  lines.push("");
  for (const [label, key] of ANSWER_ROWS.slice(0, -1)) {
    const va = show(a.answer?.[key]);
    const vb = show(b.answer?.[key]);
    lines.push(`${label}: ${va === vb ? `same (${va})` : `A ${va} | B ${vb}`}`);
  }
  return lines.join("\n");
}

const SetupPicker = ({ name, value, onChange, models }) => (
  <div className="flex flex-wrap items-end gap-3">
    <span className="font-semibold w-6">{name}</span>
    <label className="text-sm">
      <span className="block text-gray-500 mb-1">Photos</span>
      <select
        value={value.light ? "light" : "full"}
        onChange={(e) => onChange({ ...value, light: e.target.value === "light" })}
        className="border rounded-lg px-3 py-2"
      >
        <option value="full">Full (as today)</option>
        <option value="light">Light (1024px)</option>
      </select>
    </label>
    <label className="text-sm">
      <span className="block text-gray-500 mb-1">AI model</span>
      <select
        value={value.model}
        onChange={(e) => onChange({ ...value, model: e.target.value })}
        className="border rounded-lg px-3 py-2"
      >
        {models.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
    </label>
  </div>
);

const CompareCard = () => {
  const [info, setInfo] = useState(null);
  const [switching, setSwitching] = useState(false);
  const [productId, setProductId] = useState("");
  const [a, setA] = useState({ light: false, model: "gpt-4o-mini" });
  const [b, setB] = useState({ light: true, model: "gpt-4o-mini" });
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [tested, setTested] = useState(() => new Set());

  useEffect(() => {
    fetch("/api/admin/ai-compare")
      .then((r) => r.json())
      .then((data) => {
        if (data.error) throw new Error(data.error);
        setInfo(data);
        setA((s) => ({ ...s, model: data.defaultModel }));
        setB((s) => ({ ...s, model: data.defaultModel }));
      })
      .catch((err) => toast.error(err.message || "Could not load the AI test tool"));
  }, []);

  const toggleLight = async () => {
    const next = !info.lightPhotos;
    const ok = window.confirm(
      next
        ? "Turn ON light photos for every upload? The AI will get a 1024px copy of each photo. Takes effect within a minute."
        : "Turn OFF light photos? Every upload goes back to sending the full photos."
    );
    if (!ok) return;
    setSwitching(true);
    try {
      const res = await fetch("/api/admin/ai-compare", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lightPhotos: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      setInfo((i) => ({ ...i, lightPhotos: data.lightPhotos }));
      toast.success(`Light photos ${data.lightPhotos ? "ON" : "OFF"}`);
    } catch (err) {
      toast.error(err.message || "Could not change the switch");
    } finally {
      setSwitching(false);
    }
  };

  const run = async () => {
    const id = productId.trim();
    if (!id) {
      toast.error("Pick a product first");
      return;
    }
    setRunning(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/ai-compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: id, a, b }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Test failed");
      setResult(data);
      setTested((prev) => new Set(prev).add(id));
    } catch (err) {
      toast.error(err.message || "Test failed");
    } finally {
      setRunning(false);
    }
  };

  const copyResult = async () => {
    try {
      await navigator.clipboard.writeText(resultText(result));
      toast.success("Result copied");
    } catch {
      toast.error("Could not copy — select the text manually");
    }
  };

  if (!info) {
    return (
      <div className="bg-white rounded-xl shadow-sm p-6 flex justify-center">
        <Spinner size="sm" color="success" />
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl shadow-sm p-4 space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold">Test AI setups</h2>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-sm text-gray-600">
            Light photos for every upload:{" "}
            <strong className={info.lightPhotos ? "text-green-700" : "text-gray-800"}>
              {info.lightPhotos ? "ON" : "OFF"}
            </strong>
          </span>
          <button
            onClick={toggleLight}
            disabled={switching}
            className="px-3 py-1.5 rounded-lg text-sm font-semibold border hover:bg-gray-50 disabled:opacity-50"
          >
            {info.lightPhotos ? "Turn off" : "Turn on"}
          </button>
        </div>
      </div>

      <p className="text-sm text-gray-600">
        Runs the AI on one product&apos;s photos with two setups at the same time and shows the time and the answers
        side by side. Nothing is saved to the product or the speed report. Each test is a normal AI call (a fraction of
        a cent). For a fair photo-size result, test each product only once — the second time, the light copies already
        exist and load faster than they would for a new upload.
      </p>

      <div>
        <span className="block text-sm text-gray-500 mb-2">Product (newest first)</span>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[260px] overflow-y-auto">
          {info.recent.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setProductId(p.id)}
              className={`flex items-center gap-3 p-2 rounded-lg border text-left ${
                productId === p.id ? "border-black bg-gray-50" : "border-gray-200 hover:bg-gray-50"
              }`}
            >
              {p.thumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.thumb} alt="" className="w-12 h-12 rounded object-cover shrink-0" />
              ) : (
                <div className="w-12 h-12 rounded bg-gray-100 shrink-0" />
              )}
              <span className="min-w-0">
                <span className="block text-sm font-medium truncate">{p.title}</span>
                <span className="block text-xs text-gray-500 truncate">
                  {p.store || "—"} · {p.photos} photo{p.photos === 1 ? "" : "s"}
                  {tested.has(p.id) ? " · tested" : ""}
                </span>
              </span>
            </button>
          ))}
        </div>
        <label className="text-sm block mt-2">
          <span className="text-gray-500">or product id: </span>
          <input
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            placeholder="e.g. 6a1f…"
            className="border rounded-lg px-3 py-1.5 w-[260px]"
          />
        </label>
      </div>

      <div className="space-y-3">
        <SetupPicker name="A" value={a} onChange={setA} models={info.models} />
        <SetupPicker name="B" value={b} onChange={setB} models={info.models} />
      </div>

      <button
        onClick={run}
        disabled={running || !productId.trim()}
        className="px-4 py-2 rounded-lg font-semibold text-white bg-black hover:bg-gray-800 disabled:opacity-50"
      >
        {running ? "Running both…" : "Run test"}
      </button>

      {running && (
        <div className="flex items-center gap-3 text-sm text-gray-600">
          <Spinner size="sm" color="success" /> The AI is reading the photos with both setups (about 5–20 seconds)…
        </div>
      )}

      {result && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600">
            <span>
              <strong>{result.product.title}</strong> · {result.product.photos.length} photos
            </span>
            <span>
              Photo size sent to the AI: full {sum(result.photoKb.full)} KB · light {sum(result.photoKb.light)} KB
            </span>
            <button onClick={copyResult} className="ml-auto px-3 py-1.5 rounded-lg text-sm font-semibold border hover:bg-gray-50">
              Copy result
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-500 border-b">
                  <th className="py-2 pr-4 font-medium" />
                  {result.results.map((r, i) => (
                    <th key={i} className="py-2 pr-4 font-medium">
                      {i === 0 ? "A" : "B"} · {setupName(r)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.results.some((r) => !r.ok) && (
                  <tr className="border-b">
                    <td className="py-2 pr-4 text-red-600">Error</td>
                    {result.results.map((r, i) => (
                      <td key={i} className="py-2 pr-4 text-red-600">
                        {r.ok ? "—" : r.error}
                      </td>
                    ))}
                  </tr>
                )}
                {TIME_ROWS.map(([label, get]) => (
                  <tr key={label} className="border-b">
                    <td className="py-2 pr-4 text-gray-600">{label}</td>
                    {result.results.map((r, i) => (
                      <td key={i} className="py-2 pr-4 font-semibold">
                        {secs(get(r))}
                      </td>
                    ))}
                  </tr>
                ))}
                {ANSWER_ROWS.map(([label, key]) => {
                  const values = result.results.map((r) => show(r.answer?.[key]));
                  const differs = values[0] !== values[1];
                  return (
                    <tr key={key} className={`border-b ${differs ? "bg-amber-50" : ""}`}>
                      <td className="py-2 pr-4 text-gray-600 align-top">{label}</td>
                      {values.map((v, i) => (
                        <td key={i} className="py-2 pr-4 align-top">
                          {v}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500">Rows in yellow are where the two setups answered differently.</p>
        </div>
      )}
    </div>
  );
};

export default CompareCard;
