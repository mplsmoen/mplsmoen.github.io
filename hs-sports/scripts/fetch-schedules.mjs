// Reads each team's MaxPreps schedule page and writes hs-sports/schedule.json.
// Games come from the page's schema.org JSON-LD (SportsEvent list); results from
// the schedule table's links (aria-label "W 79-69 vs Kennedy, 12/8"), matched by
// the contest id (?c=...) because the JSON-LD lags behind on scores.
// A team whose page fails keeps its previous games.
// Teams MaxPreps doesn't carry (Minneapolis co-op hockey) are typed into hs-sports/hockey.txt
// and merged in on every run.
import { readFile, writeFile } from 'node:fs/promises';

const OUT = process.env.OUT || new URL('../schedule.json', import.meta.url).pathname;
const MP = 'https://www.maxpreps.com';
const MANUAL = new URL('../hockey.txt', import.meta.url).pathname;

export const TEAMS = [
  // c = badge color (school colors from MaxPreps; Roosevelt girls use the gold so the two Roosevelt teams differ)
  { id: 'slp',  name: 'St. Louis Park',    short: 'SLP',   g: 'Boys',  s: 'basketball', c: '#CC4E10', school: '/mn/st-louis-park/st-louis-park-orioles/',          path: 'basketball/schedule/' },
  { id: 'mha',  name: 'Minnehaha Academy', short: 'MA',    g: 'Boys',  s: 'basketball', c: '#1D4F91', school: '/mn/minneapolis/minnehaha-academy-red-hawks/',      path: 'basketball/schedule/' },
  { id: 'rsb',  name: 'Roosevelt',         short: 'ROOS',  g: 'Boys',  s: 'basketball', c: '#8F0018', school: '/mn/minneapolis/roosevelt-teddies/',                path: 'basketball/schedule/' },
  { id: 'rsg',  name: 'Roosevelt',         short: 'ROOS',  g: 'Girls', s: 'basketball', c: '#C8880A', school: '/mn/minneapolis/roosevelt-teddies/',                path: 'basketball/girls/schedule/' },
  { id: 'rich', name: 'Richfield',         short: 'RICH',  g: 'Boys',  s: 'basketball', c: '#CC0022', school: '/mn/richfield/richfield-spartans/',                 path: 'basketball/schedule/' },
  { id: 'wash', name: 'Washburn',          short: 'WASH',  g: 'Boys',  s: 'basketball', c: '#FF7A00', school: '/mn/minneapolis/washburn-millers/',                 path: 'basketball/schedule/' },
];

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// MaxPreps answers 403 now and then; the next try usually works.
async function get(url) {
  let last;
  for (let i = 0; i < 6; i++) {
    if (i) await sleep(10000 * i);
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA, 'accept': 'text/html', 'accept-language': 'en-US,en;q=0.9' } });
      if (r.ok) return await r.text();
      last = new Error(`HTTP ${r.status}`);
    } catch (e) { last = e; }
    console.log(`  try ${i + 1}: ${last.message}`);
  }
  throw last;
}

const decode = s => s.replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"');
const cid = u => (String(u).match(/[?&]c=([0-9a-f-]{36})/i) || [])[1];

function parse(html, team) {
  const events = [];
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let d; try { d = JSON.parse(m[1]); } catch { continue; }
    if (d?.mainEntity?.event) events.push(...d.mainEntity.event);
  }
  if (!events.length) throw new Error('no games found on page');

  const results = {};
  for (const m of html.matchAll(/<a aria-label="([WLT]) (\d+-\d+)[^"]*"[^>]*?href="([^"]*)"/g)) {
    const id = cid(decode(m[3]));
    if (id) results[id] = { r: m[1], s: m[2] };
  }

  return events.map(e => {
    const home = String(e.homeTeam?.url || '').includes(team.school);
    const [awayName, homeName] = decode(e.name || '').split(' at ');
    const opp = (home ? awayName : homeName) || '';
    const oppTeam = home ? e.awayTeam : e.homeTeam;
    const id = cid(e.url);
    const g = {
      t: team.id,
      d: e.startDate,
      h: home ? 1 : 0,
      o: opp.trim(),
      ou: oppTeam?.url || undefined,
      loc: e.location?.name || undefined,
      u: e.url,
    };
    if (/\bconference game\b/.test(e.description || '') && !/non-conference/.test(e.description || '')) g.c = 1;
    if (/Cancel|Postpone/i.test(e.eventStatus || '')) g.x = /Cancel/i.test(e.eventStatus) ? 'Canceled' : 'Postponed';
    if (id && results[id]) Object.assign(g, results[id]);
    return g;
  });
}

