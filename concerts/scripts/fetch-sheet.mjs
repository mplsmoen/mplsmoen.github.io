// Builds concerts/concerts.json from the Google Sheet.
// Downloads the sheet as .xlsx (CSV would lose bold, and bold = Minneapolis band),
// reads the "concerts" tab (Date | Venue | HEADLINER / OPENERS | NOTES) and writes
// date, venue and bands only. Notes and the other tabs are NOT published.
//
// Optional: SETLISTFM_KEY (repo secret) looks up the exact setlist.fm page for each
// show's headliner. Results are cached in the output file, so only new shows are queried.
//
// Optional: SHOWS_ICS_URL (repo secret; it contains a private token) is a calendar feed
// of upcoming shows. They go into `upcoming` only, never into the attended `shows`.
//
// Env: OUT (output path), SRC (local .xlsx instead of downloading), SETLISTFM_KEY,
// SHOWS_ICS_URL, ICS_SRC (local .ics instead of downloading).
import ExcelJS from "exceljs";
import { parseICS } from "./ics.mjs";
import { readFile, writeFile } from "node:fs/promises";

const SHEET_ID = "1z-S3qWX7ypq33PHO8S-ZSbpLgaD9SdewGELOV3HASD4";
const TAB = "concerts";
const OUT = process.env.OUT || "concerts/concerts.json";
const KEY = process.env.SETLISTFM_KEY;

async function load() {
  if (process.env.SRC) return readFile(process.env.SRC);
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx`);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const pad = (n) => String(n).padStart(2, "0");

// Cell -> [{t, b}] text runs with a bold flag.
function runs(cell) {
  let v = cell.value;
  if (v == null) return [];
  if (typeof v === "object" && "result" in v) v = v.result;
  if (v instanceof Date) return [{ t: `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`, b: false }];
  const cb = !!cell.font?.bold;
  if (typeof v === "object" && v.richText) return v.richText.map((r) => ({ t: r.text, b: r.font?.bold ?? cb }));
  if (typeof v === "object" && v.text) return [{ t: String(v.text), b: cb }];
  return [{ t: String(v), b: cb }];
}
const text = (cell) => runs(cell).map((r) => r.t).join("").trim();

// "Headliner / Opener / Opener" -> [[name, 1 if mostly bold else 0], ...]
function bands(cell) {
  const chars = [];
  for (const r of runs(cell)) for (const ch of r.t) chars.push([ch, !!r.b]);
  const out = [];
  let cur = [];
  const flush = () => {
    const name = cur.map((c) => c[0]).join("").replace(/\s+/g, " ").trim();
    const letters = cur.filter((c) => c[0].trim());
    const bold = letters.filter((c) => c[1]).length;
    if (name) out.push([name, bold * 2 > letters.length ? 1 : 0]);
    cur = [];
  };
  for (const c of chars) c[0] === "/" ? flush() : cur.push(c);
  flush();
  return out;
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.load(await load());
const ws = wb.getWorksheet(TAB);
if (!ws) throw new Error(`No "${TAB}" tab in the spreadsheet`);

const shows = [];
ws.eachRow((row, i) => {
  if (i === 1) return; // header
  const d = text(row.getCell(1));
  if (!/^\d{4}-\d\d-\d\d$/.test(d)) return;
  const a = bands(row.getCell(3));
  if (!a.length) return;
  shows.push({ d, v: text(row.getCell(2)), a });
});
shows.sort((x, y) => (x.d < y.d ? 1 : x.d > y.d ? -1 : 0));

// ---- setlist.fm lookups (optional) ----
let prev = {};
try {
  prev = JSON.parse(await readFile(OUT, "utf8"));
} catch {}
const cache = prev.setlists || {};
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (d) => (Date.parse(today) - Date.parse(d)) / 864e5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let calls = 0;
async function search(artist, d) {
  const [y, m, day] = d.split("-");
  const url = `https://api.setlist.fm/rest/1.0/search/setlists?artistName=${encodeURIComponent(artist)}&date=${day}-${m}-${y}`;
  for (let attempt = 0; ; attempt++) {
    await sleep(1500);
    calls++;
    const res = await fetch(url, { headers: { "x-api-key": KEY, Accept: "application/json" } });
    if (res.status === 404) return "";
    if (res.status === 429 && attempt < 4) { await sleep(5000 * (attempt + 1)); continue; }
    if (res.status === 429) throw new Error("rate limited");
    if (!res.ok) throw new Error(`setlist.fm ${res.status}`);
    const list = (await res.json()).setlist || [];
    const pick = list.find((s) => s.venue?.city?.stateCode === "MN") || list[0];
    return pick?.url || "";
  }
}
// "Johnny Blue Skies - Sturgill Simpson", "Hiss Golden Messenger (solo)": try the
// cleaned name, then each part around " - ".
async function lookup(name, d) {
  const clean = name.replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim();
  const tries = [clean, ...(clean.includes(" - ") ? clean.split(" - ").map((x) => x.trim()) : [])];
  for (const t of [...new Set(tries)].filter(Boolean)) {
    const u = await search(t, d);
    if (u) return u;
  }
  return "";
}

