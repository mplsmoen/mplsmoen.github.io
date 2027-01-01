// Builds Music/<YEAR>/albums.json: fetches each year-end list, merges the same album across lists,
// and finds it on Apple Music (iTunes Search API). Run by .github/workflows/music.yml, or locally:
//   node Music/scripts/aoty.mjs            (YEAR=2026 by default)
// To add a list: add a {id, name, short, url} entry under SOURCES[year]. If the site isn't one of the
// PARSERS below, the generic parser tries "N. Artist: Album" / "N. Artist – Album" headings; if that
// finds nothing, write a parser for the site (look at the page's HTML for the rank + title markup).
import {readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const YEAR = process.env.YEAR || "2026";
const OUT = process.env.OUT || join(dirname(fileURLToPath(import.meta.url)), "..", YEAR, "albums.json");

const SOURCES = {
  2026: [
    {id: "mplsmoen", name: "MplsMoen", short: "MplsMoen", file: "mplsmoen.txt", url: ""}, // the site owner's own list, first in Settings
    {id: "paste", name: "Paste", short: "Paste", url: "https://www.pastemagazine.com/music/aoty/the-50-best-albums-of-2026"},
    {id: "lobf", name: "The Line of Best Fit", short: "LOBF", url: "https://www.thelineofbestfit.com/features/articles/2026-best-albums-ranked"},
    {id: "cos", name: "Consequence", short: "CoS", url: "https://consequence.net/list/50-best-albums-of-2026/"},
    // appleNames: the list has typos ("Phoebe Brdigers"), so albums only it lists take Apple Music's spelling
    {id: "radiok", name: "Radio K", short: "Radio K", appleNames: true, url: "https://radiok.org/top-77-albums-2026",
     fix: {"Jane REmover": "Jane Remover", "Erykha Badu + The Alchemist": "Erykah Badu & The Alchemist"}}, // typos on albums Apple doesn't have
    {id: "kexp", name: "KEXP", short: "KEXP", url: "https://www.kexp.org/countdowns/best-albums-of-2026/"},
    {id: "magnet", name: "Magnet", short: "Magnet", url: "https://magnetmagazine.com/2026/12/23/magnets-top-30-albums-of-2026/"},
    // ranked list pasted by the user (pitchfork.com and its albumoftheyear.org mirror are blocked here and from Actions); #1 is a 3-way tie
    {id: "p4k-rock", name: "Pitchfork (Rock)", short: "P4K Rock", file: "p4k-rock.txt",
     url: "https://pitchfork.com/story/the-30-best-rock-albums-of-2026/"},
    // file: read from Music/<year>/<file> ("Rank | Artist | Album" lines) instead of the page (Reddit is blocked here and from Actions); url is only the link
    {id: "indieheads", name: "r/indieheads", short: "Indieheads", file: "indieheads.txt", url: "https://www.reddit.com/r/indieheads/s/AiEdJTd48y"},
    {id: "solace", name: "Solace", short: "Solace", file: "solace.txt", url: ""}, // pasted by the user, no link

  ],
};

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));

export const dec = s => s.replace(/<[^>]+>/g, "").replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d)).replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

