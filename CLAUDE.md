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
- Header logo is text ("MN SPORTS", Barlow Condensed italic) colored by `paintLogo()` with the c/c2 colors of the team leading the news (top magazine story on desktop, first section on mobile); maroon/gold default.
- `mn-sports/favicon.png`, `apple-touch-icon.png` — maroon square, gold "MN".

## Architecture notes
- Data: ESPN public JSON endpoints called from the browser (no key). Other sites can't be read from the browser (CORS), hence the Action. Decided to stay with ESPN rather than API-Sports.
- Teams: Vikings, Timberwolves, Twins, Wild, Minnesota United, Lynx + 8 Gophers teams. `TEAMS` holds colors; `SECTIONS` holds news groupings. Star Tribune and Lunar Owls were deliberately removed.
- Headlines: `renderMag()` = desktop (>=1100px) magazine layout: left col = newest 3 (photo + summary, `.feat`), right col = next 10 (headline only, tight spacing, `.sm`), scores in a 300px far-right column. Below 1100px: per-team sections (`renderNews()`, 3 stories, "show more" to 8, sort/reorder buttons).
- Don't name a CSS class `.big` for news; it collides with the picks stats grid.
- Scores: today + next 3 days, then "show more" steps of +1 week and +2 weeks. Last night's scores hidden by default (show/hide link). Finished games show no "FINAL" label.
- Picks: stored in `localStorage` (`mn-picks`); optional Google sign-in via Firebase Auth + Firestore (`users/{uid}.picksJson`), merged by `u` timestamp with tombstones (`x:1`). Other keys: `mn-theme`, `mn-order`, `mn-sortnew`.
- Dark theme by default with light/dark toggle (CSS variables, team colors via `color-mix()`). Headline font is Barlow (serif was tried and rejected).
- Used on desktop mainly, but keep mobile layout working.
