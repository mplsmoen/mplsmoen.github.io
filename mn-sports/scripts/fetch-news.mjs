// Fetches team RSS feeds and writes news-extra.json for the page (run by .github/workflows/news.yml).
// Edit FEEDS to add, remove or fix a feed. "team" is the page's section id:
// vikings, timberwolves, twins, wild, united, lynx, gophers
import {readFileSync, writeFileSync} from "node:fs";

const OUT = process.env.OUT || "news-extra.json";
const NYT = "https://www.nytimes.com/athletic/rss/";
const PP = "https://www.twincities.com/sports/";

const FEEDS = [
  {team: "twins", src: "The Athletic", url: NYT + "mlb/twins/"},
  {team: "timberwolves", src: "The Athletic", url: NYT + "nba/timberwolves/"},
  {team: "wild", src: "The Athletic", url: NYT + "nhl/wild/"},
  // Jon Marthaler (https://www.jonmarthaler.com): feed address unknown (site is blocked in the cloud sandbox), so try the usual ones.
  // Everything from the feed is kept (the user's choice; no MNUFC keyword filter).
  {team: "united", src: "Jon Marthaler",
    urls: ["https://www.jonmarthaler.com/feed", "https://www.jonmarthaler.com/feed/", "https://www.jonmarthaler.com/rss/", "https://www.jonmarthaler.com/rss.xml", "https://www.jonmarthaler.com/index.xml", "https://www.jonmarthaler.com/atom.xml", "https://www.jonmarthaler.com/feed.xml"]},
  // Yahoo Sports MNUFC: Yahoo has no team feed, so read the team page's "Latest" list and open each new article once for its date
  {team: "united", src: "Yahoo Sports", url: "https://sports.yahoo.com/soccer/teams/minnesota/?tab=latest", match: /\b(minnesota|mnufc|loons?)\b/i, page: yahooTeamPage},
  {team: "gophers", src: "The Daily Gopher", url: "https://www.thedailygopher.com/rss/index.xml"}, // if this fails, try /rss/current
  // Pioneer Press addresses below are best guesses: check the Actions log and fix any that fail.
  ...[["vikings", "nfl/minnesota-vikings"], ["timberwolves", "nba/minnesota-timberwolves"], ["twins", "mlb/minnesota-twins"],
      ["wild", "nhl/minnesota-wild"], ["lynx", "wnba/minnesota-lynx"], ["united", "soccer/minnesota-united-fc"],
      ["gophers", "college/gophers"]].map(([team, p]) => ({team, src: "Pioneer Press", url: PP + p + "/feed/"})),
];

const dec = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&#0?39;|&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi,(m,h)=>String.fromCodePoint(parseInt(h,16))).replace(/&#(\d+);/g,(m,d)=>String.fromCodePoint(+d)).replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim();
const tag = (x, t) => { const m = x.match(new RegExp(`<${t}(?![\\w:-])[^>]*>([\\s\\S]*?)</${t}>`, "i")); return m ? dec(m[1]) : ""; };
const unesc = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&");

