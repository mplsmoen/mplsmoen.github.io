// Minimal iCalendar (.ics) reader for the upcoming-shows feed.
// Only date, time, venue and band names are kept; descriptions, links, attendees
// etc. are dropped because concerts.json is public.

const TZ = "America/Chicago";

// Unfold continuation lines and return [{name, params, value}] per line.
function lines(text) {
  return text
    .replace(/\r\n[ \t]/g, "")
    .replace(/\n[ \t]/g, "")
    .split(/\r?\n/)
    .map((l) => {
      const m = l.match(/^([A-Za-z-]+)((?:;[^:]*)?):(.*)$/);
      if (!m) return null;
      const params = {};
      for (const p of m[2].split(";").slice(1)) {
        const [k, v = ""] = p.split("=");
        params[k.toUpperCase()] = v.replace(/^"|"$/g, "");
      }
      return { name: m[1].toUpperCase(), params, value: m[3] };
    })
    .filter(Boolean);
}

const unescape = (s) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").replace(/\s+/g, " ").trim();

// -> {d: "YYYY-MM-DD", t: "8:00 PM" | undefined} in Minneapolis time
function when(prop) {
  const v = prop.value;
  const m = v.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, da, hh, mi, , z] = m;
  if (hh === undefined || prop.params.VALUE === "DATE") return { d: `${y}-${mo}-${da}` };
  let date;
  if (z) date = new Date(Date.UTC(+y, mo - 1, +da, +hh, +mi));
  else return { d: `${y}-${mo}-${da}`, t: clock(+hh, +mi) }; // floating or TZID local time
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return { d: `${parts.year}-${parts.month}-${parts.day}`, t: clock(+parts.hour, +parts.minute) };
}
const clock = (h, m) => (h === 0 && m === 0 ? undefined : `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`);

// "Band A / Band B", "Band A w/ Band B", "Band A with Band B, Band C" -> names
function splitBands(s) {
  const [head, rest] = s.split(/\s+(?:w\/|with)\s+/i);
  const out = head.split(/\s+\/\s+|\s*\/\s*/);
  if (rest) out.push(...rest.split(/\s*(?:\/|,|&| and )\s*/));
  return out.map((x) => x.trim()).filter(Boolean);
}

export function parseICS(text) {
  const events = [];
  let ev = null;
  for (const l of lines(text)) {
    if (l.name === "BEGIN" && l.value === "VEVENT") ev = {};
    else if (l.name === "END" && l.value === "VEVENT") {
      if (ev) events.push(ev);
      ev = null;
    } else if (ev && !(l.name in ev)) ev[l.name] = l;
  }
  const out = [];
  for (const e of events) {
    if (!e.DTSTART || !e.SUMMARY) continue;
    if (/CANCELLED/i.test(e.STATUS?.value || "")) continue;
    const w = when(e.DTSTART);
    if (!w) continue;
    let summary = unescape(e.SUMMARY.value);
    // "[Rescheduled] Band", "Band [Sold Out]": tags become a note, not part of the name
    const tags = [...summary.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].trim()).filter(Boolean);
    if (tags.some((t) => /cancel/i.test(t))) continue;
    summary = summary.replace(/\s*\[[^\]]*\]\s*/g, " ").trim();
    let venue = e.LOCATION ? unescape(e.LOCATION.value).split(",")[0].trim() : "";
    // "Band @ Venue" / "Band at Venue" when the venue is only in the title
    const at = summary.match(/^(.*?)\s+(?:@|at)\s+(.+)$/i);
    if (at && (!venue || at[2].toLowerCase().startsWith(venue.toLowerCase()) || venue.toLowerCase().startsWith(at[2].toLowerCase()))) {
      summary = at[1];
      venue = venue || at[2];
    }
    const a = splitBands(summary).map((n) => [n, 0]);
    if (!a.length) continue;
    out.push({ d: w.d, ...(w.t ? { t: w.t } : {}), v: venue, a, ...(tags.length ? { n: tags.join(", ") } : {}) });
  }
  return out;
}