// Each parser returns [{rank, artist, album}]
export const PARSERS = {
  // <h2>50. Greg Mendez: Beauty Land</h2>
  "pastemagazine.com": html => headings(html, /^(\d{1,3})\.\s+(.+?):\s+(.+)$/),
  // <span class="list_number">50</span> ... <h2 class="list_title">Jack White — <i>Frozen Charlotte</i></h2>
  "consequence.net": html => [...html.matchAll(/class="list_number">\s*(\d+)\s*<[\s\S]{0,1200}?class="list_title">([\s\S]*?)<\/h2>/g)]
    .map(m => { const [artist, ...rest] = dec(m[2]).split(/\s+[—–]\s+/); return {rank: +m[1], artist, album: rest.join(" — ")}; }),
  // <h2><div class="... rounded-full ...">11</div><div>You Seem Pretty Sad For A Girl So In Love by Olivia Rodrigo</div></h2>
  "thelineofbestfit.com": html => [...html.matchAll(/<h2[^>]*>\s*<div[^>]*rounded-full[^>]*>\s*(\d+)\s*<\/div>\s*<div>([\s\S]*?)<\/div>/g)]
    .map(m => { const t = dec(m[2]), i = t.lastIndexOf(" by "); return {rank: +m[1], artist: t.slice(i + 4), album: t.slice(0, i)}; }),
  // Pitchfork lists: <h2>Artist: <em>Album</em></h2>, sometimes numbered ("30. Artist: Album"), often unranked
  // Magnet: <strong>1) The Tubs</strong> <em>Hard Life</em> (Merge)<br> ... (number and artist sometimes in separate <strong>s)
  // Radio K: one <table>, rows of <td>rank</td><td>artist</td><td>album</td> (header row ARTIST | ALBUM)
  "radiok.org": html => [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(r => [...r[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => dec(c[1])))
    .filter(c => c.length >= 3 && /^\d{1,3}\.?$/.test(c[0]) && c[1] && c[2]).map(c => ({rank: parseInt(c[0]), artist: c[1], album: c[2]})),
  get "kexp.org"() { return this["radiok.org"]; }, // same rank | artist | album table
  "magnetmagazine.com": html => html.split(/<br\s*\/?>|<\/p>/i).map(c => {
    const m = c.match(/^([\s\S]*?)<em>([\s\S]*?)<\/em>/i);
    const a = m && dec(m[1].replace(/^[\s\S]*<p\b[^>]*>/i, "")).match(/^(\d{1,3})\)\s*(.+)$/);
    return a && {rank: +a[1], artist: a[2].trim(), album: dec(m[2])};
  }).filter(Boolean),
  // Album of the Year list pages: <div class="albumListRow"> ... <span itemprop="position">1</span> ... <h2 class="albumListTitle"><a>Artist - Album</a></h2>
  "albumoftheyear.org": html => {
    const rows = html.split(/class="albumListRow\b/).slice(1);
    const fromRows = rows.map(r => {
      const t = r.match(/class="albumListTitle[^"]*"[^>]*>([\s\S]*?)<\/h2>/);
      const n = r.match(/itemprop="position"[^>]*>\s*(\d+)/) || r.match(/class="albumListRank[^"]*"[^>]*>[\s\S]*?(\d+)/);
      return t && {rank: n ? +n[1] : null, text: dec(t[1])};
    }).filter(Boolean);
    const items = fromRows.length ? fromRows
      : [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map(m => ({rank: null, text: dec(m[1])}));
    return items.map(({rank, text}) => { const m = text.match(/^(.+?)\s+[-–—]\s+(.+)$/); return m && {rank, artist: m[1], album: m[2]}; }).filter(Boolean);
  },
  "pitchfork.com": html => {
    const hs = [...html.matchAll(/<h[2-3][^>]*>([\s\S]*?)<\/h[2-3]>/gi)].map(m => m[1]);
    const withEm = hs.filter(h => /<(em|i)\b/i.test(h));
    return (withEm.length >= 5 ? withEm : hs).map(h => dec(h).match(/^(?:#?(\d{1,3})[.)]?\s+)?(.+?)(?::\s+|\s+[—–-]\s+)(.+)$/))
      .filter(Boolean).map(m => ({rank: m[1] ? +m[1] : null, artist: m[2].trim(), album: m[3].trim()}));
  },
};
function headings(html, re) {
  return [...html.matchAll(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/gi)].map(m => dec(m[1]).match(re)).filter(Boolean)
    .map(m => ({rank: +m[1], artist: m[2].trim(), album: m[3].trim()}));
}
const generic = html => headings(html, /^#?(\d{1,3})[.)]?\s+(.+?)(?::|\s[—–-])\s+(.+)$/);

async function get(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, {headers: {"user-agent": UA, accept: "text/html,application/json"}});
      if (r.ok) return await r.text();
      if (i >= tries || ![403, 429, 500, 502, 503, 504].includes(r.status)) throw new Error("HTTP " + r.status);
    } catch (e) { if (i >= tries) throw e; }
    await sleep(5000 * i);
  }
}

async function readList(src) {
  if (src.file) {
    const items = readFileSync(join(dirname(OUT), src.file), "utf8").split("\n").filter(l => l.trim() && !l.startsWith("#"))
      .map(l => l.split("|").map(x => x.trim())).map(([r, artist, album]) => ({rank: +r, artist, album}));
    console.log(`  from ${src.file}; first: ${items.slice(0, 3).map(i => `${i.rank}. ${i.artist} — ${i.album}`).join(" | ")}`);
    items.ranked = true;
    return items;
  }
  const host = new URL(src.url).hostname.replace(/^www\./, "");
  const html = await get(src.url);
  let items = (PARSERS[host] || generic)(html).map(i => i && src.fix ? {...i, artist: src.fix[i.artist] || i.artist, album: src.fix[i.album] || i.album} : i);
  if (!items.length && PARSERS[host]) items = generic(html);
  // unranked list (no numbers): keep page order, flag it so every entry scores the same
  const ranked = src.ranked !== false && items.some(i => i.rank);
  if (!ranked) items = items.map((i, n) => ({...i, rank: src.ranked === false && i.rank ? i.rank : n + 1}));
  else items = items.filter(i => i.rank);
  const seen = new Set();
  items = items.filter(i => i.artist && i.album && !seen.has(i.rank) && seen.add(i.rank)).sort((a, b) => a.rank - b.rank);
  if (items.length < 5) {
    const classes = [...new Set([...html.matchAll(/class="([^"]{3,40})"/g)].map(m => m[1]))].slice(0, 60).join(", ");
    console.warn(`  page was ${html.length} bytes; title: ${dec((html.match(/<title>([\s\S]*?)<\/title>/i) || ["", ""])[1])}; classes: ${classes}`);
    throw new Error(`only ${items.length} entries parsed`);
  }
  console.log(`  ${ranked ? "ranked" : "UNRANKED"}; first: ${items.slice(0, 3).map(i => `${i.rank}. ${i.artist} — ${i.album}`).join(" | ")}`);
  items.ranked = ranked;
  return items;
}

// --- matching ---
export const norm = s => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[‘’ʼ`]/g, "'").replace(/\s*[([][^)\]]*(deluxe|edition|version|remaster|expanded|bonus)[^)\]]*[)\]]/g, "")
  .replace(/\s+-\s+(ep|single)$/, "").replace(/&/g, " and ").replace(/^the\s+/, "").replace(/[^a-z0-9$@]+/g, "");
function bigrams(s) { const b = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); b.set(g, (b.get(g) || 0) + 1); } return b; }
export function sim(a, b) {
  a = norm(a); b = norm(b);
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a), B = bigrams(b); let n = 0;
  for (const [g, c] of A) n += Math.min(c, B.get(g) || 0);
  return 2 * n / (a.length - 1 + b.length - 1);
}
// a list may bundle releases ("Blame the Clown + Florida Water Blues"): its first title matches the single album
const first = t => t.split(/\s+\+\s+/)[0];
const sameAlbum = (x, y) => sim(x.artist, y.artist) >= 0.8 && (sim(x.album, y.album) >= 0.75 || sim(first(x.album), first(y.album)) >= 0.9);

const EXTRA = /\b(live|audiotree|session|sessions|remix|remixes|instrumentals?|karaoke|acoustic|demos?|commentary)\b/i;
// Apple Music candidates must be the same artist and title, released this year or last, and not a live/remix version the list didn't name
export function goodMatch(artist, album, r) {
  const a = sim(artist, r.artistName), t = sim(album, r.collectionName);
  if (a < 0.7 || t < 0.75) return 0;
  const y = +String(r.releaseDate).slice(0, 4);
  if (y && y < +YEAR - 1) return 0;
  const extra = String(r.collectionName).match(EXTRA);
  if (extra && !new RegExp("\\b" + extra[1] + "\\b", "i").test(album)) return 0;
  return a + t - (/ - Single$/.test(r.collectionName) ? 0.3 : 0) + (y === +YEAR ? 0.15 : 0);
}

async function itunes(q, path = "search", params = "entity=album&limit=25&term=") {
  for (let i = 1; i <= 8; i++) {
    await sleep(3000); // the Search API allows roughly 20 calls a minute, and refuses some calls (403) at random
    try {
      const r = await fetch(`https://itunes.apple.com/${path}?country=us&${params}${encodeURIComponent(q)}`, {headers: {"user-agent": UA}});
      if (r.ok) return (await r.json()).results || [];
      if (i > 3) console.warn(`  itunes HTTP ${r.status}, retrying`);
    } catch (e) { console.warn(`  itunes ${e.message}, retrying`); }
    await sleep(i < 4 ? 2000 * i : 30000);
  }
  throw new Error("iTunes Search API kept refusing");
}

const amOf = r => ({id: r.collectionId, u: r.collectionViewUrl.replace(/[?&]uo=\d+/, ""),
  art: r.artworkUrl100.replace(/\/100x100bb\./, "/300x300bb."), g: r.primaryGenreName || "",
  n: r.artistName + " — " + r.collectionName, y: String(r.releaseDate).slice(0, 10)});
function pick(artist, album, res) {
  let best = null, bestScore = 0;
  for (const r of res) { const sc = r.collectionId && goodMatch(artist, album, r); if (sc > bestScore) { best = r; bestScore = sc; } }
  return best && amOf(best);
}

// Album search first; the search index lags on many new releases, so then list the artist's albums (lookup by artist id)
async function apple(artist, album) {
  try {
    for (const term of [`${artist} ${album}`, album]) {
      const q = term.replace(/[$*@]/g, " ").replace(/\s+/g, " ").trim();
      const hit = q && pick(artist, album, await itunes(q));
      if (hit) return hit;
    }
    const main = artist.split(/\s+(?:&|and|x|with|feat\.?)\s+|,\s*/i)[0];
    const artists = (await itunes(main.replace(/[$*@]/g, " ").trim() || main, "search", "entity=musicArtist&limit=5&term="))
      .filter(r => sim(main, r.artistName) >= 0.8).slice(0, 2);
    for (const ar of artists) {
      const hit = pick(artist, album, await itunes(String(ar.artistId), "lookup", "entity=album&limit=200&sort=recent&id="));
      if (hit) return hit;
    }
  } catch (e) { console.warn(`  apple lookup failed for ${artist} / ${album}: ${e.message}`); return undefined; }
  return null;
}

async function main() {
  const sources = SOURCES[YEAR];
  if (!sources) throw new Error("No SOURCES for " + YEAR);
  let prev = {sources: [], albums: []};
  try { prev = JSON.parse(readFileSync(OUT, "utf8")); } catch {}

  const lists = {}, meta = [];
  for (const s of sources) {
    try { lists[s.id] = await readList(s); console.log(`${s.id}: ${lists[s.id].length} albums`); }
    catch (e) {
      console.warn(`${s.id}: ${e.message}; keeping the previous copy`);
      lists[s.id] = prev.albums.filter(a => a.ranks[s.id]).map(a => ({rank: a.ranks[s.id], artist: a.artist, album: a.album}));
    }
    const ranked = lists[s.id].ranked ?? prev.sources.find(p => p.id === s.id)?.ranked ?? true;
    meta.push({id: s.id, name: s.name, short: s.short, url: s.url, n: lists[s.id].length, ...(ranked ? {} : {ranked: false})});
  }

  if (!Object.values(lists).some(l => l.length)) throw new Error("No list could be read; nothing written");

  // merge the same album across lists; the first list that has it gives the spelling shown
  let albums = [];
  for (const s of sources) for (const it of lists[s.id]) {
    let a = albums.find(x => sameAlbum(x, it));
    if (!a) albums.push(a = {artist: it.artist, album: it.album, ranks: {}, ...(s.appleNames ? {fix: 1} : {})});
    if (!a.ranks[s.id] || it.rank < a.ranks[s.id]) a.ranks[s.id] = it.rank;
  }

  const old = new Map(prev.albums.filter(a => a.am).map(a => [norm(a.artist) + "|" + norm(a.album), a.am]));
  let looked = 0, miss = [];
  for (const a of albums) {
    const k = norm(a.artist) + "|" + norm(a.album);
    let am = old.get(k) || prev.albums.find(p => p.am && sameAlbum(p, a))?.am;
    if (am && !(am.n && goodMatch(a.artist, a.album, {artistName: am.n.split(" — ")[0], collectionName: am.n.split(" — ").slice(1).join(" — "), releaseDate: am.y}))) am = null;
    if (!am) { am = await apple(a.artist, a.album); looked++; }
    if (am) a.am = am; else miss.push(`${a.artist} — ${a.album}`);
    if (a.fix && am?.n) { // Apple's spelling of artist and title (match already checked), without its "- Single"/"(Deluxe)" tags
      const [ar, ...t] = am.n.split(" — ");
      a.artist = ar;
      a.album = t.join(" — ").replace(/\s+-\s+(Single|EP)$/i, "").replace(/\s*[([][^)\]]*(deluxe|edition|version|remaster|expanded|bonus)[^)\]]*[)\]]/gi, "").trim() || a.album;
    }
    delete a.fix;
  }
  // albums that turned out to be the same Apple Music release (spelled differently in two lists) are merged
  const byId = new Map();
  albums = albums.filter(a => {
    const o = a.am && byId.get(a.am.id);
    if (!o) { if (a.am) byId.set(a.am.id, a); return true; }
    for (const [s, r] of Object.entries(a.ranks)) if (!o.ranks[s] || r < o.ranks[s]) o.ranks[s] = r;
    console.log(`merged "${a.artist} — ${a.album}" into "${o.artist} — ${o.album}"`);
    return false;
  });

  console.log(`${albums.length} albums, ${looked} Apple Music lookups, ${miss.length} not found${miss.length ? ":\n  " + miss.join("\n  ") : ""}`);
  const out = {year: +YEAR, sources: meta, albums};
  const json = JSON.stringify(out).replace(/\{"artist"/g, '\n{"artist"');
  const was = JSON.stringify({...prev, updated: undefined});
  if (JSON.stringify(out) !== was) writeFileSync(OUT, json.replace(/^\{/, `{"updated":"${new Date().toISOString()}",`) + "\n");
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
