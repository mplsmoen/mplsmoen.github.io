# mplsmoen.github.io

Personal GitHub Pages site (https://mplsmoen.github.io/). Plain HTML/CSS/JS, no build step.
Main project: **Minnesota Sports** in `mn-sports/` (https://mplsmoen.github.io/mn-sports/).

## Workflow
- Push straight to `main` (personal site; Pages redeploys automatically).
- A GitHub Action commits `mn-sports/news-extra.json` to `main` every 30 min. **`git pull --rebase` before pushing.**
- Don't hand-edit `news-extra.json`; it is generated.

## Files
- `mn-sports/index.html` — the whole app (CSS + JS inline). Scores, schedule, picks game, headlines.
- `mn-sports/team.html` — per-team page (`?team=vikings|timberwolves|twins|wild|united|lynx`): news, division standings, last 5/next 3, stat leaders.
- `mn-sports/scripts/fetch-news.mjs` — RSS/Atom fetcher (Athletic, Daily Gopher, Pioneer Press; Twins Daily was removed; `authors` option can filter a feed by writer via the article byline) -> `news-extra.json` (`OUT` env). Run by `.github/workflows/news.yml`.
- Header logo is text ("MN SPORTS", Barlow Condensed italic) colored by `paintLogo()` with the c/c2 colors of the team leading the news (top magazine story); maroon/gold default.
- `mn-sports/favicon.png`, `apple-touch-icon.png` — maroon square, gold "MN".
- An ESPN-style score strip under the logo (last night + today, small cards) was built and then removed at the user's request (Dec 2026).

## Architecture notes
- Data: ESPN public JSON endpoints called from the browser (no key). Other sites can't be read from the browser (CORS), hence the Action. Decided to stay with ESPN rather than API-Sports.
- Teams: Vikings, Timberwolves, Twins, Wild, Minnesota United, Lynx + 8 Gophers teams. `TEAMS` holds colors; `SECTIONS` holds news groupings. Star Tribune and Lunar Owls were deliberately removed.
- Headlines: `renderMag()` = desktop (>=1100px) magazine layout: left col = newest 3 (photo + summary, `.feat`), right col = next 10 (headline only, tight spacing, `.sm`), scores in a 300px far-right column. Below 1100px the same magazine stacks into one column, with news first and scores after. The old per-team sections (`#newslist`, sort/reorder buttons) are hidden by CSS on all widths.
- Don't name a CSS class `.big` for news; it collides with the picks stats grid.
- Scores: today + next 3 days, then "show more" steps of +1 week and +2 weeks. Last night's scores shown until noon local time, hidden after (show/hide link). Page reloads itself hourly (waits while the user is active or a picks sheet is open; keeps scroll via sessionStorage `mn-scroll`). Logo links to home. Finished games show no "FINAL" label.
- Picks: stored in `localStorage` (`mn-picks`); optional Google sign-in via Firebase Auth + Firestore (`users/{uid}.picksJson`), merged by `u` timestamp with tombstones (`x:1`). Other keys: `mn-theme`, `mn-order`, `mn-sortnew`.
- Dark theme by default with light/dark toggle (CSS variables, team colors via `color-mix()`). Headline font is Barlow (serif was tried and rejected).
- Used on desktop mainly, but keep mobile layout working.

## Concert Log (`concerts/`)
Second, separate project: https://mplsmoen.github.io/concerts/
- Source: the user's Google Sheet (ID in `concerts/scripts/fetch-sheet.mjs`), tab `concerts`: Date | Venue | HEADLINER / OPENERS (split on "/") | NOTES. **Bold band = Minneapolis band.**
- `.github/workflows/concerts.yml` (daily + manual + on script changes) downloads the sheet as .xlsx (CSV loses bold), writes `concerts/concerts.json` (`shows: [{d, v, a: [[name, mpls 0/1]], s?: setlist url}]`). Don't hand-edit it.
- Notes column and other tabs (theater, Belle and Sebastian, dashboard) are deliberately NOT published: notes contain friends' names and the repo is public.
- `SHOWS_ICS_URL` repo secret: the user's upcoming-shows calendar feed (webcal URL with a private token; never commit it). Parsed by `concerts/scripts/ics.mjs` into `concerts.json` `upcoming` (date, time `t`, venue = first part of LOCATION or "Band @ Venue" title, bands; ★ when the band is bold anywhere in the sheet; "[Rescheduled]"-style title tags go to note `n`, shown as a pill; "[Cancelled]" skipped). Feed shows only appear in Upcoming, never in the attended list or stats. If the feed fails, the previous list is kept.
- Optional `SETLISTFM_KEY` repo secret: exact setlist.fm URLs per headliner+date, cached in `concerts.json` (`setlists`). Without it the page links to a setlist.fm search.
- `concerts/favicon.png` (192px), `apple-touch-icon.png` (180px): First Avenue-style light gray (#ececec) star on black with "MOEN" in black Barlow Condensed 800.
- `concerts/index.html` = whole app (inline CSS/JS). Page order: stat tiles, Upcoming, then Shows list + search and This Week side by side (`.cols`, 2 columns >=1000px with compact two-line rows; stacked below), then Stats. Sections: Upcoming Concerts (calendar feed + future-dated rows in the `concerts` tab, deduped by date+headliner; hidden when none; a show moves to the history/stats on its date; "Somethintodu Concert Calendar" link (https://somethintodu.com, the feed's site) under the cards), This Week in Concert History (date-range `.yr` heading under the prev/next buttons so its rows line up with the Shows column; list rows like the main list, every past year, Sun–Sat week; card boxes were tried and rejected, prev/next; 5/10/15-year-only filter was tried and dropped), shows per year, top venues, most-seen bands (all / headlining / Minneapolis), "Shows" list (left column): 30 most recent by default (`RECENT`), "Show all N shows" button; any search/click searches all years. Right column (`.side`): This Week, then Stats (chart full width, venues + bands side by side). Band identity ignores case, leading "The", and "(...)". Theme key `concerts-theme`.

## Best Albums (`Music/`)
Third project: https://mplsmoen.github.io/Music/2026/ (`Music/` redirects to the latest year; path is capital-M `Music`).
- `Music/scripts/aoty.mjs`: `SOURCES[year]` = the lists ({id, name, short, url}); `PARSERS` keyed by site host (Paste: `<h2>N. Artist: Album`; Consequence: `.list_number` + `h2.list_title` "Artist — Album"; LOBF: rank badge + "Album by Artist"; Pitchfork rock list read from its albumoftheyear.org mirror: `.albumListRow` + `h2.albumListTitle` "Artist - Album", source has `ranked: false`; pitchfork.com parser kept as fallback. AOTY and pitchfork.com are unreachable from the cloud sandbox and WebFetch, so check the Action log. AOTY also answers 403 to GitHub Actions, so the p4k-rock entries are the copy read earlier from pitchfork.com and kept on each failed fetch; the user chose to leave it that way (Dec 2026)), generic "N. Artist: Album" heading fallback. Merges the same album across lists (bigram similarity, then same Apple Music id), looks each up with the iTunes Search API (throttled ~3s/call; previous matches reused from the JSON), writes `Music/<year>/albums.json` (`sources`, `albums: [{artist, album, ranks: {srcId: rank}, am?: {id, u, art, g}}]`). Don't hand-edit it. A list that fails to fetch keeps its previous entries.
- `.github/workflows/music.yml` runs it on pushes that change `Music/scripts/**` and on manual dispatch (year input). No schedule: lists don't change after publishing.
- In this cloud sandbox Node's fetch needs `NODE_USE_ENV_PROXY=1` to use the proxy.
- `Music/2026/index.html` = whole app. Combined score = sum of max(1, 51 - rank) over the lists switched on; ties -> more lists, then best rank. Unranked lists (parser finds no numbers; source `ranked:false`) give every entry floor(51 - (n+1)/2) and show a ✓ tag. Toggle lists, view one list in its own order, search, genre filter (Apple genre). Light theme by default (dark toggle). Keys `music-theme`, `music-2026-off`, `music-2026-view`.
- New year: copy `Music/2026/index.html` to `Music/<year>/` (change `YEAR` and the title), add `SOURCES[<year>]`, point `Music/index.html` at it.

## Favorite Albums (`Music/FavoriteAlbums/`)
https://mplsmoen.github.io/Music/FavoriteAlbums/ — every album the user has favorited in Apple Music ("Album Loved").
- Source: an XML export of the user's "Fav Albums All" smart playlist (Music app, File → Library → Export Playlist…). `node Music/scripts/import-library.mjs <export.xml>` rewrites `Music/FavoriteAlbums/albums.txt` (one album per line "Artist | Album | Year", year = the library's; one spelling per artist (most tracks); compilations without an album artist and with several track artists -> "Various Artists"; "(Disc N)" merged; deluxe/expanded dropped when the original is also favorited; Apple id pins kept; `SKIP` set for stray entries). **Never commit the XML** (local paths, play history; public repo). To update: the user uploads a new export, run the importer (it prints the albums added/removed since the last import; tell the user), then favorites.mjs only looks up the new ones; push.
- `albums.txt` extra fields: a 4-digit year (album-level `y`, shown instead of Apple's) and/or an Apple album id (pins the match).
- `Music/scripts/favorites.mjs` looks each up on the iTunes Search API (exact title preferred, then the release from the line's year, originals over deluxe/expanded, singles only when the line says "Single"; previous matches reused) and writes `albums.json` (`albums: [{artist, album, y?, am: {id, u, art, g, y, n, a}}]`). Don't hand-edit it. Run by `.github/workflows/favorites.yml` on changes to albums.txt or the script (music.yml excludes favorites.mjs).
- Apple album notes (hover popover) and year jump pills were tried and removed at the user's request; favorites.mjs strips any `am.d`.
- `index.html` = whole app, titled "Favorite Albums" (header shows count + year span). Years view only (the user chose this; Artists/Genres tabs were removed): year sections newest first, search (artist/album/genre/year; "&" matches "and"; no jump pills), Random button. Right sidebar (`.side`, sticky, scrolls itself if taller than the window; above the albums below 1000px), two `.box`es: "Random albums" (5 different random albums on each load, ↻ button rerolls; small cover links to Apple Music, artist = search), then "Most-favorited artists" top 5 by album count (ties with 5th kept, max 8; the user cut it from 10 to 5; "&"/"and", "The" and case merged; Various Artists excluded), click = search. Only the cover links to Apple Music; clicking an artist or genre puts it in the search box. Theme shared via `music-theme`. `GENRE` map folds odd Apple genre labels.
- Favicon: light blue CD with orange paint splatter (masked off the clear hub) on a dark gray tile. `favicon.svg` is the source; `favicon.png` (64) and `apple-touch-icon.png` (180, square corners) are rendered from it with Playwright.
