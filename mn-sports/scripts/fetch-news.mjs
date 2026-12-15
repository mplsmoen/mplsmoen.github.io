// Fetches team RSS feeds and writes news-extra.json for the page (run by .github/workflows/news.yml).
// Edit FEEDS to add, remove or fix a feed. "team" is the page's section id:
// vikings, timberwolves, twins, wild, united, lynx, frost, gophers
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
  // Minnesota Frost (PWHL): feed addresses are guesses (these sites are blocked in the cloud sandbox), tried in order; status says which worked
  {team: "frost", src: "Pioneer Press", match: /\b(frost|pwhl)\b/i,
    urls: [PP + "pwhl/minnesota-frost/feed/", PP + "minnesota-frost/feed/", "https://www.twincities.com/tag/minnesota-frost/feed/", PP + "pwhl/feed/"]},
  // PWHL site has no RSS: read its news pages for article links (team page first, then league-wide news filtered to the Frost)
  {team: "frost", src: "PWHL", match: /\b(frost|minnesota)\b/i,
    urls: ["https://www.thepwhl.com/en/teams/minnesota-frost/news", "https://www.thepwhl.com/en/teams/minnesota-frost", "https://www.thepwhl.com/en/news"],
    page: (h, prev, url) => linkedArticles(h, prev, url, /href=["']((?:https:\/\/www\.thepwhl\.com)?\/en\/news\/[^"'?#]+)["']/gi, "PWHL")},
  // Canis Hoopus (SB Nation): the user gave the Wolves and Lynx section pages; feeds tried first, then the page itself
  {team: "timberwolves", src: "Canis Hoopus", match: /\b(timberwolves|wolves|minnesota|edwards|gobert|randle|mcdaniels|reid|finch)\b/i,
    urls: ["https://www.canishoopus.com/rss/timberwolves-news/index.xml", "https://www.canishoopus.com/timberwolves-news/rss/index.xml", "https://www.canishoopus.com/rss/index.xml", {url: "https://www.canishoopus.com/timberwolves-news", page: articlesOnPage}]},
  {team: "lynx", src: "Canis Hoopus", match: /\blynx\b/i,
    urls: ["https://www.canishoopus.com/rss/lynx-news/index.xml", "https://www.canishoopus.com/lynx-news/rss/index.xml", "https://www.canishoopus.com/rss/index.xml", {url: "https://www.canishoopus.com/lynx-news", page: articlesOnPage}]},
  // Lynx official site (no RSS): the news page the user gave, read from its embedded post data
  {team: "lynx", src: "Lynx", urls: [{url: "https://lynx.wnba.com/news", page: wnbaNews}]},
  {team: "gophers", src: "The Daily Gopher", url: "https://www.thedailygopher.com/rss/index.xml"}, // if this fails, try /rss/current
  // Daily Gopher sections (the user asked for hockey and basketball): feed /rss/<section>/index.xml, else the section page itself.
  // Men's basketball feed works; the hockey and women's basketball section feeds were empty when checked (Dec 2026).
  {team: "gophers", src: "Daily Gopher Basketball", all: true, urls: [
    ["https://www.thedailygopher.com/rss/minnesota-gophers-mens-basketball/index.xml", {url: "https://www.thedailygopher.com/minnesota-gophers-mens-basketball", page: articlesOnPage}],
    ["https://www.thedailygopher.com/rss/womens-college-basketball-content/index.xml", "https://www.thedailygopher.com/rss/minnesota-gophers-womens-basketball/index.xml", {url: "https://www.thedailygopher.com/womens-college-basketball-content", page: articlesOnPage}]]},
  {team: "gophers", src: "Daily Gopher Hockey", all: true, urls: [
    ["https://www.thedailygopher.com/rss/minnesota-hockey-men/index.xml", "https://www.thedailygopher.com/rss/minnesota-gophers-mens-hockey/index.xml", {url: "https://www.thedailygopher.com/minnesota-hockey-men", page: articlesOnPage}],
    ["https://www.thedailygopher.com/rss/minnesota-hockey-women/index.xml", "https://www.thedailygopher.com/rss/minnesota-gophers-womens-hockey/index.xml", {url: "https://www.thedailygopher.com/minnesota-hockey-women", page: articlesOnPage}]]},
  // Pioneer Press: the old /sports/<league>/<team>/feed/ guesses all answered 403; the Frost tag feed works, so try tag feeds
  // first, then category feeds (tried in order; status says which worked)
  ...[["vikings", ["minnesota-vikings", "vikings"], "nfl/minnesota-vikings"], ["timberwolves", ["minnesota-timberwolves", "timberwolves"], "nba/minnesota-timberwolves"],
      ["twins", ["minnesota-twins", "twins"], "mlb/minnesota-twins"], ["wild", ["minnesota-wild", "wild"], "nhl/minnesota-wild"],
      ["lynx", ["minnesota-lynx", "lynx"], "wnba/minnesota-lynx"], ["united", ["minnesota-united", "minnesota-united-fc", "mnufc"], "soccer/minnesota-united-fc"],
      ["gophers", ["gophers", "minnesota-gophers", "gophers-football", "gopher-football", "gophers-basketball", "gophers-hockey", "university-of-minnesota"], "college/gophers"]].map(([team, tags, cat]) => ({team, src: "Pioneer Press",
    // the university-of-minnesota tag is mostly campus/politics news: keep sports stories only
    ...(team === "gophers" ? {match: /\b(gophers?|fleck|big ten|football|basketball|hockey|volleyball|wrestling|baseball|softball|coach|athletics?|bowl|ncaa)\b/i} : {}),
    urls: [...tags.map(t => `https://www.twincities.com/tag/${t}/feed/`), PP + tags[0] + "/feed/", PP + cat + "/feed/"]})),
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
// Any listing page: same-site links whose last path part is a long slug (article-like), each opened once for its meta
function articlesOnPage(html, prev, url, src) {
  const host = new URL(url).host.replace(/\./g, "\\.");
  return linkedArticles(html, prev, url, new RegExp(`href=["']((?:https://${host})?/[^"'?#]*?[a-z0-9]+(?:-[a-z0-9]+){3,}/?)["']`, "gi"), src);
}
// WNBA team sites (Next.js) have no feed and no dates in article meta; the news page's embedded data holds each post:
// "title", "permalink", "date", "featuredImage", "excerpt". Read posts around each /news/ permalink.
function wnbaNews(html, prev, url) {
  const t = html.replace(/\\"/g, '"').replace(/\\u0026/g, "&"), base = new URL(url).origin;
  const rx = new RegExp(`"permalink":"(${base.replace(/\./g, "\\.")}/news/[^"]+)"`, "g"), hits = [...t.matchAll(rx)], seen = new Set(), out = [];
  hits.forEach((m, k) => {
    const u = m[1]; if (seen.has(u)) return; seen.add(u);
    const before = t.slice(Math.max(hits[k - 1] ? hits[k - 1].index + hits[k - 1][0].length : 0, m.index - 1500), m.index);
    const after = t.slice(m.index, hits[k + 1] ? hits[k + 1].index : m.index + 3000);
    const titles = [...before.matchAll(/"title":"((?:[^"\\]|\\.)*)"/g)];
    const get = k => (after.match(new RegExp(`"${k}":"((?:[^"\\\\]|\\\\.)*)"`)) || [])[1] || "";
    const title = titles.length ? titles[titles.length - 1][1] : "", d = new Date(get("date")), img = get("featuredImage");
    if (!title || isNaN(d)) return;
    out.push({url: u, title: unshout(dec(title)), ts: d.toISOString(), desc: dec(get("excerpt").replace(/<[^>]+>/g, "")).slice(0, 400), ...(/^https:\/\//.test(img) ? {img} : {})});
  });
  return out;
}
function yahooTeamPage(html, prev, url) {
  return linkedArticles(html, prev, url, /href=["']((?:https:\/\/sports\.yahoo\.com)?\/(?:[a-z-]+\/)*articles\/[^"'?#]+\.html)["']/gi, "Yahoo Sports");
}
// "VEGAS HOLDS OFF MINNESOTA IN 2-1 WIN" -> "Vegas Holds Off Minnesota in 2-1 Win" (only for headlines with no lowercase letters)
const KEEP = new Set(["PWHL", "NHL", "NCAA", "USA", "US", "OT", "SO", "PP", "MVP", "GM", "CEO", "II", "III", "TV", "WCHA", "NWHL"]);
const SMALL = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "vs", "with"]);
export function unshout(t) {
  if (/[a-z]/.test(t) || !/[A-Z]{3}/.test(t)) return t;
  return t.split(" ").map((w, i) => {
    const core = w.replace(/[^A-Z0-9.]/gi, "");
    if (KEEP.has(core.replace(/\./g, ""))) return w;
    const l = w.toLowerCase();
    if (i && SMALL.has(l)) return l;
    return l.replace(/(^|[-–'’(“"/])([a-zà-ÿ])/g, (m, a, c) => a + c.toUpperCase());
  }).join(" ");
}
// Article links found on a listing page (rx's group 1, absolute or root-relative), each opened once for its meta tags
async function linkedArticles(html, prev, pageUrl, rx, src) {
  const origin = new URL(pageUrl).origin;
  const links = [...new Set([...html.matchAll(rx)].map(m => m[1].startsWith("/") ? origin + m[1] : m[1]))]
    .filter(u => !/\/en\/news\/?$/.test(u) && u.replace(/\/$/, "") !== pageUrl.replace(/\/$/, "")).slice(0, 25);
  const old = new Map((prev.items || []).filter(i => i.src === src).map(i => [i.url, i]));
  const out = await Promise.all(links.map(async url => {
    if (old.has(url)) { const {team, src, ...i} = old.get(url); return {...i, title: unshout(i.title)}; }
    try {
      const r = await fetch(url, {headers: {"user-agent": "Mozilla/5.0 (compatible; mn-sports-headlines/1.0)"}, signal: AbortSignal.timeout(20000)});
      if (!r.ok) return null;
      const m = articleMeta(await r.text());
      return {url, ...m, title: unshout(m.title)};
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

// ---- PWHL schedule (the team's schedule page lists upcoming games as server-rendered .schedule-card blocks) ----
const PWHL_URL = "https://www.thepwhl.com/en/teams/minnesota-frost/schedule";
const MON = {jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11};
// Wall-clock time in New York -> UTC ISO string (handles EST/EDT)
function etToIso(y, mo, d, h, mi) {
  let t = Date.UTC(y, mo, d, h + 5, mi);
  for (let k = 0; k < 2; k++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric"})
      .formatToParts(new Date(t)).map(x => [x.type, +x.value]));
    t += Date.UTC(y, mo, d, h, mi) - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  return new Date(t).toISOString();
}
export function parsePwhl(html, me = "MINNESOTA FROST") {
  const yr = +((html.match(/(20\d\d)-\d\d (?:Regular Season|Playoffs|Preseason)/) || [])[1] || new Date().getFullYear());
  const starts = [...html.matchAll(/<div class="schedule-card">/g)].map(m => m.index);
  const cls = (b, c) => { const m = b.match(new RegExp(`class="schedule-card__${c}"[^>]*>([^<]*)<`)); return m ? dec(m[1]) : ""; };
  const games = [];
  starts.forEach((st, k) => {
    const b = html.slice(st, starts[k + 1] ?? st + 20000);
    const teams = [...b.matchAll(/class="schedule-card__team-name"[^>]*>([^<]*)</g)].map(m => dec(m[1]));
    const mine = teams.findIndex(t => t.toUpperCase() === me);
    if (teams.length !== 2 || mine < 0) return;
    const dm = cls(b, "game-date").match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})/), tm = cls(b, "game-time").match(/(\d{1,2}):(\d{2})\s*([ap])\.?m/i);
    if (!dm || !(dm[1].toLowerCase() in MON)) return;
    const mo = MON[dm[1].toLowerCase()], y = mo >= 7 ? yr : yr + 1; // season "2026-27": Aug-Dec in 2026, Jan-Jul in 2027
    const h = tm ? (+tm[1] % 12) + (/p/i.test(tm[3]) ? 12 : 0) : 12;
    const id = (b.match(/game-center\/(\d+)/) || [])[1] || "";
    const opp = teams[1 - mine].toLowerCase().split(" ").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
    const tv = [...b.matchAll(/alt="Broadcaster - ([^"]+)"/g)].map(m => dec(m[1])).filter(n => !/more places/i.test(n));
    games.push({id, d: etToIso(y, mo, +dm[2], h, tm ? +tm[2] : 0), ...(tm ? {} : {tbd: 1}), home: mine === 1 ? 1 : 0, opp,
      venue: cls(b, "venue"), tv, u: id ? "https://www.thepwhl.com/en/stats/game-center/" + id : PWHL_URL});
  });
  return games;
}
async function fetchPwhl(url) {
  const r = await fetch(url, {headers: {"user-agent": "Mozilla/5.0 (compatible; mn-sports-headlines/1.0)"}, signal: AbortSignal.timeout(20000)});
  if (!r.ok) throw new Error("HTTP " + r.status);
  const games = parsePwhl(await r.text());
  if (!games.length) throw new Error("no games found");
  return {src: url, games};
}

// Star Tribune: one site-wide feed (10 newest stories, any topic; section parameters are ignored and the sports pages sit
// behind a Vercel bot checkpoint). Stories are sorted into teams by headline (the user's choice) and kept between runs
// (up to 15 per team, 21 days), since each run only sees a few sports stories.
const STRIB = "https://www.startribune.com/rss";
const STRIB_TEAMS = {
  vikings: /\b(Vikings?|J\.?J\. McCarthy|Kevin O.Connell|Justin Jefferson|Kwesi Adofo-Mensah|U\.S\. Bank Stadium)\b/,
  timberwolves: /\b(Timberwolves|T-?Wolves|Wolves|Anthony Edwards|Rudy Gobert|Julius Randle|Chris Finch)\b/,
  twins: /\b(Twins|Target Field)\b/,
  wild: /\b(Wild|Kirill Kaprizov|Kaprizov|Grand Casino Arena)\b/,
  united: /\b(Loons|Minnesota United|MNUFC|Allianz Field)\b/,
  lynx: /\b(Lynx|Napheesa Collier|Cheryl Reeve)\b/,
  frost: /\b(PWHL|Minnesota Frost)\b/,
  gophers: /\b(Gophers?|P\.?J\. Fleck|Huskies Arena|Williams Arena|Huntington Bank Stadium)\b/,
};
async function fetchStrib(prev, status, items) {
  const old = (prev.items || []).filter(i => i.src === "Star Tribune"), now = Date.now();
  let fresh = [], err = "";
  try {
    const r = await fetch(STRIB, {headers: {"user-agent": "Mozilla/5.0 (compatible; mn-sports-headlines/1.0)", accept: "application/rss+xml, application/xml, text/xml, */*"}, signal: AbortSignal.timeout(20000)});
    if (!r.ok) throw new Error("HTTP " + r.status);
    fresh = parseFeed(await r.text());
    if (!fresh.length) throw new Error("no items found");
  } catch (e) { err = e.message; }
  for (const [team, rx] of Object.entries(STRIB_TEAMS)) {
    const mine = fresh.filter(i => rx.test(i.title)).map(i => ({team, src: "Star Tribune", ...i})), seen = new Set(mine.map(i => i.url));
    const keep = [...mine, ...old.filter(i => i.team === team && !seen.has(i.url) && now - Date.parse(i.ts) < 21 * 864e5)]
      .sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 15);
    keep.forEach(i => items.push(i));
    status[`${team}|Star Tribune`] = err ? "error: " + err : `ok ${keep.length} (${mine.length} of ${fresh.length} in the feed now)`;
  }
}

// Star Tribune sports columnists (the user asked for them). Their author pages sit behind the same checkpoint, so their columns
// come from Google News search feeds (site:startribune.com, last 30 days): only headlines starting with the column's own
// prefix ("Scoggins: ...") are kept, the prefix and " - Star Tribune" are cut, and each column goes to the team(s) its headline
// names (STRIB_TEAMS); columns about no tracked team are dropped. Links are Google News redirect links to the article.
const COLUMNISTS = [
  {src: "Chip Scoggins", q: "Chip Scoggins", pre: "Scoggins"},
  {src: "Patrick Reusse", q: "Patrick Reusse", pre: "Reusse"},
  {src: "La Velle E. Neal III", q: "La Velle E. Neal III", pre: "Neal"},
  {src: "RandBall (Michael Rand)", q: "Michael Rand", pre: "RandBall"},
];
const gnews = q => `https://news.google.com/rss/search?q=${encodeURIComponent(`"${q}" site:startribune.com when:30d`)}&hl=en-US&gl=US&ceid=US:en`;
async function fetchColumnist(c, prev, status, items, taken) {
  const old = (prev.items || []).filter(i => i.src === c.src), now = Date.now(), pre = new RegExp(`^${c.pre}\\s*:\\s*`, "i");
  let fresh = [], err = "";
  try {
    const r = await fetch(gnews(c.q), {headers: {"user-agent": "Mozilla/5.0 (compatible; mn-sports-headlines/1.0)"}, signal: AbortSignal.timeout(20000)});
    if (!r.ok) throw new Error("HTTP " + r.status);
    fresh = parseFeed(await r.text()).filter(i => pre.test(i.title))
      .map(i => ({...i, title: i.title.replace(pre, "").replace(/\s+-\s+Star Tribune\s*$/i, "").trim(), desc: ""}))
      .filter(i => !taken.has(i.title.toLowerCase())); // same column already in the Star Tribune feed
  } catch (e) { err = e.message; }
  for (const [team, rx] of Object.entries(STRIB_TEAMS)) {
    const mine = fresh.filter(i => rx.test(i.title)).map(i => ({team, src: c.src, ...i})), seen = new Set(mine.map(i => i.url));
    const keep = [...mine, ...old.filter(i => i.team === team && !seen.has(i.url) && now - Date.parse(i.ts) < 30 * 864e5)]
      .sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 10);
    keep.forEach(i => items.push(i));
    // listed as a source only for teams it has columns on (or when the feed fails)
    if (keep.length || err) status[`${team}|${c.src}`] = err ? "error: " + err : `ok ${keep.length} (${mine.length} in the feed now)`;
  }
}

// PWHL standings: thepwhl.com draws its standings table in the browser from its stats provider, and that call was not allowed
// from here, so they come from Wikipedia's season page (server-rendered tables, "Updated to match(es) played on <date>").
// Season page name follows the schedule's season ("2026-27").
export function parseWikiStandings(html) {
  const table = id => {
    const i = html.indexOf(`id="${id}"`); if (i < 0) return null;
    const t = html.slice(i), tb = t.slice(t.indexOf("<table"), t.indexOf("</table>"));
    const rows = [...tb.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(m => m[1].replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, "\t").split("\t").map(x => x.replace(/&#160;|&nbsp;/g, " ").trim()).filter(Boolean))
      .filter(c => /^\d+$/.test(c[0]) && c.length >= 11)
      .map(c => { // pos, team (+ maybe a clinch marker cell), then GP W OTW OTL L GF GA (GD may be split across cells) Pts
        const rest = c.slice(2); while (rest.length && !/^\d+$/.test(rest[0])) rest.shift();
        const n = rest.map(Number);
        return {pos: +c[0], t: dec(c[1]).replace(/\s*\([A-Za-z*]{1,3}\)\s*$/, "").replace(/^Montreal\b/, "Montréal"), gp: n[0], w: n[1], otw: n[2], otl: n[3], l: n[4], gf: n[5], ga: n[6], pts: n[n.length - 1]}; })
      .filter(x => [x.gp, x.w, x.otw, x.otl, x.l, x.pts].every(Number.isFinite) && x.gp === x.w + x.otw + x.otl + x.l); // sanity check
    return rows.length ? rows : null;
  };
  const upd = (html.match(/Updated to match(?:\(es\)|es)? played on ([A-Z][a-z]+ \d{1,2}, \d{4})/) || [])[1] || "";
  const out = {src: "Wikipedia", upd, overall: table("Overall_Standings"), west: table("Western_Conference_Standings"), east: table("Eastern_Conference_Standings")};
  if (!out.overall && !out.west) throw new Error("no standings table found");
  return out;
}
async function fetchPwhlStandings(season) {
  const url = `https://en.wikipedia.org/wiki/${season.replace("-", "%E2%80%93")}_PWHL_season`;
  const r = await fetch(url, {headers: {"user-agent": "Mozilla/5.0 (compatible; mn-sports-headlines/1.0)"}, signal: AbortSignal.timeout(20000)});
  if (!r.ok) throw new Error("HTTP " + r.status);
  return {...parseWikiStandings(await r.text()), u: url};
}

async function main() {
  let prev = {items: [], status: {}};
  try { prev = JSON.parse(readFileSync(OUT, "utf8")); } catch {}
  const status = {}, items = [];
  await Promise.all(FEEDS.map(async f => {
    const key = `${f.team}|${f.src}`;
    try {
      let list = [], note = "", errs = [];
      // f.all: read every entry of urls and merge them (an entry may itself be a list of alternatives); otherwise urls are alternatives
      const groups = f.all ? f.urls.map(g => [].concat(g)) : [f.urls || [f.url]], seenU = new Set();
      for (const group of groups) {
        let got = [];
        for (const entry of group) { // try each until one gives stories; an entry may be {url, page}
          const url = entry.url || entry, page = entry.page || (entry.url ? null : f.page);
          try {
            const r = await fetch(url, {headers: {"user-agent": "Mozilla/5.0 (compatible; mn-sports-headlines/1.0)", accept: "application/rss+xml, application/xml, text/xml, */*"}, signal: AbortSignal.timeout(20000)});
            if (!r.ok) throw new Error("HTTP " + r.status);
            const txt = await r.text();
            got = page ? await page(txt, prev, url, f.src) : parseFeed(txt);
            const n0 = got.length;
            if (f.match) got = got.filter(i => f.match.test(i.title + " " + i.desc + " " + i.url.replace(/[-_/]/g, " ")));
            if (!got.length) throw new Error(n0 ? `none of ${n0} matched` : "no items found");
            if (f.urls) note += ` from ${url}${f.match ? ` (${got.length} of ${n0} matched)` : f.all ? ` (${got.length})` : ""}`;
            break;
          } catch (e) { errs.push((f.urls ? url.replace(/^https:\/\/[^/]+/, "") + " " : "") + e.message); }
        }
        got.forEach(i => { if (!seenU.has(i.url)) { seenU.add(i.url); list.push(i); } });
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
  await fetchStrib(prev, status, items);
  const taken = new Set(items.filter(i => i.src === "Star Tribune").map(i => i.title.replace(/^[A-Za-z]+\s*:\s*/, "").toLowerCase()));
  for (const c of COLUMNISTS) await fetchColumnist(c, prev, status, items, taken);
  // PWHL Minnesota Frost schedule (ESPN doesn't carry the PWHL); kept from the last good run if the page fails
  let frost = prev.frost || null;
  try { frost = await fetchPwhl(PWHL_URL); status["pwhl|frost"] = "ok " + frost.games.length + " games"; }
  catch (e) { status["pwhl|frost"] = "error: " + e.message; }
  // PWHL standings (kept from the last good run if Wikipedia fails)
  if (frost) {
    const prevSt = prev.frost && prev.frost.standings, y = new Date().getUTCFullYear(), m = new Date().getUTCMonth();
    const season = m >= 6 ? `${y}-${String(y + 1).slice(2)}` : `${y - 1}-${String(y).slice(2)}`; // seasons start in late fall
    try { frost = {...frost, standings: await fetchPwhlStandings(season)}; status["pwhl|standings"] = `ok ${season}, updated ${frost.standings.upd || "?"}`; }
    catch (e) { status["pwhl|standings"] = "error: " + e.message; if (prevSt) frost = {...frost, standings: prevSt}; }
  }
  items.sort((a, b) => b.ts.localeCompare(a.ts));
  const same = JSON.stringify({items, status, frost}) === JSON.stringify({items: prev.items, status: prev.status, frost: prev.frost});
  if (same) return console.log("No changes");
  writeFileSync(OUT, JSON.stringify({updated: new Date().toISOString(), status, ...(frost ? {frost} : {}), items}, null, 1));
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) main();
