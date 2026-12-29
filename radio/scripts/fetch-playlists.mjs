// Reads the public playlists of Radio K (Spinitron) and The Current, which a
// browser on another site can't read itself (no CORS), into radio/playlists.json.
// KEXP isn't here: its public API is read straight from the page.
import { readFile, writeFile } from 'node:fs/promises';

const OUT = process.env.OUT || 'radio/playlists.json';
const KEEP = 60;
const UA = 'Mozilla/5.0 (compatible; mplsmoen-radio/1.0)';
const SPIN = 'https://spinitron.com';

async function get(url) {
  const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r.text();
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–' };
const decode = s => String(s ?? '')
  .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) =>
    h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : NAMED[n] ?? m)
  .trim();
const text = s => decode(String(s ?? '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ');

const chicago = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });

// "5:31 PM" (station time, no date) -> the latest such moment that isn't in the future
export function clockToIso(clock, now = new Date()) {
  const m = /^(\d{1,2}):(\d\d)\s*([AP])M$/i.exec(clock.trim());
  if (!m) return null;
  const want = (m[1] % 12 + (/p/i.test(m[3]) ? 12 : 0)) * 60 + +m[2];
  const at = d => {
    const p = Object.fromEntries(chicago.formatToParts(d).map(x => [x.type, x.value]));
    return p.hour * 60 + +p.minute;
  };
  const base = Math.floor(now.getTime() / 60000) * 60000 + 2 * 60000; // allow a slightly fast clock
  let t = base - ((at(new Date(base)) - want + 1440) % 1440) * 60000;
  // Going back over a clock change shifts the wall time by an hour
  const off = want - at(new Date(t));
  if (off) t += (off > 720 ? off - 1440 : off < -720 ? off + 1440 : off) * 60000;
  return new Date(t).toISOString();
}

export function parseSpins(html, now) {
  return html.split(/<tr id="sp-/).slice(1).map(row => {
    const id = /^(\d+)/.exec(row)?.[1];
    const clock = text(/class="spin-time">([\s\S]*?)<\/td>/.exec(row)?.[1]);
    const t = clockToIso(clock, now);
    const span = c => text(new RegExp(`<span class="${c}">([\\s\\S]*?)</span>`).exec(row)?.[1]);
    const art = decode(/class="spin-art-container">\s*<img src="([^"]+)"/.exec(row)?.[1]);
    const p = { id, t, a: span('artist'), s: span('song') };
    if (span('release')) p.r = span('release');
    if (/^https:/.test(art)) p.art = art;
    return p;
  }).filter(p => p.id && p.t && p.s);
}

async function radiok() {
  const home = await get(`${SPIN}/KUOM/`);
  const head = /class="playlist-block onair"[\s\S]*?class="show-title">([\s\S]*?)<\/h3>[\s\S]*?class="dj-name">([\s\S]*?)<\/p>/.exec(home);
  // The front page has only a few songs; the show playlists have the rest
  const paths = [...new Set(home.match(/\/KUOM\/pl\/\d+\/[^"?#]*/g) || [])]
    .sort((a, b) => b.split('/')[3] - a.split('/')[3]).slice(0, 4);
  const pages = await Promise.allSettled(paths.map(p => get(SPIN + p)));
  const plays = [home, ...pages.filter(p => p.status === 'fulfilled').map(p => p.value)].flatMap(h => parseSpins(h));
  const show = head ? { name: text(head[1]), dj: text(head[2]).replace(/^with\s+/i, '') } : null;
  return { show, plays };
}

async function current() {
  const html = (await get('https://www.thecurrent.org/playlist/the-current')).replaceAll('\\"', '\u0001');
  // The page's embedded data is JSON inside a JS string: undo one level of escaping
  const i = html.indexOf('{\u0001plays\u0001:[');
  if (i < 0) throw new Error('no plays found on the page');
  const end = html.indexOf('</script>', i);
  const raw = html.slice(i, end).replace(/\\\\/g, '\\').replaceAll('\\\u0001', '\\"').replaceAll('\u0001', '"');
  // Find the end of the plays array, ignoring brackets inside strings
  const from = raw.indexOf('[');
  let depth = 0, str = false, j = from;
  for (; j < raw.length; j++) {
    const c = raw[j];
    if (str) { if (c === '\\') j++; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '[' || c === '{') depth++;
    else if ((c === ']' || c === '}') && --depth === 0) break;
  }
  const plays = JSON.parse(raw.slice(from, j + 1)).filter(p => p.song?.title).map(p => {
    const o = { id: String(p.play_id), t: new Date(p.played_at).toISOString(), a: p.song.artist || '', s: p.song.title };
    if (p.song.album) o.r = p.song.album;
    if (/^https:/.test(p.song.art_url || '')) o.art = p.song.art_url;
    return o;
  });
  return { show: null, plays };
}

async function main() {
  const prev = await readFile(OUT, 'utf8').then(JSON.parse).catch(() => ({}));
  const out = {};
  let ok = 0;
  await Promise.all(Object.entries({ radiok, current }).map(async ([id, fn]) => {
    try {
      const { show, plays } = await fn();
      if (!plays.length) throw new Error('no songs found');
      const byId = new Map((prev[id]?.plays || []).map(p => [p.id, p]));
      // Keep the time first seen: Radio K's comes without a date
      for (const p of plays) byId.set(p.id, { ...p, t: id === 'radiok' && byId.get(p.id)?.t || p.t });
      out[id] = {
        updated: new Date().toISOString(), show,
        plays: [...byId.values()].sort((a, b) => b.t.localeCompare(a.t)).slice(0, KEEP),
      };
      ok++;
      console.log(`${id}: ${plays.length} read, newest ${out[id].plays[0].t} ${out[id].plays[0].a} - ${out[id].plays[0].s}`);
    } catch (e) {
      console.log(`${id}: FAILED ${e.message}; keeping the previous list`);
      if (prev[id]) out[id] = prev[id];
    }
  }));
  if (!ok) process.exitCode = 1;
  else await writeFile(OUT, JSON.stringify({ radiok: out.radiok, current: out.current }, null, 1) + '\n');
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) await main();