const V = 2; // bump to re-check every cached miss after changing the lookup logic
if (KEY) {
  for (const s of shows) {
    if (s.d > today) continue;
    const k = `${s.d}|${s.a[0][0]}`;
    const c = cache[k];
    // A miss is final once the show was 60+ days old when checked; misses for recent
    // shows are re-checked every few days, since setlists often get added later.
    if (c && (c.u || (c.v === V && ((Date.parse(c.at) - Date.parse(s.d)) / 864e5 > 60 || daysAgo(c.at) < 3)))) continue;
    if (calls >= 900) break; // stay under the daily API quota (1440); the next run continues
    try {
      cache[k] = { u: await lookup(s.a[0][0], s.d), at: today, v: V };
    } catch (e) {
      console.log(`Stopping setlist lookups: ${e.message}`);
      break;
    }
  }
  console.log(`setlist.fm: ${calls} lookups`);
}
for (const s of shows) {
  const u = cache[`${s.d}|${s.a[0][0]}`]?.u;
  if (u) s.s = u;
}

// ---- upcoming shows from the calendar feed (optional) ----
const bkey = (n) => n.toLowerCase().replace(/\(.*?\)/g, "").replace(/^the\s+/, "").replace(/[^a-z0-9&]+/g, " ").trim();
const local = new Set(shows.flatMap((s) => s.a.filter((b) => b[1]).map((b) => bkey(b[0]))));
let upcoming = (prev.upcoming || []).filter((u) => u.d >= today);
const ICS = process.env.SHOWS_ICS_URL;
if (ICS || process.env.ICS_SRC) {
  try {
    let text;
    if (process.env.ICS_SRC) text = await readFile(process.env.ICS_SRC, "utf8");
    else {
      const res = await fetch(ICS.trim().replace(/^webcal:\/\//i, "https://"));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      text = await res.text();
    }
    upcoming = parseICS(text)
      .filter((u) => u.d >= today)
      .map((u) => ({ ...u, a: u.a.map(([n]) => [n, local.has(bkey(n)) ? 1 : 0]) }))
      .sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
    console.log(`Calendar feed: ${upcoming.length} upcoming shows`);
  } catch (e) {
    // The repo (and so its Action logs) is public: never print the feed address, which holds a private token
    const msg = ICS ? String(e.message).split(ICS.trim()).join("[feed]").replace(/(?:https?|webcal):\/\/\S+/gi, "[feed]") : e.message;
    console.log(`Calendar feed failed (${msg}); keeping the previous upcoming list`);
  }
}

await writeFile(OUT, JSON.stringify({ shows, upcoming, setlists: cache }) + "\n");
console.log(`Wrote ${OUT}: ${shows.length} shows`);
