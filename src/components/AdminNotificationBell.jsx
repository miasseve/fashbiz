"use client";
import React, { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { IoNotifications, IoMailUnreadOutline, IoMailOpenOutline } from "react-icons/io5";
import { IoMdClose } from "react-icons/io";
import { FiTrash2, FiArrowRight } from "react-icons/fi";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";

/**
 * The admin panel's notification bell.
 *
 * Why this is its own component rather than the store dashboard's
 * `NotificationBell`: the admin needs two things that one does not have - a
 * split between items that need a decision and the running activity of the
 * platform, and the ability to delete an item outright. Bending the store's
 * bell into both shapes would have put every store at risk of a regression for
 * a screen only the admin sees, so the two stay separate. They share the same
 * model and the same four API routes, which are scoped by session user and so
 * already worked for an admin - nothing there needed changing.
 *
 * The badge deliberately counts only the "Needs you" tab. Products added and
 * sold are dozens a day across the shops; if they raised the badge, the one
 * photograph waiting for a decision would be lost in them.
 */

// Matches the store dashboard's bell. 30s is well inside "feels live", and the
// poll is skipped entirely for a tab nobody is looking at.
const POLL_MS = 30000;

const AdminNotificationBell = () => {
  const router = useRouter();
  const [unreadCount, setUnreadCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const [tab, setTab] = useState("needs");
  const [notifications, setNotifications] = useState([]);
  const [activity, setActivity] = useState(null);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef(null);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);

  // The panel is rendered into <body>, not here, so it cannot be clipped.
  // The admin header it sits in is `overflow-hidden` with a fixed h-[71px],
  // and the page body around it is `overflow-y-scroll`, so a panel positioned
  // inside the header was cut off at 71px - only its title bar was visible.
  // Rendering it in a portal and placing it from the button's own position on
  // screen takes every ancestor's overflow out of the question.
  const [mounted, setMounted] = useState(false);
  const [anchor, setAnchor] = useState(null);
  // Below Tailwind's `sm`, the panel covers the screen as it does on the store
  // dashboard; above it, it hangs under the bell. Tracked in JS rather than by
  // a responsive class because the position itself is an inline style, and the
  // two have to agree about which layout is in use.
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    setMounted(true);
    const mq = window.matchMedia("(max-width: 639px)");
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const placePanel = useCallback(() => {
    const box = buttonRef.current?.getBoundingClientRect();
    if (!box) return;
    const top = box.bottom + 8;
    setAnchor({
      top,
      // Never off the right edge on a narrow desktop window.
      right: Math.max(8, window.innerWidth - box.right),
      // Never past the bottom of the window, so the list can always scroll
      // to its end rather than disappearing below the fold.
      maxHeight: Math.max(220, Math.min(560, window.innerHeight - top - 16)),
    });
  }, []);

  // null until the first poll. That first poll records whatever is already
  // there as seen, so opening the admin panel with old unread notifications
  // does not fire a toast for each one - only genuinely new arrivals pop up.
  const seenIdsRef = useRef(null);
  const isOpenRef = useRef(false);
  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  const fetchNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/notifications?limit=30");
      if (!res.ok) return;
      const data = await res.json();
      setNotifications(data.notifications || []);
    } catch {
      /* the next poll retries */
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchActivity = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/activity?days=7");
      if (!res.ok) return;
      setActivity(await res.json());
    } catch {
      /* the next open retries */
    } finally {
      setLoading(false);
    }
  }, []);

  const poll = useCallback(async () => {
    if (typeof document !== "undefined" && document.hidden) return;
    try {
      const res = await fetch("/api/notifications/unread");
      if (res.ok) setUnreadCount((await res.json()).count || 0);

      const listRes = await fetch("/api/notifications?limit=10");
      if (!listRes.ok) return;
      const list = (await listRes.json()).notifications || [];

      if (seenIdsRef.current === null) {
        seenIdsRef.current = new Set(list.map((n) => n._id));
        return;
      }
      list
        .filter((n) => !seenIdsRef.current.has(n._id))
        .forEach((n) => {
          seenIdsRef.current.add(n._id);
          toast(
            () => (
              <div
                className={n.link ? "cursor-pointer" : undefined}
                onClick={() => n.link && router.push(n.link)}
              >
                <p className="text-[13px] font-bold text-blue-700 mb-1">{n.title}</p>
                {n.message && <p className="text-[12px] text-gray-600">{n.message}</p>}
              </div>
            ),
            { icon: false, autoClose: 15000, className: "!border-l-4 !border-l-blue-500" },
          );
        });
      if (isOpenRef.current) fetchNotifications();
    } catch {
      /* silent - the next poll retries */
    }
  }, [router, fetchNotifications]);

  useEffect(() => {
    poll();
    const interval = setInterval(poll, POLL_MS);
    // Coming back to the tab checks straight away instead of waiting it out.
    const onVisible = () => {
      if (!document.hidden) poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [poll]);

  useEffect(() => {
    if (!isOpen) return;
    // The panel is in a portal, so "outside" has to mean outside BOTH the bell
    // and the panel - containerRef alone no longer contains it.
    const onClickOutside = (e) => {
      if (containerRef.current?.contains(e.target)) return;
      if (panelRef.current?.contains(e.target)) return;
      setIsOpen(false);
    };
    // Keep it under the bell if the window moves beneath it.
    const reposition = () => placePanel();
    document.addEventListener("mousedown", onClickOutside);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [isOpen, placePanel]);

  const handleOpen = () => {
    const next = !isOpen;
    if (next) placePanel();
    setIsOpen(next);
    if (next) (tab === "needs" ? fetchNotifications : fetchActivity)();
  };

  const switchTab = (next) => {
    setTab(next);
    (next === "needs" ? fetchNotifications : fetchActivity)();
  };

  const toggleRead = async (id, isRead) => {
    const nextRead = !isRead;
    // Moved on screen first; the badge is a count, not a source of truth, and
    // the next poll corrects it if the request failed.
    setNotifications((prev) => prev.map((n) => (n._id === id ? { ...n, isRead: nextRead } : n)));
    setUnreadCount((c) => Math.max(0, nextRead ? c - 1 : c + 1));
    try {
      await fetch(`/api/notifications/${id}/read`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isRead: nextRead }),
      });
    } catch {
      poll();
    }
  };

  const remove = async (id, wasUnread) => {
    setNotifications((prev) => prev.filter((n) => n._id !== id));
    if (wasUnread) setUnreadCount((c) => Math.max(0, c - 1));
    try {
      await fetch(`/api/notifications/${id}`, { method: "DELETE" });
    } catch {
      poll();
    }
  };

  const markAllRead = async () => {
    const unread = notifications.filter((n) => !n.isRead);
    if (!unread.length) return;
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);
    await Promise.allSettled(
      unread.map((n) =>
        fetch(`/api/notifications/${n._id}/read`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isRead: true }),
        }),
      ),
    );
    poll();
  };

  const formatTime = (value) => {
    const diffMins = Math.floor((Date.now() - new Date(value)) / 60000);
    if (diffMins < 1) return "Just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffMins < 1440) return `${Math.floor(diffMins / 60)}h ago`;
    if (diffMins < 10080) return `${Math.floor(diffMins / 1440)}d ago`;
    return new Date(value).toLocaleDateString();
  };

  const tabButton = (key, label, count) => (
    <button
      onClick={() => switchTab(key)}
      className={`flex-1 py-2.5 text-[14px] font-semibold border-b-2 transition-colors ${
        tab === key
          ? "border-blue-600 text-blue-700"
          : "border-transparent text-gray-500 hover:text-gray-700"
      }`}
    >
      {label}
      {count > 0 && (
        <span className="ml-1.5 bg-red-500 text-white text-[11px] rounded-full px-1.5 py-0.5">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </button>
  );

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        onClick={handleOpen}
        aria-label={unreadCount > 0 ? `${unreadCount} notifications need you` : "Notifications"}
        className={`relative p-2 rounded-lg hover:bg-gray-100 transition-colors ${
          unreadCount > 0 ? "animate-pulse" : ""
        }`}
      >
        <IoNotifications size={24} className={unreadCount > 0 ? "text-red-500" : "text-gray-700"} />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 bg-red-500 text-white text-[11px] font-bold rounded-full min-w-[20px] h-[20px] flex items-center justify-center px-1 animate-pulse">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && mounted && createPortal(
        <>
          <div
            className="fixed inset-0 bg-black/30 z-[9998] sm:hidden"
            onClick={() => setIsOpen(false)}
          />
          <div
            ref={panelRef}
            // Full screen on a phone; under the bell on a desktop, placed from
            // the button's own position because the panel is no longer inside
            // it. The z-index clears the admin header's own stacking (z-50).
            style={
              isMobile || !anchor
                ? undefined
                : { top: anchor.top, right: anchor.right, width: 440, maxHeight: anchor.maxHeight }
            }
            className={`fixed z-[9999] bg-white overflow-hidden flex flex-col ${
              isMobile || !anchor
                ? "inset-0"
                : "rounded-xl shadow-2xl border border-gray-200"
            }`}>
            <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between shrink-0">
              <h3 className="font-bold text-[16px]">Notifications</h3>
              <div className="flex items-center gap-1">
                {tab === "needs" && unreadCount > 0 && (
                  <button
                    onClick={markAllRead}
                    className="text-[12px] font-semibold text-blue-600 hover:bg-blue-50 rounded px-2 py-1"
                  >
                    Mark all read
                  </button>
                )}
                <button onClick={() => setIsOpen(false)} className="hover:bg-gray-100 rounded p-1">
                  <IoMdClose size={20} className="text-gray-400" />
                </button>
              </div>
            </div>

            <div className="flex border-b border-gray-100 shrink-0">
              {tabButton("needs", "Needs you", unreadCount)}
              {tabButton("activity", "Activity", 0)}
            </div>

            {/* No fixed height: the panel's own maxHeight decides how tall it
                is, and this fills whatever is left under the tabs. A second
                height here used to fight it. */}
            <div className="overflow-y-auto flex-1 min-h-0 bg-white">
              {loading ? (
                <div className="py-10 text-center text-gray-400 text-[15px]">Loading…</div>
              ) : tab === "needs" ? (
                notifications.length === 0 ? (
                  <div className="py-10 text-center text-gray-400 text-[15px]">
                    Nothing needs you right now
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n._id}
                      className={`px-4 sm:px-5 py-3.5 border-b border-gray-100 ${
                        !n.isRead ? "bg-blue-50/50" : "bg-white"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        {!n.isRead && (
                          <span className="w-2.5 h-2.5 bg-blue-500 rounded-full mt-2 shrink-0" />
                        )}
                        <div className="flex-1 min-w-0">
                          <div
                            className={n.link ? "cursor-pointer" : undefined}
                            onClick={() => {
                              if (!n.isRead) toggleRead(n._id, n.isRead);
                              if (n.link) {
                                setIsOpen(false);
                                router.push(n.link);
                              }
                            }}
                          >
                            <p className="text-[14px] sm:text-[15px] font-semibold text-gray-900">
                              {n.title}
                            </p>
                            {n.message && (
                              <p className="text-[12px] sm:text-[13px] text-gray-500 mt-1">
                                {n.message}
                              </p>
                            )}
                            {n.link && (
                              <p className="text-[12px] text-blue-600 mt-1 inline-flex items-center gap-1">
                                Open <FiArrowRight size={12} />
                              </p>
                            )}
                          </div>
                          <p className="text-[11px] text-gray-400 mt-2">
                            {formatTime(n.createdAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => toggleRead(n._id, n.isRead)}
                            title={n.isRead ? "Mark as unread" : "Mark as read"}
                            className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg"
                          >
                            {n.isRead ? (
                              <IoMailUnreadOutline size={16} />
                            ) : (
                              <IoMailOpenOutline size={16} />
                            )}
                          </button>
                          <button
                            onClick={() => remove(n._id, !n.isRead)}
                            title="Delete"
                            className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg"
                          >
                            <FiTrash2 size={15} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )
              ) : (
                <>
                  <div className="px-5 py-3 bg-gray-50 border-b border-gray-100 flex gap-5 text-[13px]">
                    <span className="text-gray-600">
                      Today:{" "}
                      <strong className="text-gray-900">{activity?.today?.added ?? 0}</strong> added
                    </span>
                    <span className="text-gray-600">
                      <strong className="text-gray-900">{activity?.today?.sold ?? 0}</strong> sold
                    </span>
                  </div>
                  {!activity?.events?.length ? (
                    <div className="py-10 text-center text-gray-400 text-[15px]">
                      Nothing in the last 7 days
                    </div>
                  ) : (
                    activity.events.map((e) => (
                      <div
                        key={e.id}
                        onClick={() => {
                          setIsOpen(false);
                          router.push(`/admin/products/${e.productId}`);
                        }}
                        className="px-4 sm:px-5 py-3 border-b border-gray-100 hover:bg-gray-50 cursor-pointer flex items-start gap-3"
                      >
                        <span
                          className={`mt-1 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0 ${
                            e.kind === "sold"
                              ? "bg-green-100 text-green-700"
                              : "bg-blue-100 text-blue-700"
                          }`}
                        >
                          {e.kind}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-[14px] font-medium text-gray-900 truncate">
                            {e.title}
                          </p>
                          <p className="text-[12px] text-gray-500 mt-0.5 truncate">
                            {e.store}
                            {e.price != null && ` · ${e.price} DKK`}
                          </p>
                        </div>
                        <p className="text-[11px] text-gray-400 shrink-0 mt-0.5">
                          {formatTime(e.at)}
                        </p>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
};

export default AdminNotificationBell;
