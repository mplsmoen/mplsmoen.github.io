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
  // Yahoo Sports MNUFC (https://sports.yahoo.com/soccer/teams/minnesota/?tab=latest). Yahoo doesn't list its feed addresses,
  // so these are tried in order (first that works wins; the status line says which). The general soccer feeds are filtered by "match".
  {team: "united", src: "Yahoo Probe", probe: 1, urls: ["https://sports.yahoo.com/soccer/teams/minnesota/?tab=latest", "https://sports.yahoo.com/soccer/mls/rss/", "https://sports.yahoo.com/soccer/rss/"]},
  {team: "united", src: "Yahoo Sports", match: /\b(minnesota|mnufc|loons)\b/i, urls: [
    "https://sports.yahoo.com/soccer/teams/minnesota/rss.xml", "https://sports.yahoo.com/soccer/teams/minnesota/rss", "https://sports.yahoo.com/soccer/mls/teams/minnesota/rss/",
    "https://sports.yahoo.com/mls/teams/minnesota/rss/", "https://sports.yahoo.com/soccer/teams/minnesota-united/rss/", "https://sports.yahoo.com/soccer/mls/rss/", "https://sports.yahoo.com/soccer/rss/"]},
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
          list = parseFeed(txt);
          const n0 = list.length;
          if (f.match) list = list.filter(i => f.match.test(i.title + " " + i.desc));
          if (f.probe) { // temporary: describe what came back
            const hrefs = [...new Set([...txt.matchAll(/href="([^"]*(?:articles|news)\/[^"]+\.html)"/g)].map(m => m[1]))];
            errs.push(`${url.replace(/^https:\/\/[^/]+/, "")} ${r.headers.get("content-type")} ${txt.length}b items=${n0} kept=${list.length} articleLinks=${hrefs.length} [${hrefs.slice(0, 4).join(" ")}] dates=${(txt.match(/"(?:datePublished|pubtime|published_time|publishedAt)"\s*:\s*"?[^",}]{0,30}/g) || []).slice(0, 3).join(" ")}`);
            list = []; continue;
          }
          if (!list.length) throw new Error("no items found");
          if (f.urls) note = " from " + url;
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
  items.sort((a, b) => b.ts.localeCompare(a.ts));
  const same = JSON.stringify({items, status}) === JSON.stringify({items: prev.items, status: prev.status});
  if (same) return console.log("No changes");
  writeFileSync(OUT, JSON.stringify({updated: new Date().toISOString(), status, items}, null, 1));
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) main();
