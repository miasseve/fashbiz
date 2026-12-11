"use client";
import React, { useEffect, useState } from "react";
import { Spinner } from "@heroui/react";
import { toast } from "react-toastify";
import { getOpeningHours, updateOpeningHours } from "@/actions/storeHoursActions";

/**
 * Opening hours for one store, used by the store's own profile and by the
 * admin store page.
 *
 * Storage is Sunday-first (index 0 = Sunday) because that is the shape the
 * iOS app, the Discover website and the public API already agree on. People
 * in Denmark read a week starting on Monday, so the rows are drawn in
 * DISPLAY_ORDER and only ever indexed back through it — the two orders must
 * never be mixed, which is why the mapping lives in exactly one place here.
 */
const DISPLAY_ORDER = [
  { index: 1, label: "Monday" },
  { index: 2, label: "Tuesday" },
  { index: 3, label: "Wednesday" },
  { index: 4, label: "Thursday" },
  { index: 5, label: "Friday" },
  { index: 6, label: "Saturday" },
  { index: 0, label: "Sunday" },
];

const emptyWeek = () => [null, null, null, null, null, null, null];

export default function OpeningHoursEditor({ storeId = null, title = "Opening hours" }) {
  const [week, setWeek] = useState(emptyWeek);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await getOpeningHours(storeId);
        if (active && res.status === 200 && Array.isArray(res.hours)) setWeek(res.hours);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [storeId]);

  const setDay = (index, value) => {
    setWeek((current) => current.map((day, i) => (i === index ? value : day)));
  };

  const toggleClosed = (index) => {
    // Opening a day starts from the most common Danish retail hours rather
    // than blank, so the usual case is two taps instead of four fields.
    setDay(index, week[index] ? null : { open: "10:00", close: "17:30" });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await updateOpeningHours(week, storeId);
      if (res.status === 200) toast.success(res.message);
      else toast.error(res.error || "Could not save the opening hours");
    } catch {
      toast.error("Could not save the opening hours");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Spinner size="sm" />;

  const anyOpen = week.some((d) => d);

  return (
    <div>
      <h3 className="text-2xl font-bold text-gray-900 mb-1">{title}</h3>
      <p className="text-md text-gray-600 mb-4">
        Shown on the shop&rsquo;s page, in the app and on the website. Leave a day closed and
        it says so. If no days are set, the shop simply shows no opening times.
      </p>

      <div className="space-y-2 mb-4">
        {DISPLAY_ORDER.map(({ index, label }) => {
          const day = week[index];
          return (
            <div key={index} className="flex flex-wrap items-center gap-3">
              <span className="w-[100px] text-md font-semibold text-gray-700">{label}</span>

              <button
                type="button"
                onClick={() => toggleClosed(index)}
                className={`text-[14px] font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
                  day
                    ? "border-gray-300 text-gray-700 hover:bg-gray-50"
                    : "border-gray-200 bg-gray-100 text-gray-500"
                }`}
              >
                {day ? "Open" : "Closed"}
              </button>

              {day && (
                <>
                  <input
                    type="time"
                    value={day.open}
                    onChange={(e) => setDay(index, { ...day, open: e.target.value })}
                    className="border border-gray-300 rounded-lg px-3 py-1.5 text-md"
                  />
                  <span className="text-gray-400">to</span>
                  <input
                    type="time"
                    value={day.close}
                    onChange={(e) => setDay(index, { ...day, close: e.target.value })}
                    className="border border-gray-300 rounded-lg px-3 py-1.5 text-md"
                  />
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="flex items-center gap-2 bg-gray-900 text-white text-md font-semibold px-5 py-2.5 rounded-lg hover:bg-gray-700 disabled:opacity-50 transition-colors"
        >
          {saving ? <Spinner size="sm" color="white" /> : null}
          Save opening hours
        </button>
        {!anyOpen && (
          <span className="text-md text-gray-500">No days set — the shop shows no opening times.</span>
        )}
      </div>
    </div>
  );
}
