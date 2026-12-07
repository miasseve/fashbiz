"use client";
import { useEffect, useState } from "react";

/**
 * The "AI is analyzing your photos" screen.
 *
 * The wait is a single AI call, so there is no real per-step progress to show.
 * Instead the screen shows the AI at work on the store's OWN photo: a scan
 * line moving over it, a progress bar that fills steadily (it only reaches
 * 100% when the answer is in — the screen simply closes then), and the
 * details the AI looks for, highlighted one after another. The step text from
 * the server ("Reading your photos…") stays underneath.
 *
 * Used by the dashboard add-product and the "try it free" flow.
 */

// Same words as the form fields the AI fills in.
const LOOKING_FOR = ["Brand", "Size", "Fabric", "Color", "Condition"];

// Most answers arrive within ~5–15s. The bar eases towards 92% on that clock
// and never claims to be finished before the answer is actually there.
const EASE_MS = 7000;
const MAX_PCT = 92;
const PHASE_FLOOR = { starting: 4, reading: 12, similar: 60, refining: 75, finishing: 95 };

/** A small display copy of a Cloudinary photo (any other URL is used as is). */
function displayUrl(url) {
  if (typeof url !== "string") return url;
  const marker = "/image/upload/";
  const at = url.indexOf(marker);
  if (at < 0 || !url.startsWith("https://res.cloudinary.com/")) return url;
  return `${url.slice(0, at + marker.length)}c_limit,w_720,h_720,q_auto/${url.slice(at + marker.length)}`;
}

export default function AiScanLoader({
  images = [],
  phase = "starting",
  phaseText = "",
  title = "AI is analyzing your photos",
  startedAt = null, // performance.now() of when the AI run started (it may have started early)
}) {
  const photos = images.filter((img) => img?.url).slice(0, 4);
  const [active, setActive] = useState(0);
  const [pct, setPct] = useState(PHASE_FLOOR.starting);
  const [mountedAt] = useState(() => (typeof performance !== "undefined" ? performance.now() : 0));

  // What the AI is looking at, one after another.
  useEffect(() => {
    const id = setInterval(() => setActive((i) => (i + 1) % LOOKING_FOR.length), 1100);
    return () => clearInterval(id);
  }, []);

  // Progress: time since the AI started, eased, never below the current step.
  useEffect(() => {
    const from = startedAt ?? mountedAt;
    const tick = () => {
      const elapsed = Math.max(0, performance.now() - from);
      const timePct = MAX_PCT * (1 - Math.exp(-elapsed / EASE_MS));
      setPct((prev) => Math.max(prev, timePct, PHASE_FLOOR[phase] ?? 0));
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [startedAt, mountedAt, phase]);

  const [main, ...rest] = photos;

  return (
    <div className="flex min-h-[70vh] items-center justify-center px-4 py-10">
      <style>{`
        @keyframes ai-scan { 0% { top: -12%; } 100% { top: 100%; } }
        @keyframes ai-glow { 0%, 100% { opacity: .55; } 50% { opacity: 1; } }
        @keyframes ai-shimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(250%); } }
        .ai-scan-line { animation: ai-scan 2.2s cubic-bezier(.45,.05,.55,.95) infinite alternate; }
        .ai-corner { animation: ai-glow 1.6s ease-in-out infinite; }
        .ai-bar-shimmer { animation: ai-shimmer 1.4s linear infinite; }
        @media (prefers-reduced-motion: reduce) {
          .ai-scan-line, .ai-corner, .ai-bar-shimmer { animation: none; }
        }
      `}</style>

      <div className="w-full max-w-[420px] rounded-2xl bg-white p-5 shadow-xl">
        {main ? (
          <div className="relative mx-auto aspect-[4/5] w-full max-w-[300px] overflow-hidden rounded-xl bg-gray-100">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={displayUrl(main.url)} alt="" className="h-full w-full object-cover" />
            {/* soft tint so the scan line reads on light photos too */}
            <div className="absolute inset-0 bg-gradient-to-b from-black/0 via-black/0 to-black/10" />
            {/* the scan line */}
            <div className="ai-scan-line absolute left-0 right-0 h-[12%]">
              <div className="h-full w-full bg-gradient-to-b from-transparent via-[#ff7dc3]/35 to-transparent" />
              <div className="absolute left-0 right-0 top-1/2 h-[2px] bg-[#ff3131] shadow-[0_0_12px_2px_rgba(255,49,49,.7)]" />
            </div>
            {/* viewfinder corners */}
            {["left-2 top-2 border-l-2 border-t-2", "right-2 top-2 border-r-2 border-t-2", "bottom-2 left-2 border-b-2 border-l-2", "bottom-2 right-2 border-b-2 border-r-2"].map((pos) => (
              <span key={pos} className={`ai-corner absolute h-6 w-6 rounded-sm border-white ${pos}`} />
            ))}
          </div>
        ) : null}

        {rest.length > 0 && (
          <div className="mt-3 flex justify-center gap-2">
            {rest.map((img) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={img.url} src={displayUrl(img.url)} alt="" className="h-12 w-12 rounded-md object-cover opacity-80" />
            ))}
          </div>
        )}

        <p className="mt-4 text-center text-[16px] font-semibold text-gray-900">{title}</p>

        {/* progress */}
        <div
          className="relative mt-3 h-2 w-full overflow-hidden rounded-full bg-gray-100"
          role="progressbar"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
        >
          <div
            className="relative h-full overflow-hidden rounded-full bg-gradient-to-r from-[#ff3131] to-[#ff7dc3] transition-[width] duration-200 ease-out"
            style={{ width: `${pct}%` }}
          >
            <div className="ai-bar-shimmer absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/50 to-transparent" />
          </div>
        </div>

        {/* what the AI looks for */}
        <p className="mt-4 text-center text-[12px] uppercase tracking-wide text-gray-400">Looking for</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {LOOKING_FOR.map((label, i) => (
            <span
              key={label}
              className={`rounded-full border px-3 py-1 text-[13px] transition-colors duration-300 ${
                i === active
                  ? "border-[#ff3131] bg-[#ff3131] text-white"
                  : "border-gray-200 bg-white text-gray-500"
              }`}
            >
              {label}
            </span>
          ))}
        </div>

        {phaseText ? (
          <p className="mt-4 text-center text-[13px] text-gray-500" aria-live="polite">
            {phaseText}
          </p>
        ) : null}
      </div>
    </div>
  );
}
