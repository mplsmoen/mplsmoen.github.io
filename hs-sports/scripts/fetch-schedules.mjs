// Reads each team's MaxPreps schedule page and writes hs-sports/schedule.json.
// Games come from the page's schema.org JSON-LD (SportsEvent list); results from
// the schedule table's links (aria-label "W 79-69 vs Kennedy, 12/8"), matched by
// the contest id (?c=...) because the JSON-LD lags behind on scores.
// A team whose page fails keeps its previous games.
import { readFile, writeFile } from 'node:fs/promises';

const OUT = process.env.OUT || new URL('../schedule.json', import.meta.url).pathname;
const MP = 'https://www.maxpreps.com';

export const TEAMS = [
  // c = badge color (school colors from MaxPreps; Roosevelt girls use the gold so the two Roosevelt teams differ)
  { id: 'slp',  name: 'St. Louis Park',    short: 'SLP',   g: 'Boys',  c: '#CC4E10', school: '/mn/st-louis-park/st-louis-park-orioles/',          path: 'basketball/schedule/' },
  { id: 'mha',  name: 'Minnehaha Academy', short: 'MA',    g: 'Boys',  c: '#1D4F91', school: '/mn/minneapolis/minnehaha-academy-red-hawks/',      path: 'basketball/schedule/' },
  { id: 'rsb',  name: 'Roosevelt',         short: 'ROOS',  g: 'Boys',  c: '#8F0018', school: '/mn/minneapolis/roosevelt-teddies/',                path: 'basketball/schedule/' },
  { id: 'rsg',  name: 'Roosevelt',         short: 'ROOS',  g: 'Girls', c: '#C8880A', school: '/mn/minneapolis/roosevelt-teddies/',                path: 'basketball/girls/schedule/' },
  { id: 'rich', name: 'Richfield',         short: 'RICH',  g: 'Boys',  c: '#CC0022', school: '/mn/richfield/richfield-spartans/',                 path: 'basketball/schedule/' },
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

let prev = { games: [] };
try { prev = JSON.parse(await readFile(OUT, 'utf8')); } catch {}

const games = [], teams = [];
let failed = 0;
for (const team of TEAMS) {
  const url = MP + team.school + team.path;
  console.log(`${team.g} ${team.name}: ${url}`);
  const t = { id: team.id, name: team.name, short: team.short, g: team.g, c: team.c, url };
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

games.sort((a, b) => a.d.localeCompare(b.d) || a.t.localeCompare(b.t));
const out = { updated: new Date().toISOString(), teams, games };
await writeFile(OUT, JSON.stringify(out, null, 0).replace(/\},\{"t"/g, '},\n{"t"') + '\n');
console.log(`wrote ${games.length} games to ${OUT}${failed ? ` (${failed} team(s) failed)` : ''}`);
if (failed === TEAMS.length) process.exit(1);
