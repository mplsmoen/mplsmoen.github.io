// Rebuilds Music/FavoriteAlbums/albums.txt from an Apple Music library/playlist export (Music app:
// File → Library → Export Playlist… on the "Fav Albums All" smart playlist, or Export Library…).
//   node Music/scripts/import-library.mjs ~/Downloads/Fav_Albums_All.xml
// Keeps every album with "Album Loved" (favorited album), one line per album: "Artist | Album | Year",
// Year = the year most of its tracks carry in the library. Then push albums.txt; favorites.yml does the Apple Music lookups.
// The XML itself is NOT committed: it holds local file paths and play history, and the repo is public.
import {readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "FavoriteAlbums", "albums.txt");
// library entries that are a stray track of an album already on the list
const SKIP = new Set(["Bon Iver | Bon Iver"]);

const file = process.argv[2];
if (!file) { console.error("usage: node Music/scripts/import-library.mjs <export.xml>"); process.exit(1); }
const xml = readFileSync(file, "utf8");

const unxml = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
// Each track is a flat <dict> of <key>…</key> followed by one value element
const tracksStart = xml.indexOf("<key>Tracks</key>"), playlistsStart = xml.indexOf("<key>Playlists</key>");
const body = xml.slice(tracksStart, playlistsStart > 0 ? playlistsStart : undefined);
const tracks = [];
for (const m of body.matchAll(/<dict>\s*<key>Track ID<\/key>([\s\S]*?)<\/dict>/g)) {
  const t = {};
  for (const f of m[1].matchAll(/<key>([^<]+)<\/key>\s*(?:<(string|integer|date|real)>([^<]*)<\/\2>|<(true|false)\/>)/g))
    t[unxml(f[1])] = f[4] ? f[4] === "true" : f[2] === "integer" ? +f[3] : unxml(f[3]);
  tracks.push(t);
}

// a compilation without an album artist is one album, not one per track artist,
// but only if its tracks really are by several artists (some single-artist albums carry the flag)
const compArtists = new Map();
for (const t of tracks) if (t["Album Loved"] && t.Album && t.Compilation && !t["Album Artist"]) {
  const k = t.Album.trim().toLowerCase();
  if (!compArtists.has(k)) compArtists.set(k, new Set());
  compArtists.get(k).add((t.Artist || "").trim().toLowerCase());
}
// one spelling per artist across the list: the one most tracks use ("Death Cab For Cutie" / "for")
const spell = new Map();
for (const t of tracks) {
  const n = (t["Album Artist"] || t.Artist || "").trim(); if (!n) continue;
  const k = n.toLowerCase(); if (!spell.has(k)) spell.set(k, new Map());
  spell.get(k).set(n, (spell.get(k).get(n) || 0) + 1);
}
const spelled = n => { const m = spell.get(n.toLowerCase()); return m ? [...m].sort((x, y) => y[1] - x[1])[0][0] : n; };

const albums = new Map();
for (const t of tracks) {
  if (!t["Album Loved"] || !t.Album) continue;
  const comp = t.Compilation && !t["Album Artist"] && compArtists.get(t.Album.trim().toLowerCase())?.size > 1;
  const artist = spelled((t["Album Artist"] || (comp ? "Various Artists" : t.Artist) || "").trim());
  const album = t.Album.trim().replace(/\s*[([]dis[ck] \d+[)\]]$/i, ""); // "Album (Disc 2)" is the same album
  // the library spells some artists two ways ("Death Cab For Cutie" / "for"): same album, any case
  const key = (artist + " | " + album).toLowerCase();
  if (!artist || SKIP.has(artist + " | " + album)) continue;
  if (!albums.has(key)) albums.set(key, {spellings: new Map(), years: new Map()});
  const a = albums.get(key), sp = artist + "\u0000" + album;
  a.spellings.set(sp, (a.spellings.get(sp) || 0) + 1);
  if (t.Year) a.years.set(t.Year, (a.years.get(t.Year) || 0) + 1);
}
// each album takes the spelling most of its tracks use
for (const a of albums.values()) [a.artist, a.album] = [...a.spellings].sort((x, y) => y[1] - x[1])[0][0].split("\u0000");

// "Album (Expanded Edition)" when "Album" by the same artist is also favorited: keep just the original
const EDITION = /\s*[([][^)\]]*\b(deluxe|expanded|edition|version|remaster(ed)?|anniversary)\b[^)\]]*[)\]]$/i;
for (const [key, a] of albums) {
  const base = a.album.replace(EDITION, "");
  if (base !== a.album && albums.has((a.artist + " | " + base).toLowerCase())) { albums.delete(key); console.log("skipping duplicate edition: " + a.artist + " | " + a.album); }
}

const clean = s => s.replace(/\|/g, "/");
const sortKey = s => s.toLowerCase().replace(/^the\s+/, "");
const lines = [...albums.values()]
  .sort((a, b) => sortKey(a.artist).localeCompare(sortKey(b.artist)) || a.album.localeCompare(b.album))
  .map(a => {
    const year = [...a.years].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0]?.[0];
    return [clean(a.artist), clean(a.album), year].filter(Boolean).join(" | ");
  });

// keep hand-added Apple id pins from the current file, and note what it had for the change report
let pins = new Map(), before = new Set();
try {
  for (const l of readFileSync(OUT, "utf8").split("\n")) {
    if (!l.includes("|") || l.startsWith("#")) continue;
    const f = l.split("|").map(s => s.trim()), id = f.slice(2).find(x => /^\d{5,}$/.test(x));
    before.add(f[0] + " | " + f[1]);
    if (id) pins.set(f[0] + " | " + f[1], id);
  }
} catch {}

const header = `# Favorite albums: every album favorited in Apple Music ("Album Loved").
# Generated by Music/scripts/import-library.mjs from a Music app export; re-run it with a new export to update.
# One per line: Artist | Album | Year (the library's year). An extra field with an Apple Music album id
# (the number at the end of the album's music.apple.com link) pins the match; pins survive re-imports.
`;
writeFileSync(OUT, header + lines.map(l => { const k = l.split(" | ").slice(0, 2).join(" | "); return pins.has(k) ? l + " | " + pins.get(k) : l; }).join("\n") + "\n");
console.log(`${tracks.length} tracks → ${lines.length} favorited albums → ${OUT}`);
const after = new Set(lines.map(l => l.split(" | ").slice(0, 2).join(" | ")));
const added = [...after].filter(k => !before.has(k)), removed = [...before].filter(k => !after.has(k));
if (before.size) {
  console.log(`\nAdded (${added.length}):` + (added.length ? "\n  + " + added.join("\n  + ") : " none"));
  console.log(`Removed (${removed.length}):` + (removed.length ? "\n  - " + removed.join("\n  - ") : " none"));
}