// UTC offset of America/Chicago on a given day, e.g. "-06:00"
function chicagoOffset(ymd) {
  const tz = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', timeZoneName: 'longOffset' })
    .formatToParts(new Date(ymd + 'T18:00:00Z')).find(p => p.type === 'timeZoneName').value; // "GMT-06:00"
  return tz.replace('GMT', '') || '+00:00';
}

function parseManual(text) {
  const teams = [], games = [];
  let team;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;  // comments only at line start (colors use #)
    const f = line.replace(/^team:\s*/, '').split('|').map(x => x.trim());
    if (/^team:/.test(line)) {
      const [id, name, g, s, c, url] = f;
      team = { id, name, short: name, g, s, c, url };
      teams.push(team);
      continue;
    }
    if (!team) throw new Error(`hockey.txt: game before any team: ${line}`);
    const [date, time, va, opp, result] = f;
    let hh = 19, mm = 0;  // unknown time: sort as 7 pm, shown without a time
    const tm = time.match(/^(\d{1,2}):(\d{2})\s*([AP])M$/i);
    if (time && !tm) throw new Error(`hockey.txt: bad time "${time}"`);
    if (tm) { hh = +tm[1] % 12 + (/p/i.test(tm[3]) ? 12 : 0); mm = +tm[2]; }
    const local = `${date}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00${chicagoOffset(date)}`;
    const g = { t: team.id, d: new Date(local).toISOString().replace('.000Z', '+00:00'), h: va === 'vs' ? 1 : 0, o: opp, u: team.url };
    if (!tm) g.nt = 1;
    const r = (result || '').match(/^([WLT])\s+(\d+-\d+)$/);
    if (result && !r) throw new Error(`hockey.txt: bad result "${result}"`);
    if (r) { g.r = r[1]; g.s = r[2]; }
    games.push(g);
  }
  return { teams, games };
}

let prev = { games: [] };
try { prev = JSON.parse(await readFile(OUT, 'utf8')); } catch {}

const games = [], teams = [];
let failed = 0;
for (const team of TEAMS) {
  const url = MP + team.school + team.path;
  console.log(`${team.g} ${team.name}: ${url}`);
  const t = { id: team.id, name: team.name, short: team.short, g: team.g, s: team.s, c: team.c, url };
  try {
    const list = parse(await get(url), team);
    console.log(`  ${list.length} games, ${list.filter(g => g.r).length} with results`);
    games.push(...list);
    t.ok = new Date().toISOString();
  } catch (e) {
    failed++;
    const old = prev.games.filter(g => g.t === team.id);
    console.log(`  FAILED (${e.message}); keeping ${old.length} previous games`);
    games.push(...old);
    t.ok = prev.teams?.find(x => x.id === team.id)?.ok;
  }
  teams.push(t);
  await sleep(3000);
}

// hand-kept teams
const manual = parseManual(await readFile(MANUAL, 'utf8'));
teams.push(...manual.teams);
games.push(...manual.games);
console.log(`hockey.txt: ${manual.teams.length} teams, ${manual.games.length} games`);

// MaxPreps sometimes lists one game twice (two contest ids, same team, time and opponent): keep one, the scored one if any
{
  const seen = new Map();
  for (const g of games) {
    const k = `${g.t}|${g.d}|${g.o}`, prev = seen.get(k);
    if (!prev || (!prev.r && g.r)) seen.set(k, g);
  }
  if (seen.size < games.length) console.log(`dropped ${games.length - seen.size} duplicate game(s)`);
  games.splice(0, games.length, ...seen.values());
}

games.sort((a, b) => a.d.localeCompare(b.d) || a.t.localeCompare(b.t));
const out = { updated: new Date().toISOString(), teams, games };
await writeFile(OUT, JSON.stringify(out, null, 0).replace(/\},\{"t"/g, '},\n{"t"') + '\n');
console.log(`wrote ${games.length} games to ${OUT}${failed ? ` (${failed} team(s) failed)` : ''}`);
if (failed === TEAMS.length) process.exit(1);
