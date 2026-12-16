"use client";
import React, { useEffect, useState, useMemo, useRef } from "react";
import Link from "next/link";
import { Spinner } from "@heroui/react";
import { toast } from "react-toastify";
import { FaSearch, FaFilter, FaThLarge, FaList, FaEye, FaTrash, FaEdit, FaCheckDouble, FaShopify, FaBoxOpen, FaUndo } from "react-icons/fa";
import { MdClose } from "react-icons/md";
import Pagination from "@/components/Pagination";
import { thumbUrl, THUMB } from "@/lib/photoThumb";

const STATUS_OPTIONS = [
  { value: "", label: "All Products" },
  { value: "active", label: "Active" },
  { value: "sold", label: "Sold" },
  { value: "archived", label: "Archived" },
];

const SORT_OPTIONS = [
  { value: "newest", label: "Newest First" },
  { value: "oldest", label: "Oldest First" },
  { value: "price-high", label: "Price High-Low" },
  { value: "price-low", label: "Price Low-High" },
  { value: "name-asc", label: "Name A-Z" },
];

const AdminProductsPage = () => {
  // One page of products, as the server returned them, plus how many matched
  // the current search and filters in total — the screen no longer holds the
  // whole collection.
  const [allProducts, setAllProducts] = useState([]);
  const [totalMatching, setTotalMatching] = useState(0);
  // `loading` is the first paint only. Every later fetch uses `refreshing`,
  // which must NOT swap the page out: the full-page spinner below is an early
  // return, so raising it mid-search unmounts the search box and the caret
  // jumps out of the field you are typing in.
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const searchInputRef = useRef(null);
  const [viewMode, setViewMode] = useState("list");

  // Filter states
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [brandFilter, setBrandFilter] = useState("");
  const [storeFilter, setStoreFilter] = useState("");
  const [sortBy, setSortBy] = useState("newest");
  const [showFilters, setShowFilters] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const perPage = 10;

  // One-time cleanup: releases any products still stuck from the old
  // AI-confidence review gate (removed — everything added should show up
  // immediately now). Safe to run more than once; it's a no-op once nothing
  // is left flagged.
  const [clearingReviewFlags, setClearingReviewFlags] = useState(false);
  const handleClearReviewFlags = async () => {
    setClearingReviewFlags(true);
    try {
      const res = await fetch("/api/admin/products/clear-review-flags", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to clear review flags");
      toast.success(
        data.updatedCount > 0
          ? `${data.updatedCount} product${data.updatedCount !== 1 ? "s" : ""} released and now visible.`
          : "Nothing was stuck — all clear.",
      );
    } catch (err) {
      toast.error(err.message || "Something went wrong");
    } finally {
      setClearingReviewFlags(false);
    }
  };

  // One-time catch-up: Discover captures saved before the app-to-Shopify
  // sync existed (see /api/public/products) never got pushed to the shared
  // Shopify catalogue, so they can never show up on lestoresweb.com no
  // matter how long they sit there. Loops the batch endpoint (same pattern
  // as Locate Pending Stores) until the backlog clears or it's stopped.
  const [syncingShopify, setSyncingShopify] = useState(false);
  const syncShopifyStopRef = useRef(false);
  const handleSyncMissingShopify = async () => {
    setSyncingShopify(true);
    syncShopifyStopRef.current = false;
    let afterId = null;
    let totalSynced = 0;
    let totalFailed = 0;
    try {
      while (!syncShopifyStopRef.current) {
        const res = await fetch("/api/admin/products/sync-missing-shopify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ afterId }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to sync products");
        totalSynced += data.synced;
        totalFailed += data.failed;
        afterId = data.lastId;
        if (data.done) break;
      }
      if (!syncShopifyStopRef.current) {
        toast.success(
          totalSynced > 0
            ? `${totalSynced} product${totalSynced !== 1 ? "s" : ""} synced to Shopify.${totalFailed ? ` ${totalFailed} failed — check logs.` : ""}`
            : "Nothing was stuck — all clear.",
        );
      }
    } catch (err) {
      toast.error(err.message || "Something went wrong");
    } finally {
      setSyncingShopify(false);
    }
  };

  // Delete
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Archive / Restore — a reversible way to take a product out of the app for
  // a while. It only hides it from Home, Discover and the public product
  // pages; the product is never deleted and Shopify is left untouched.
  const [archivingId, setArchivingId] = useState(null);

  const handleToggleArchive = async (product) => {
    const next = !product.archived;
    setArchivingId(product._id);
    try {
      const res = await fetch(`/api/admin/products/${product._id}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not update the product");

      // Update in place so the row re-renders immediately. When a status
      // filter is on, the row may no longer belong on screen at all — the
      // server decides that, so ask it again rather than leaving a product
      // sitting in a list it has just left.
      setAllProducts((prev) =>
        prev.map((p) => (p._id === product._id ? { ...p, archived: next } : p)),
      );
      if (statusFilter) refresh();
      toast.success(
        next
          ? "Archived — hidden from Home and Discover"
          : "Restored — visible again",
      );
    } catch (err) {
      toast.error(err.message || "Something went wrong");
    } finally {
      setArchivingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/admin/products/${deleteTarget._id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to delete");
      // Re-ask the server rather than dropping the row locally: with one page
      // in hand, removing a row would leave the page a product short instead
      // of pulling the next one up. Deleting the last row on a page steps
      // back, so the screen is never left empty with pages before it.
      if (allProducts.length === 1 && currentPage > 1) setCurrentPage((p) => p - 1);
      else refresh();
      toast.success("Product deleted");
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err.message || "Something went wrong while deleting.");
    } finally {
      setDeleting(false);
    }
  };

  // One page at a time, re-fetched whenever the question changes. `reloadKey`
  // lets an action that changed the data (delete, archive) ask for the
  // current page again, so what is on screen is what is in the database
  // rather than a local guess at it.
  const [reloadKey, setReloadKey] = useState(0);
  const refresh = () => setReloadKey((n) => n + 1);

  // Typing is debounced so a search sends one request, not one per keystroke.
  // Declared before the fetch below, which depends on it.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    (async () => {
      setRefreshing(true);
      try {
        const params = new URLSearchParams({
          page: String(currentPage),
          perPage: String(perPage),
          sort: sortBy,
        });
        if (debouncedSearch) params.set("search", debouncedSearch);
        if (statusFilter) params.set("status", statusFilter);
        if (brandFilter) params.set("brand", brandFilter);
        if (storeFilter) params.set("store", storeFilter);

        const res = await fetch(`/api/admin/products?${params}`, { signal: controller.signal });
        const data = await res.json();
        if (!active) return;
        setAllProducts(data.products || []);
        setTotalMatching(data.total || 0);
      } catch (error) {
        // An aborted request is the previous search being replaced, not a
        // failure — leaving the old rows up is correct while the new ones load.
        if (error.name !== "AbortError") console.error("Failed to fetch products:", error);
      } finally {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [currentPage, perPage, debouncedSearch, statusFilter, brandFilter, storeFilter, sortBy, reloadKey]);

  // Dropdown options, computed across the WHOLE collection by the server.
  // They used to be derived from the downloaded product list; now that only
  // one page is fetched, deriving them here would offer just the brands and
  // stores on the current page — so a filter would hide the rows you were
  // trying to find. Fetched once when the screen opens.
  const [brands, setBrands] = useState([]);
  const [stores, setStores] = useState([]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/products/filters");
        const data = await res.json();
        if (!active || !res.ok) return;
        setBrands(data.brands || []);
        setStores(data.stores || []);
      } catch {
        /* the screen still works; the dropdowns are simply empty */
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Searching, filtering, sorting and paging all happen in the database now.
  // The screen used to download every product and do it here, which worked
  // while there were a few dozen and does not at 600+ — and that number only
  // goes up. The matching rules themselves are unchanged; they moved to
  // /api/admin/products, which applies exactly the ones this block used to.
  //
  // Back to page one whenever what we are looking at changes; staying on
  // page 7 of a filter with two pages would show an empty screen.
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch, statusFilter, brandFilter, storeFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(totalMatching / perPage));
  // Named for what it is, so the rest of the screen reads unchanged.
  const paginatedProducts = allProducts;

  const clearFilters = () => {
    setSearch("");
    setStatusFilter("");
    setBrandFilter("");
    setStoreFilter("");
    setSortBy("newest");
  };

  const hasActiveFilters =
    search || statusFilter || brandFilter || storeFilter || sortBy !== "newest";

  const getStatusBadge = (product) => {
    if (product.sold)
      return {
        label: "Sold",
        cls: "text-orange-700 bg-orange-100",
      };
    if (product.archived)
      return {
        label: "Archived",
        cls: "text-gray-600 bg-gray-100",
      };
    return {
      label: "Active",
      cls: "text-green-700 bg-green-100",
    };
  };

  const selectedStore = stores.find((s) => s.id === storeFilter);

  if (loading) {
    return (
      <div className="flex justify-center items-center h-[60vh]">
        <Spinner size="lg" color="success" />
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6 px-2 sm:px-0">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-4xl font-bold sm:!pt-[30px] sm:!pr-[30px] sm:!pb-[20px] sm:!pl-[4px] p-1">Products</h1>
        <button
          onClick={handleClearReviewFlags}
          disabled={clearingReviewFlags}
          title="Releases any products still stuck from the old AI-confidence review gate so they show up immediately"
          className="flex items-center gap-2 bg-teal-600 hover:bg-teal-700 text-white px-5 py-2.5 rounded-lg text-md font-semibold transition-colors disabled:opacity-50"
        >
          {clearingReviewFlags ? <Spinner size="sm" color="white" /> : <FaCheckDouble className="text-sm" />}
          Clear Review Flags
        </button>
        <button
          onClick={handleSyncMissingShopify}
          disabled={syncingShopify}
          title="Pushes any Discover captures made before the app-to-Shopify sync existed onto lestoresweb.com"
          className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 rounded-lg text-md font-semibold transition-colors disabled:opacity-50"
        >
          {syncingShopify ? <Spinner size="sm" color="white" /> : <FaShopify className="text-sm" />}
          Sync Missing Shopify
        </button>
        {/* View toggle */}
        <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-lg">
          <button
            onClick={() => setViewMode("list")}
            className={`p-3 rounded-md transition-colors ${
              viewMode === "list"
                ? "bg-white text-gray-900 shadow-sm"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            <FaList className="text-xl" />
          </button>
          <button
            onClick={() => setViewMode("grid")}
            className={`p-3 rounded-md transition-colors ${
              viewMode === "grid"
                ? "bg-white text-gray-900 shadow-sm"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            <FaThLarge className="text-xl" />
          </button>
        </div>
      </div>

      {/* Search + Sort + Filters */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-3 sm:p-4">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch">
          {/* Search */}
          <div className="relative sm:!w-[660px] w-full">
            <FaSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-600 text-xl pointer-events-none" />

            <input
              ref={searchInputRef}
              type="text"
              placeholder="Search products or stores…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              // Escape clears it without reaching for the mouse.
              onKeyDown={(e) => {
                if (e.key === "Escape" && search) setSearch("");
              }}
              className="
      w-full
      h-[48px]
      !pl-12
      pr-12
      bg-gray-50
      border
      border-gray-300
      rounded-lg
      text-base
      text-gray-900
      placeholder-gray-400
      leading-none
      focus:outline-none
      focus:ring-2
      focus:ring-indigo-500
      focus:border-indigo-500
      focus:bg-white
    "
            />

            {/* Clears the search and puts the caret straight back, so you can
                type the next one without clicking into the field again. */}
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearch("");
                  searchInputRef.current?.focus();
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 text-xl leading-none"
              >
                ×
              </button>
            )}
          </div>

          {/* Status filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full lg:w-auto h-[48px] px-4 border border-gray-300 rounded-lg text-lg text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white lg:min-w-[170px] cursor-pointer"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {/* Sort */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="w-full lg:w-auto h-[48px] px-4 border border-gray-300 rounded-lg text-lg text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white lg:min-w-[180px] cursor-pointer"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {/* Filter toggle */}
          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`flex items-center justify-center gap-2 w-full lg:w-auto h-[48px] px-6 rounded-lg text-lg font-semibold border transition-colors cursor-pointer ${
              showFilters || hasActiveFilters
                ? "bg-indigo-50 border-indigo-300 text-indigo-700"
                : "border-gray-300 text-gray-700 bg-gray-50 hover:bg-gray-100"
            }`}
          >
            <FaFilter />
            Filters
            {hasActiveFilters && (
              <span className="w-2.5 h-2.5 bg-indigo-500 rounded-full" />
            )}
          </button>
        </div>

        {/* Expanded Filters */}
        {showFilters && (
          <div className="mt-4 pt-4 border-t border-gray-100">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Brand */}
              <div>
                <label className="block text-base font-semibold text-gray-600 mb-1.5">
                  Brand
                </label>
                <select
                  value={brandFilter}
                  onChange={(e) => setBrandFilter(e.target.value)}
                  className="w-full px-3 py-2.5 border border-gray-200 rounded-lg text-base bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">All Brands</option>
                  {brands.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>

              {/* Store */}
              <div>
                <label className="block text-base font-semibold text-gray-600 mb-1.5">
                  Store
                </label>
                <select
                  value={storeFilter}
                  onChange={(e) => setStoreFilter(e.target.value)}
                  className="w-full px-3 py-2.5 border border-gray-200 rounded-lg text-base bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">All Stores</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.count} products)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {hasActiveFilters && (
              <button
                onClick={clearFilters}
                className="mt-3 flex items-center gap-1 text-base text-red-500 hover:text-red-700 transition-colors"
              >
                <MdClose className="text-base" />
                Clear all filters
              </button>
            )}
          </div>
        )}
      </div>

      {/* Store info banner */}
      {selectedStore && (
        <div className="bg-indigo-50 border border-indigo-100 rounded-xl p-3 sm:p-4 flex items-center justify-between gap-2">
          <div>
            <span className="text-lg font-bold text-indigo-800">
              {selectedStore.name}
            </span>
            <span className="ml-3 text-base text-indigo-600">
              {selectedStore.count} total products
            </span>
          </div>
          <button
            onClick={() => setStoreFilter("")}
            className="text-indigo-500 hover:text-indigo-700"
          >
            <MdClose className="text-xl" />
          </button>
        </div>
      )}

      {/* Results count */}
      {/* Searching keeps the current rows on screen and says so here, rather
          than blanking the page — the field stays focused and you can carry
          on typing. */}
      <div className="flex items-center gap-2 text-sm sm:text-lg font-medium text-gray-600">
        {totalMatching > 0 ? (
          <span>
            Showing {(currentPage - 1) * perPage + 1}-
            {Math.min(currentPage * perPage, totalMatching)} out of {totalMatching} products
          </span>
        ) : (
          <span>{refreshing ? "Searching…" : "No products found"}</span>
        )}
        {refreshing && totalMatching > 0 && <Spinner size="sm" />}
      </div>

      {/* Grid View */}
      {viewMode === "grid" && paginatedProducts.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {paginatedProducts.map((product) => {
            const status = getStatusBadge(product);
            const storeName = product.userId
              ? product.userId.storename ||
                `${product.userId.firstname} ${product.userId.lastname}`
              : "Unknown";
            return (
              <div
                key={product._id}
                className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden hover:shadow-md transition-shadow"
              >
                {/* Image */}
                <div className="aspect-square bg-gray-100 relative">
                  {product.images && product.images.length > 0 ? (
                    <img
                      src={thumbUrl(product.images[0].url, THUMB.card)}
                      alt={product.title}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-gray-300 text-lg">
                      No Image
                    </div>
                  )}
                  <span
                    className={`absolute top-2 right-2 px-2.5 py-1 rounded-full text-[13px] font-semibold ${status.cls}`}
                  >
                    {status.label}
                  </span>
                </div>
                {/* Info */}
                <div className="p-4">
                  <h3 className="text-[15px] font-bold text-gray-800 truncate">
                    {product.title}
                  </h3>
                  <p className="text-[14px] text-gray-500 mt-0.5">
                    {product.category}
                  </p>
                  <div className="flex items-center justify-between mt-3">
                    <span className="text-lg font-bold text-gray-800">
                      {product.priceApprox ? "ca. " : ""}{product.price} DKK
                    </span>
                    <span className="text-[13px] text-gray-400">
                      {product.brand}
                    </span>
                  </div>
                  {product.size && product.size.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {product.size.slice(0, 4).map((s) => (
                        <span
                          key={s}
                          className="text-[12px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded font-medium"
                        >
                          {s}
                        </span>
                      ))}
                      {product.size.length > 4 && (
                        <span className="text-[12px] text-gray-400">
                          +{product.size.length - 4}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="mt-3 pt-3 border-t border-gray-100 text-[13px] text-gray-400 truncate">
                    {storeName}
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <Link
                      href={`/admin/products/${product._id}`}
                      title="View"
                      className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors text-sm font-semibold"
                    >
                      <FaEye className="text-sm" /> View
                    </Link>
                    <Link
                      href={`/admin/products/${product._id}?edit=true`}
                      title="Edit"
                      className="inline-flex items-center justify-center w-9 h-9 text-amber-600 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors"
                    >
                      <FaEdit className="text-sm" />
                    </Link>
                    <button
                      onClick={() => handleToggleArchive(product)}
                      disabled={archivingId === product._id}
                      title={
                        product.archived
                          ? "Restore — show in Home and Discover again"
                          : "Archive — hide from Home and Discover (Shopify untouched)"
                      }
                      className={`inline-flex items-center justify-center w-9 h-9 rounded-lg border transition-colors disabled:opacity-50 ${
                        product.archived
                          ? "text-green-600 hover:text-green-800 bg-green-50 hover:bg-green-100 border-green-200"
                          : "text-gray-600 hover:text-gray-800 bg-gray-50 hover:bg-gray-100 border-gray-200"
                      }`}
                    >
                      {archivingId === product._id ? (
                        <Spinner size="sm" />
                      ) : product.archived ? (
                        <FaUndo className="text-sm" />
                      ) : (
                        <FaBoxOpen className="text-sm" />
                      )}
                    </button>
                    <button
                      onClick={() => setDeleteTarget(product)}
                      title="Delete"
                      className="inline-flex items-center justify-center w-9 h-9 text-red-600 hover:text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors"
                    >
                      <FaTrash className="text-sm" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* List View */}
      {viewMode === "list" && paginatedProducts.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-x-auto">
          <table className="w-full text-sm sm:text-[15px]">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50">
                <th className="text-left px-3 sm:px-4 py-3 sm:py-3.5 font-bold text-gray-700">
                  Product
                </th>
                <th className="text-left px-3 sm:px-4 py-3 sm:py-3.5 font-bold text-gray-700 hidden md:table-cell">
                  Brand
                </th>
                <th className="text-left px-3 sm:px-4 py-3 sm:py-3.5 font-bold text-gray-700 hidden lg:table-cell">
                  Category
                </th>
                <th className="text-left px-3 sm:px-4 py-3 sm:py-3.5 font-bold text-gray-700">
                  Price
                </th>
                <th className="text-left px-3 sm:px-4 py-3 sm:py-3.5 font-bold text-gray-700 hidden xl:table-cell">
                  Store Owner
                </th>
                <th className="text-left px-3 sm:px-4 py-3 sm:py-3.5 font-bold text-gray-700 hidden lg:table-cell">
                  Size
                </th>
                <th className="text-left px-3 sm:px-4 py-3 sm:py-3.5 font-bold text-gray-700">
                  Status
                </th>
                <th className="text-left px-3 sm:px-4 py-3 sm:py-3.5 font-bold text-gray-700 hidden sm:table-cell">
                  Created
                </th>
                <th className="text-left px-3 sm:px-4 py-3 sm:py-3.5 font-bold text-gray-700">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {paginatedProducts.map((product) => {
                const status = getStatusBadge(product);
                return (
                  <tr
                    key={product._id}
                    className="border-b border-gray-100 hover:bg-gray-50/50 transition-colors"
                  >
                    <td className="px-3 sm:px-4 py-3 sm:py-3.5">
                      <div className="flex items-center gap-2 sm:gap-3">
                        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-gray-100 overflow-hidden shrink-0">
                          {product.images && product.images.length > 0 ? (
                            <img
                              src={thumbUrl(product.images[0].url, THUMB.row)}
                              alt={product.title}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-gray-300 text-[10px]">
                              N/A
                            </div>
                          )}
                        </div>
                        <span className="font-semibold text-gray-800 truncate max-w-[120px] sm:max-w-[200px]">
                          {product.title}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 sm:px-4 py-3 sm:py-3.5 text-gray-700 hidden md:table-cell">
                      {product.brand}
                    </td>
                    <td className="px-3 sm:px-4 py-3 sm:py-3.5 text-gray-700 hidden lg:table-cell">
                      {product.category}
                    </td>
                    <td className="px-3 sm:px-4 py-3 sm:py-3.5 text-gray-700 font-semibold">
                      {product.priceApprox ? "ca. " : ""}{product.price} DKK
                    </td>
                    <td className="px-3 sm:px-4 py-3 sm:py-3.5 text-gray-700 hidden xl:table-cell">
                      {product.userId
                        ? product.userId.storename ||
                          `${product.userId.firstname} ${product.userId.lastname}`
                        : "Unknown"}
                    </td>
                    <td className="px-3 sm:px-4 py-3 sm:py-3.5 text-gray-600 hidden lg:table-cell">
                      {product.size && product.size.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {product.size.slice(0, 3).map((s) => (
                            <span
                              key={s}
                              className="text-[12px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded font-medium"
                            >
                              {s}
                            </span>
                          ))}
                          {product.size.length > 3 && (
                            <span className="text-[12px] text-gray-400">
                              +{product.size.length - 3}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-gray-300">-</span>
                      )}
                    </td>
                    <td className="px-3 sm:px-4 py-3 sm:py-3.5">
                      <span
                        className={`px-2 sm:px-2.5 py-1 rounded-full text-xs sm:text-[14px] font-semibold ${status.cls}`}
                      >
                        {status.label}
                      </span>
                    </td>
                    <td className="px-3 sm:px-4 py-3 sm:py-3.5 text-gray-600 whitespace-nowrap hidden sm:table-cell">
                      {new Date(product.createdAt).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </td>
                    <td className="px-3 sm:px-4 py-3 sm:py-3.5">
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/admin/products/${product._id}`}
                          title="View"
                          className="inline-flex items-center justify-center w-9 h-9 text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors"
                        >
                          <FaEye className="text-md" />
                        </Link>
                        <Link
                          href={`/admin/products/${product._id}?edit=true`}
                          title="Edit"
                          className="inline-flex items-center justify-center w-9 h-9 text-amber-600 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors"
                        >
                          <FaEdit className="text-md" />
                        </Link>
                        <button
                          onClick={() => handleToggleArchive(product)}
                          disabled={archivingId === product._id}
                          title={
                            product.archived
                              ? "Restore — show in Home and Discover again"
                              : "Archive — hide from Home and Discover (Shopify untouched)"
                          }
                          className={`inline-flex items-center justify-center w-9 h-9 rounded-lg border transition-colors disabled:opacity-50 ${
                            product.archived
                              ? "text-green-600 hover:text-green-800 bg-green-50 hover:bg-green-100 border-green-200"
                              : "text-gray-600 hover:text-gray-800 bg-gray-50 hover:bg-gray-100 border-gray-200"
                          }`}
                        >
                          {archivingId === product._id ? (
                            <Spinner size="sm" />
                          ) : product.archived ? (
                            <FaUndo className="text-sm" />
                          ) : (
                            <FaBoxOpen className="text-sm" />
                          )}
                        </button>
                        <button
                          onClick={() => setDeleteTarget(product)}
                          title="Delete"
                          className="inline-flex items-center justify-center w-9 h-9 text-red-600 hover:text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors"
                        >
                          <FaTrash className="text-sm" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination — shared bar (was every page number in a row) */}
      <Pagination page={currentPage} totalPages={totalPages} onChange={setCurrentPage} />


      {/* Delete confirmation modal — same pattern as the Stores & Users list */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-2xl p-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-5">
              <div className="flex-shrink-0 w-14 h-14 rounded-full bg-red-100 flex items-center justify-center">
                <FaTrash className="text-red-600 text-xl" />
              </div>
              <div className="flex-1">
                <h3 className="text-2xl font-bold text-gray-900">Delete this product?</h3>
                <p className="mt-2 text-gray-600 leading-relaxed">
                  You're about to permanently delete{" "}
                  <span className="font-semibold text-gray-900">{deleteTarget.title}</span>. This also
                  removes it from Shopify if it was synced there. This cannot be undone.
                </p>
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-5 py-2.5 rounded-lg font-semibold text-gray-700 border border-gray-300 hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60"
              >
                {deleting ? (
                  <>
                    <Spinner size="sm" color="white" /> Deleting...
                  </>
                ) : (
                  <>
                    <FaTrash className="text-sm" /> Delete permanently
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminProductsPage;
