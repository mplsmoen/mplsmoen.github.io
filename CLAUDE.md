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
- `mn-sports/scripts/fetch-news.mjs` — RSS/Atom fetcher (Athletic, Twins Daily, Daily Gopher, Pioneer Press) -> `news-extra.json` (`OUT` env). Run by `.github/workflows/news.yml`.
- `mn-sports/mnsports.png` — header logo (transparent background).

## Architecture notes
- Data: ESPN public JSON endpoints called from the browser (no key). Other sites can't be read from the browser (CORS), hence the Action. Decided to stay with ESPN rather than API-Sports.
- Teams: Vikings, Timberwolves, Twins, Wild, Minnesota United, Lynx + 8 Gophers teams. `TEAMS` holds colors; `SECTIONS` holds news groupings. Star Tribune and Lunar Owls were deliberately removed.
- Headlines: `renderMag()` = desktop (>=1100px) magazine layout: left col = stories 3-4 (photo + summary), middle = newest 2 (photo + summary, `.feat`), right = next 5 (headline only), scores in a 300px right column. Below 1100px: per-team sections (`renderNews()`, 3 stories, "show more" to 8, sort/reorder buttons).
- Don't name a CSS class `.big` for news; it collides with the picks stats grid.
- Scores: today + next 3 days, then "show more" steps of +1 week and +2 weeks. Last night's scores hidden by default after 7 PM (show/hide link). Finished games show no "FINAL" label.
- Picks: stored in `localStorage` (`mn-picks`); optional Google sign-in via Firebase Auth + Firestore (`users/{uid}.picksJson`), merged by `u` timestamp with tombstones (`x:1`). Other keys: `mn-theme`, `mn-order`, `mn-sortnew`.
- Dark theme by default with light/dark toggle (CSS variables, team colors via `color-mix()`). Headline font is Barlow (serif was tried and rejected).
- Used on desktop mainly, but keep mobile layout working.
