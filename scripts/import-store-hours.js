/**
 * One-off import: seed `User.openingHours` from the Discover app's cached
 * opening hours.
 *
 * Why this exists: the mobile API answered `"hours": null` for every store,
 * so the iOS app said "Hours not listed" while the Discover website showed
 * Open/Closed. The real hours were resolved from Google Places and cached in
 * Supabase, which Ree cannot read - the project is Lovable Cloud and exposes
 * no service key. They were exported with Lovable's SQL editor
 * (`select store_id, hours, temporary_closure from store_hours;`) and are
 * imported here so they become Ree's own data: no outside service, nothing
 * metered, and unaffected by Lovable's Google Maps billing change.
 *
 * Usage:
 *   node --env-file=.env.local scripts/import-store-hours.js path/to/export.csv
 *   node --env-file=.env.local scripts/import-store-hours.js path/to/export.csv --apply
 *
 * Without --apply it is a DRY RUN: it reports exactly what it would write and
 * changes nothing. Run it that way first.
 *
 * Requires: MONGODB_URI
 *
 * Safe to re-run. It only ever sets `openingHours` on stores it can match by
 * _id, never touches another field, and skips rows whose week is malformed or
 * empty. A store that later edits its own hours is simply overwritten by this
 * if it is run again - so don't re-run it once stores start editing.
 */

const fs = require("node:fs");
const mongoose = require("mongoose");

const MONGODB_URI = process.env.MONGODB_URI;
const [, , csvPath, ...flags] = process.argv;
const APPLY = flags.includes("--apply");

if (!MONGODB_URI) {
  console.error("MONGODB_URI is not set. Run with --env-file=.env.local");
  process.exit(1);
}
if (!csvPath) {
  console.error("Usage: node --env-file=.env.local scripts/import-store-hours.js <export.csv> [--apply]");
  process.exit(1);
}

/** Splits one semicolon-delimited row, honouring "" quoting around the JSON. */
function splitRow(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === ";" && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The same rule `src/lib/mobile-api/storeHours.js` applies, kept identical on
 * purpose: a week the API would reject must never be written in the first
 * place. 7 entries, Sunday-first, each null or a valid HH:MM range.
 */
function normalizeWeek(raw) {
  if (!Array.isArray(raw) || raw.length !== 7) return null;
  const week = [];
  let any = false;
  for (const day of raw) {
    if (day === null) {
      week.push(null);
      continue;
    }
    if (typeof day !== "object") return null;
    const { open, close } = day;
    if (typeof open !== "string" || typeof close !== "string") return null;
    if (!HHMM.test(open) || !HHMM.test(close) || close <= open) return null;
    week.push({ open, close });
    any = true;
  }
  return any ? week : null;
}

const userSchema = new mongoose.Schema({}, { strict: false });
const User = mongoose.models.User || mongoose.model("User", userSchema, "users");

async function main() {
  const lines = fs.readFileSync(csvPath, "utf8").trim().split(/\r?\n/);
  const header = splitRow(lines[0]).map((h) => h.trim().toLowerCase());
  const iHours = header.indexOf("hours");
  const iId = header.indexOf("store_id");
  if (iHours === -1 || iId === -1) {
    console.error(`Expected "hours" and "store_id" columns, got: ${header.join(", ")}`);
    process.exit(1);
  }

  const parsed = [];
  const malformed = [];
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const cols = splitRow(line);
    const storeId = (cols[iId] || "").trim();
    const rawHours = (cols[iHours] || "").trim();
    if (!storeId) continue;
    if (!rawHours) continue; // no hours resolved for this store - nothing to import
    let week = null;
    try {
      week = normalizeWeek(JSON.parse(rawHours));
    } catch {
      malformed.push(storeId);
      continue;
    }
    if (!week) {
      malformed.push(storeId);
      continue;
    }
    parsed.push({ storeId, week });
  }

  console.log(`rows with a usable week : ${parsed.length}`);
  if (malformed.length) console.log(`rejected (malformed)    : ${malformed.length} -> ${malformed.join(", ")}`);

  await mongoose.connect(MONGODB_URI);

  let matched = 0;
  let missing = 0;
  let unchanged = 0;
  let wouldWrite = 0;
  const missingIds = [];

  for (const { storeId, week } of parsed) {
    if (!mongoose.Types.ObjectId.isValid(storeId)) {
      missing++;
      missingIds.push(storeId);
      continue;
    }
    const store = await User.findById(storeId).select("storename openingHours role").lean();
    if (!store || store.role !== "store") {
      missing++;
      missingIds.push(storeId);
      continue;
    }
    matched++;

    const before = JSON.stringify(
      Array.isArray(store.openingHours)
        ? store.openingHours.map((d) => (d && d.open ? { open: d.open, close: d.close } : null))
        : null,
    );
    if (before === JSON.stringify(week)) {
      unchanged++;
      continue;
    }
    wouldWrite++;
    console.log(`${APPLY ? "write " : "would "} ${store.storename}`);
    if (APPLY) {
      // updateOne, not save(): legacy store docs can fail full-document
      // validation on unrelated required fields they predate.
      await User.updateOne({ _id: storeId }, { $set: { openingHours: week } });
    }
  }

  console.log("");
  console.log(`matched a real store    : ${matched}`);
  console.log(`already up to date      : ${unchanged}`);
  console.log(`${APPLY ? "written" : "would write"}             : ${wouldWrite}`);
  console.log(`no such store in Ree    : ${missing}${missingIds.length ? ` -> ${missingIds.join(", ")}` : ""}`);
  if (!APPLY) console.log("\nDRY RUN - nothing was changed. Re-run with --apply to write.");

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
