"use client";
import { useEffect, useState } from "react";
import { FiChevronLeft, FiChevronRight } from "react-icons/fi";

/**
 * The one page-number bar used by every paged list (admin and dashboard).
 *
 * Shows at most 7 slots — first page, last page and the pages around the
 * current one, with "…" for the gaps — so 55 pages read as
 *   ‹ Prev  1 … 24 25 26 … 55  Next ›
 * instead of a wall of every number. The bar keeps the same width while you
 * page through, so the buttons don't jump under the mouse. On a phone it
 * collapses to ‹  Page 5 of 55  ›. Long lists also get a small "Go to" box.
 *
 * Props:
 *   page        current page (1-based)
 *   totalPages  number of pages (the bar hides itself when there is 1)
 *   onChange    (page) => void
 *   accent      "indigo" (admin, default) | "black" (store dashboard)
 */

const MAX_SLOTS = 7;

/** [1, "…", 24, 25, 26, "…", 55] — always MAX_SLOTS long once there are enough pages. */
export function pageItems(page, total) {
  if (total <= MAX_SLOTS) return Array.from({ length: total }, (_, i) => i + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, "…", total];
  if (page >= total - 3) return [1, "…", total - 4, total - 3, total - 2, total - 1, total];
  return [1, "…", page - 1, page, page + 1, "…", total];
}

const ACCENTS = {
  indigo: "bg-indigo-600 border-indigo-600 text-white",
  black: "bg-black border-black text-white",
};

export default function Pagination({ page, totalPages, onChange, accent = "indigo", className = "" }) {
  const [jump, setJump] = useState("");
  useEffect(() => setJump(""), [page]);

  if (!totalPages || totalPages <= 1) return null;

  const current = Math.min(Math.max(1, page), totalPages);
  const go = (p) => {
    const next = Math.min(Math.max(1, p), totalPages);
    if (next !== current) onChange(next);
  };
  const active = ACCENTS[accent] || ACCENTS.indigo;

  // Sizes are in px on purpose: the site's root font-size is 62.5% (1rem =
  // 10px), so Tailwind's rem-based h-10 / text-sm would come out ~37% smaller.
  const arrow =
    "inline-flex h-[40px] items-center gap-[4px] rounded-[8px] border border-gray-200 bg-white px-[12px] text-[14px] font-semibold text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40";
  const num =
    "inline-flex h-[40px] min-w-[40px] items-center justify-center rounded-[8px] border px-[8px] text-[14px] font-semibold tabular-nums transition-colors";

  return (
    <nav aria-label="Pagination" className={`flex items-center justify-center gap-[8px] ${className}`}>
      <button type="button" onClick={() => go(current - 1)} disabled={current === 1} className={arrow} aria-label="Previous page">
        <FiChevronLeft className="h-[16px] w-[16px]" />
        <span className="hidden sm:inline">Previous</span>
      </button>

      {/* Phone: just where you are */}
      <span className="px-[8px] text-[14px] font-medium text-gray-600 sm:hidden" aria-live="polite">
        Page <b className="text-gray-900">{current}</b> of {totalPages}
      </span>

      {/* Larger screens: windowed numbers */}
      <div className="hidden items-center gap-[6px] sm:flex">
        {pageItems(current, totalPages).map((item, i) =>
          item === "…" ? (
            <span key={`gap-${i}`} className="inline-flex h-[40px] min-w-[24px] items-center justify-center text-[14px] text-gray-400" aria-hidden="true">
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              onClick={() => go(item)}
              aria-current={item === current ? "page" : undefined}
              aria-label={`Page ${item}`}
              className={`${num} ${
                item === current ? active : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
              }`}
            >
              {item}
            </button>
          ),
        )}
      </div>

      <button type="button" onClick={() => go(current + 1)} disabled={current === totalPages} className={arrow} aria-label="Next page">
        <span className="hidden sm:inline">Next</span>
        <FiChevronRight className="h-[16px] w-[16px]" />
      </button>

      {totalPages > MAX_SLOTS && (
        <form
          className="ml-[8px] hidden items-center gap-[6px] text-[14px] text-gray-500 md:flex"
          onSubmit={(e) => {
            e.preventDefault();
            const n = parseInt(jump, 10);
            if (Number.isFinite(n)) go(n);
          }}
        >
          {/* A span, not <label>: the site forces every label to a different size. */}
          <span>Go to</span>
          <input
            aria-label="Go to page"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={jump}
            onChange={(e) => setJump(e.target.value.replace(/\D/g, "").slice(0, 5))}
            placeholder={String(current)}
            className="h-[40px] w-[64px] rounded-[8px] border border-gray-200 bg-white px-[8px] text-center text-[14px] text-gray-800 outline-none focus:border-gray-400"
          />
        </form>
      )}
    </nav>
  );
}
