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

// Same artist and title; the Music app's PDF cuts long titles off, so a title may match the start of Apple's
function score(artist, album, r) {
  if (!r.collectionId || r.wrapperType !== "collection") return 0;
  const a = sim(artist, r.artistName);
  const name = String(r.collectionName);
  const t = Math.max(sim(album, name), album.length >= 25 ? sim(album, name.slice(0, album.length)) : 0);
  if (a < 0.6 || t < 0.75) return 0;
  const y = +String(r.releaseDate).slice(0, 4);
  return a + t + (y >= 2020 ? 0.2 : 0) - (/ - Single$/.test(name) ? 0.3 : 0);
}
function pick(artist, album, res) {
  let best = null, bs = 0;
  for (const r of res) { const s = score(artist, album, r); if (s > bs) { best = r; bs = s; } }
  return best && amOf(best);
}

async function apple(artist, album) {
  const clean = s => s.replace(/[$*@#]/g, " ").replace(/\s*\((feat|with)\.?[^)]*\)?/i, "").replace(/\s+/g, " ").trim();
  for (const term of [`${artist} ${album}`, album, `${artist} ${album.split(/[:(\[-]/)[0]}`]) {
    const hit = pick(artist, album, await itunes("search", "entity=album&limit=25&term=" + encodeURIComponent(clean(term))));
    if (hit) return hit;
  }
  const main = artist.split(/\s+(?:&|and|with)\s+|,\s*/i)[0];
  const artists = (await itunes("search", "entity=musicArtist&limit=5&term=" + encodeURIComponent(clean(main))))
    .filter(r => sim(main, r.artistName) >= 0.8).slice(0, 2);
  for (const ar of artists) {
    const hit = pick(artist, album, await itunes("lookup", `entity=album&limit=200&id=${ar.artistId}`));
    if (hit) return hit;
  }
  return null;
}

async function main() {
  const lines = readFileSync(join(DIR, "albums.txt"), "utf8").split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#"));
  let prev = [];
  try { prev = JSON.parse(readFileSync(OUT, "utf8")).albums; } catch {}
  const albums = [];
  for (const line of lines) {
    const [artist, album, pin] = line.split("|").map(s => s.trim());
    if (!artist || !album) { console.warn("skipping line: " + line); continue; }
    const old = prev.find(p => p.artist === artist && p.album === album);
    let am = old && old.am && (!pin || String(old.am.id) === pin) ? old.am : undefined;
    if (!am) {
      try {
        if (pin) { const r = (await itunes("lookup", "id=" + pin)).find(r => r.collectionId); am = r ? amOf(r) : null; }
        else am = await apple(artist, album);
      } catch (e) { console.warn(`  lookup failed for ${artist} / ${album}: ${e.message}`); am = old && old.am; }
      console.log(`${am ? "✓" : "✗"} ${artist} — ${album}${am ? `  →  ${am.a} — ${am.n} (${am.y}, ${am.g})` : ""}`);
    }
    albums.push(am ? {artist, album, am} : {artist, album});
  }
  writeFileSync(OUT, JSON.stringify({albums}, null, 1) + "\n");
  console.log(`${albums.length} albums, ${albums.filter(a => !a.am).length} without an Apple Music match`);
}
main().catch(e => { console.error(e); process.exit(1); });
