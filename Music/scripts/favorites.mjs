// Builds Music/FavoriteAlbums/albums.json from Music/FavoriteAlbums/albums.txt ("Artist | Album [| Apple id]"):
// finds each album on Apple Music (iTunes Search API) for its link, artwork, release year and genre.
// Run by .github/workflows/favorites.yml, or locally:  node Music/scripts/favorites.mjs
// Previous matches are reused from the JSON, so only new or changed lines are looked up.
import {readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import {sim} from "./aoty.mjs";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "FavoriteAlbums");
const OUT = process.env.OUT || join(DIR, "albums.json");
const UA = "mplsmoen.github.io favorite-albums";
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function itunes(path, params) {
  for (let i = 1; i <= 8; i++) {
    await sleep(3000); // the Search API allows roughly 20 calls a minute
    try {
      const r = await fetch(`https://itunes.apple.com/${path}?country=us&${params}`, {headers: {"user-agent": UA}});
      if (r.ok) return (await r.json()).results || [];
      if (i > 3) console.warn(`  itunes HTTP ${r.status}, retrying`);
    } catch (e) { console.warn(`  itunes ${e.message}, retrying`); }
    await sleep(i < 4 ? 2000 * i : 30000);
  }
  throw new Error("iTunes Search API kept refusing");
}

const amOf = r => ({id: r.collectionId, u: r.collectionViewUrl.replace(/[?&]uo=\d+/, ""),
  art: r.artworkUrl100.replace(/\/100x100bb\./, "/300x300bb."), g: r.primaryGenreName || "",
  y: +String(r.releaseDate).slice(0, 4), n: r.collectionName, a: r.artistName});

// Same artist and title; the Music app's PDF cuts long titles off, so a title may match the start of Apple's.
// Prefer the exact title, then the original release over deluxe/expanded reissues; no singles unless the list says so.
const flat = s => String(s).toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
const REISSUE = /\b(deluxe|expanded|anniversary|remaster(ed)?|bonus)\b/i;
function score(artist, album, r, want) {
  if (!r.collectionId || r.wrapperType !== "collection") return 0;
  const name = String(r.collectionName);
  if (/ - Single$/.test(name) && !/\bsingle\b/i.test(album)) return 0; // only when the list itself names a single
  const a = sim(artist, r.artistName);
  const t = Math.max(sim(album, name), album.length >= 25 ? sim(album, name.slice(0, album.length)) : 0);
  if (a < 0.6 || t < 0.75) return 0;
  const y = +String(r.releaseDate).slice(0, 4);
  return a + t + (want ? (y === want ? 0.3 : Math.abs(y - want) <= 1 ? 0.15 : 0) : 0) + (flat(name) === flat(album) ? 0.5 : 0)
    - (REISSUE.test(name) && !REISSUE.test(album) ? 0.3 : 0) - (y ? (y - 2020) / 1000 : 0);
}
function pick(artist, album, res, want) {
  let best = null, bs = 0;
  for (const r of res) { const s = score(artist, album, r, want); if (s > bs) { best = r; bs = s; } }
  return best;
}