// Finds a story photo: media:content / media:thumbnail, an image enclosure, or the first <img> in the item's HTML
function findImg(b) {
  let m = b.match(/<media:(?:content|thumbnail)\b[^>]*?\burl=["']([^"']+)["']/i);
  if (!m) { const e = b.match(/<enclosure\b[^>]*>/i); if (e && /image\//i.test(e[0])) m = e[0].match(/\burl=["']([^"']+)["']/i); }
  if (!m) m = unesc(b).match(/<img\b[^>]*?\bsrc=["']([^"']+)["']/i);
  let u = m ? unesc(m[1]).trim() : "";
  if (u.startsWith("//")) u = "https:" + u;
  return /^https:\/\//i.test(u) && !/(1x1|pixel|spacer|\.(mp4|mov|m3u8)(\?|$))/i.test(u) ? u : "";
}

// Twins Daily's feed has no author names, so read the byline link ("By <a href=/profile/26399-ray-stuedemann/>") from the article page
export function pageAuthor(html) {
  let m = html.match(/\bBy,?\s*(?:<[^>]*>\s*)*<a\b[^>]*href=["'][^"']*\/profile\/(\d+-[a-z0-9-]+)\/?["']/i);
  if (!m) m = html.match(/<a\b[^>]*href=["'][^"']*\/profile\/(\d+-[a-z0-9-]+)\/?["'][^>]*title=["']Go to [^"']*profile["']/i);
  return m ? m[1] : "";
}

// Reads a Yahoo Sports team page: article links from the page, then headline/date/photo/summary from each article's meta tags.
// Articles already in the previous news-extra.json are reused instead of fetched again.
export function articleMeta(html) {
  const meta = k => { const m = html.match(new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${k}["'][^>]*>`, "i")); const c = m && m[0].match(/content=["']([^"']*)["']/i); return c ? unesc(c[1]).trim() : ""; };
  const ld = (html.match(/"datePublished"\s*:\s*"([^"]+)"/) || [])[1] || "";
  const tm = (html.match(/<time[^>]+datetime=["']([^"']+)["']/i) || [])[1] || "";
  const d = new Date(meta("article:published_time") || meta("og:article:published_time") || ld || meta("pubdate") || tm);
  const title = (meta("og:title") || (html.match(/<title>([^<]*)<\/title>/i) || [])[1] || "").replace(/\s*[-|]\s*Yahoo Sports\s*$/i, "").trim();
  const img = meta("og:image"), desc = meta("og:description") || meta("description");
  return {title: dec(title), ts: isNaN(d) ? null : d.toISOString(), desc: desc.length > 400 ? desc.slice(0, 400) : desc, ...(/^https:\/\//.test(img) ? {img} : {})};
}
async function yahooTeamPage(html, prev) {
  const links = [...new Set([...html.matchAll(/href=["']((?:https:\/\/sports\.yahoo\.com)?\/(?:[a-z-]+\/)*articles\/[^"'?#]+\.html)["']/gi)]
    .map(m => m[1].startsWith("/") ? "https://sports.yahoo.com" + m[1] : m[1]))].slice(0, 20);
  const old = new Map((prev.items || []).filter(i => i.src === "Yahoo Sports").map(i => [i.url, i]));
  const out = await Promise.all(links.map(async url => {
    if (old.has(url)) { const {team, src, ...i} = old.get(url); return i; }
    try {
      const r = await fetch(url, {headers: {"user-agent": "Mozilla/5.0 (compatible; mn-sports-headlines/1.0)"}, signal: AbortSignal.timeout(20000)});
      if (!r.ok) return null;
      return {url, ...articleMeta(await r.text())};
    } catch { return null; }
  }));
  return out.filter(i => i && i.title && i.ts);
}

export function parseFeed(xml) {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
  return blocks.map(b => {
    let url = tag(b, "link");
    if (!url) { const m = b.match(/<link[^>]*href="([^"]+)"/i); url = m ? m[1] : ""; }
    const d = new Date(tag(b, "pubDate") || tag(b, "published") || tag(b, "updated") || tag(b, "dc:date"));
    const desc = (tag(b, "description") || tag(b, "summary") || tag(b, "content:encoded") || tag(b, "content")).replace(/\s+/g, " ").trim();
    const img = findImg(b);
    const by = (tag(b, "dc:creator") || tag(b, "author") || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return {title: tag(b, "title"), url, ts: isNaN(d) ? null : d.toISOString(), desc: desc.length > 400 ? desc.slice(0, 400) : desc, ...(img ? {img} : {}), ...(by ? {by} : {})};
  }).filter(i => i.title && i.url && i.ts);
}

async function main() {
  let prev = {items: [], status: {}};
  try { prev = JSON.parse(readFileSync(OUT, "utf8")); } catch {}
  const status = {}, items = [];
  await Promise.all(FEEDS.map(async f => {
    const key = `${f.team}|${f.src}`;
    try {
      let list = [], note = "", errs = [];
      for (const url of f.urls || [f.url]) { // several urls = try each until one gives stories
        try {
          const r = await fetch(url, {headers: {"user-agent": "Mozilla/5.0 (compatible; mn-sports-headlines/1.0)", accept: "application/rss+xml, application/xml, text/xml, */*"}, signal: AbortSignal.timeout(20000)});
          if (!r.ok) throw new Error("HTTP " + r.status);
          const txt = await r.text();
          list = f.page ? await f.page(txt, prev) : parseFeed(txt);
          const n0 = list.length;
          if (f.match) list = list.filter(i => f.match.test(i.title + " " + i.desc + " " + i.url.replace(/[-_/]/g, " ")));
          if (!list.length) throw new Error(n0 ? `none of ${n0} matched` : "no items found");
          if (f.urls) note = ` from ${url}${f.match ? ` (${list.length} of ${n0} matched)` : ""}`;
          break;
        } catch (e) { errs.push((f.urls ? url.replace(/^https:\/\/[^/]+/, "") + " " : "") + e.message); }
      }
      if (!list.length) throw new Error(errs.join("; "));
      if (f.authors) { // keep only stories by the listed writers; the author comes from the feed, else from the article page (cached by URL)
        const norm = x => (x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ");
        const cache = new Map((prev.items || []).filter(i => i.by).map(i => [i.url, i.by]));
        await Promise.all(list.map(async i => {
          if (i.by) return;
          if (cache.has(i.url)) { i.by = cache.get(i.url); return; }
          try {
            const pr = await fetch(i.url, {headers: {"user-agent": "Mozilla/5.0 (compatible; mn-sports-headlines/1.0)"}, signal: AbortSignal.timeout(20000)});
            if (pr.ok) i.by = pageAuthor(await pr.text());
          } catch {}
        }));
        const n0 = list.length, unknown = list.filter(i => !i.by).length;
        list = list.filter(i => i.by && f.authors.some(a => norm(i.by).includes(a)));
        note = ` (${n0 - list.length} skipped: other writers${unknown ? `, ${unknown} author not found` : ""})`;
      }
      const got = list.sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 15);
      if (!got.length && !f.authors) throw new Error("no items found");
      got.forEach(i => items.push({team: f.team, src: f.src, ...i}));
      status[key] = "ok " + got.length + (typeof note === "string" ? note : "");
    } catch (e) {
      status[key] = "error: " + e.message;
      (prev.items || []).filter(i => i.team === f.team && i.src === f.src).forEach(i => items.push(i)); // keep the last good copy
    }
    console.log(key, status[key]);
  }));
  // TEMPORARY: describe the PWHL Frost schedule page (the user's link) so a parser can be written; remove after one run
  try {
    const r = await fetch("https://www.thepwhl.com/en/teams/minnesota-frost/schedule", {headers: {"user-agent": "Mozilla/5.0 (compatible; mn-sports-headlines/1.0)"}, signal: AbortSignal.timeout(20000)});
    const h = await r.text(), uniq = a => [...new Set(a)];
    const txt = h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const i = txt.search(/(Ottawa|Boston|Montr|Toronto|New York|Seattle|Vancouver)/);
    status["probe|pwhl"] = JSON.stringify({http: r.status, len: h.length,
      scripts: uniq([...h.matchAll(/<script[^>]+src=["']([^"']+)/gi)].map(m => m[1])).slice(0, 25),
      iframes: uniq([...h.matchAll(/<iframe[^>]+src=["']([^"']+)/gi)].map(m => m[1])),
      dataUrls: uniq([...h.matchAll(/https?:\/\/[^"'\s<>]*(?:hockeytech|lscluster|leaguestat|feed|api|json)[^"'\s<>]*/gi)].map(m => m[0])).slice(0, 25),
      mentions: uniq([...h.matchAll(/.{0,80}(?:client_code|clientCode|hockeytech|lscluster|ht_key|apiKey|statviewfeed|schedule-widget|data-league|data-team|data-season).{0,120}/gi)].map(m => m[0])).slice(0, 20),
      jsonld: (h.match(/application\/ld\+json/gi) || []).length, nextData: /__NEXT_DATA__|__NUXT__|wp-json/.test(h),
      textAroundOpponent: i < 0 ? "" : txt.slice(Math.max(0, i - 300), i + 600)});
  } catch (e) { status["probe|pwhl"] = "error: " + e.message; }
  items.sort((a, b) => b.ts.localeCompare(a.ts));
  const same = JSON.stringify({items, status}) === JSON.stringify({items: prev.items, status: prev.status});
  if (same) return console.log("No changes");
  writeFileSync(OUT, JSON.stringify({updated: new Date().toISOString(), status, items}, null, 1));
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) main();