// Album search first, then the artist's whole catalog; stop early only on an exact title
// want: the year the list gives, so a 1995 album matches the 1995 release, not a later remaster
async function apple(artist, album, want) {
  const clean = s => s.replace(/[$*@#]/g, " ").replace(/\s*\((feat|with)\.?[^)]*\)?/i, "").replace(/\s+/g, " ").trim();
  const found = [];
  const done = () => { const b = pick(artist, album, found, want); return b && flat(b.collectionName) === flat(album); };
  for (const term of [`${artist} ${album}`, album, `${artist} ${album.split(/[:(\[-]/)[0]}`]) {
    found.push(...await itunes("search", "entity=album&limit=25&term=" + encodeURIComponent(clean(term))));
    if (done()) break;
  }
  if (!done()) {
    const names = [...new Set([artist, artist.split(/\s+(?:&|and|with)\s+|,\s*/i)[0]])];
    const ids = new Set();
    for (const n of names) {
      for (const ar of (await itunes("search", "entity=musicArtist&limit=5&term=" + encodeURIComponent(clean(n))))
        .filter(r => sim(n, r.artistName) >= 0.8).slice(0, 2)) ids.add(ar.artistId);
      if (ids.size) break;
    }
    for (const id of ids) found.push(...await itunes("lookup", `entity=album&limit=200&id=${id}`));
  }
  const best = pick(artist, album, found, want);
  return best ? amOf(best) : null;
}

const decode = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const clean = s => decode(String(s).replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/[ \t\u00a0]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
// Apple's generic page blurb, not an album note
const generic = s => !s || /^Listen to\b[\s\S]*\bon\s+Apple\s+Music/i.test(s);
async function notes(url) {
  let html;
  for (let i = 1; i <= 3 && html === undefined; i++) {
    await sleep(1500);
    try {
      const r = await fetch(url, {headers: {"user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", "accept-language": "en-US"}});
      if (r.ok) html = await r.text(); else console.warn(`  ${url}: HTTP ${r.status}`);
    } catch (e) { console.warn(`  ${url}: ${e.message}`); }
  }
  if (html === undefined) return null;
  const found = [];
  // 1. the page data: the album header's notes modal ("paragraphText"), or a standard/short editorial note
  const data = html.match(/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/);
  if (data) {
    const walk = (o, depth = 0) => {
      if (!o || typeof o !== "object" || depth > 40) return;
      if (typeof o.paragraphText === "string") found.push(o.paragraphText);
      if (o.editorialNotes && typeof o.editorialNotes === "object") found.push(o.editorialNotes.standard || o.editorialNotes.short || "");
      for (const v of Object.values(o)) walk(v, depth + 1);
    };
    try { walk(JSON.parse(data[1])); } catch {}
  }
  // 2. schema.org JSON-LD
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try { const j = JSON.parse(m[1]); if (j.description) found.push(j.description); } catch {}
  }
  const best = found.map(clean).filter(t => !generic(t)).sort((x, y) => y.length - x.length)[0];
  return best || "";
}

async function main() {
  const lines = readFileSync(join(DIR, "albums.txt"), "utf8").split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#"));
  let prev = [];
  try { prev = JSON.parse(readFileSync(OUT, "utf8")).albums; } catch {}
  const albums = [];
  for (const line of lines) {
    // extra fields: a 4-digit year (shown instead of Apple's, e.g. for an anniversary reissue) and/or an Apple album id
    const [artist, album, ...extra] = line.split("|").map(s => s.trim());
    const year = extra.find(x => /^(19|20)\d\d$/.test(x)), pin = extra.find(x => /^\d{5,}$/.test(x));
    if (!artist || !album) { console.warn("skipping line: " + line); continue; }
    const old = prev.find(p => p.artist === artist && p.album === album);
    let am = old && old.am && (!pin || String(old.am.id) === pin) ? old.am : undefined;
    if (!am) {
      try {
        if (pin) { const r = (await itunes("lookup", "id=" + pin)).find(r => r.collectionId); am = r ? amOf(r) : null; }
        else am = await apple(artist, album, year ? +year : 0);
      } catch (e) { console.warn(`  lookup failed for ${artist} / ${album}: ${e.message}`); am = old && old.am; }
      console.log(`${am ? "✓" : "✗"} ${artist} — ${album}${am ? `  →  ${am.a} — ${am.n} (${am.y}, ${am.g})` : ""}`);
    }
    albums.push({artist, album, ...(year ? {y: +year} : {}), ...(am ? {am} : {})});
  }
  // Apple Music's editorial album notes ("d"; "" = page read, no notes). The Search API doesn't have them, so read the album page.
  // music.apple.com is blocked in the cloud sandbox; the Action can reach it.
  let failed = 0;
  for (const a of albums) {
    if (a.am && a.am.d && generic(a.am.d.replace(/\u00a0/g, " "))) a.am.d = "";
    if (!a.am || a.am.d !== undefined || failed >= 5) continue;
    const d = await notes(a.am.u);
    if (d === null) { failed++; continue; }
    a.am.d = d;
    console.log(`${d ? "✓ notes" : "· no notes"}: ${a.artist} — ${a.album}`);
  }
  writeFileSync(OUT, JSON.stringify({albums}, null, 1) + "\n");
  console.log(`${albums.length} albums, ${albums.filter(a => !a.am).length} without an Apple Music match`);
}
main().catch(e => { console.error(e); process.exit(1); });
