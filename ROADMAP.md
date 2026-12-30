# Personal tracking roadmap

The local development branch is `feature/streaming-tracking`. Start at
[architecture](docs/tracking-architecture.md) and [provider feasibility](docs/streaming-provider-research.md).
Use [the fork](https://github.com/diogomrpr/seerrng) for future publication only after review.
The upstream remote is fetch-only. Keep small topic commits and review database and OpenAPI conflicts on every upstream update.

## Baseline verified on 30 December 2026

- Forked snapetech-org/seerrng at `45aaed9e2` (3.72.81).
- macOS ARM64, isolated Node 24.24.0 and pnpm 10.24.0. Frozen install and untouched production build passed, including Lumen, Next.js and the server.
- 206 original SQLite migrations. Setup and status responded on 127.0.0.1 port 15055, TMDB application authentication succeeded. No existing server configuration or media credentials imported.
- The MacBook Pro had no running Docker daemon during the baseline. The Mac mini deployment below uses OrbStack.

## Fork prerelease · 30 December 2026

- Published [v3.72.81-tracking.1](https://github.com/diogomrpr/seerrng/releases/tag/v3.72.81-tracking.1) from `7a124f19e` on `origin/feature/streaming-tracking` after review. The branch and annotated tag resolve to that commit. The fork's main branch remains at `45aaed9e2`. No upstream writes. Keep future releases on the personal fork and review changes before pushing.
- The Apple Silicon archive adds the verified Node 24.24.0 runtime and license, a loopback launcher and the prerelease version and commit metadata to the clean production build. The source keeps the upstream package version. The archive is unsigned. Public downloads and all four GitHub asset digests were verified. Local copies and build evidence are under ignored `artifacts/releases/v3.72.81-tracking.1/`.
- Run `sh start.sh` inside the extracted folder. The fresh install uses port 15060 and `~/Library/Application Support/SeerrNG Tracking Test`. It opens Lumen setup. After sign-in, choose **Open full SeerrNG** or visit `/seerrng` for the integrated title pages. The original preview on 15059 still uses separate data. Use different browser profiles to avoid sharing login cookies.
- A disposable installation applied all 207 SQLite migrations, reported the tagged version and commit, returned readiness 204, opened setup in Chrome and rejected unauthenticated tracking reads. The test process was stopped. The Docker Compose asset builds the same commit using an isolated volume. Compose configuration passed validation. The ARM64 Docker build was verified on the Mac mini below. Real account sign-in and Plex import remain unverified.

## OrbStack on the Mac mini · 30 December 2026

- Stopped the MacBook Pro previews on 15055, 15056, 15057 and 15059. Kept their data. The local review links below require restarting the corresponding previews.
- Installed `v3.72.81-tracking.1` on the Mac mini in `~/docker/seerrng-tracking-test`. Verified the release Compose checksum and built the pinned commit for ARM64. The dedicated volume `seerrng-tracking-test_test-data` persists `/app/config`. All 15 existing containers kept their states and restart counts.
- For home network access, the Mini's local `compose.lan.yaml` publishes port 15060 on its private IPv4 address. Use `http://<mini-lan-ip>:15060/setup` from the same network. If the address changes, update the override and reapply the command below. The release asset still defaults to loopback.
- Verified from the MacBook Pro over the LAN. Setup returned 200, readiness returned 204 and status reported base version `3.72.81` and commit `7a124f19e`. No account was configured during deployment. After setup, select **Open full SeerrNG** and go to **My Tracking**.
- The initial Next.js build exhausted the default Node heap. The Mini's local `compose.build-memory.yaml` sets `NODE_OPTIONS=--max-old-space-size=5120` for `pnpm build:next` only. Keep all three Compose files for rebuilds.

To start the existing image again on the Mini without downloading or rebuilding it, run

```sh
cd ~/docker/seerrng-tracking-test
SEERRNG_TEST_PORT=15060 /usr/local/bin/docker --context orbstack compose \
  -p seerrng-tracking-test -f compose.tracking.yaml -f compose.build-memory.yaml \
  -f compose.lan.yaml up -d --no-build --pull never --wait --wait-timeout 200 seerrng
```

## Milestone 1 — local review

After starting the local previews, open [My Tracking](http://127.0.0.1:15059/tracking), [Interstellar](http://127.0.0.1:15059/movie/157336) or [Bad Monkey](http://127.0.0.1:15059/tv/130853) on this Mac. Compare with the [previous title page](http://127.0.0.1:15057/tv/130853). The previews started with the same examples and save changes independently. See the [usage and API guide](docs/using-seerr/personal-tracking.md), [OpenAPI](seerr-api.yml) and [local API explorer](http://127.0.0.1:15059/api-docs). Use a separate config directory for any live deployment.

| Area | Implemented and tested | Limits and next step |
| --- | --- | --- |
| Local records | Per-user movie and episode state, dated history, marking fully aired seasons watched, rewatch, undo, ratings, favourites and statistics. Local watchlist stars are shared with the existing UI. | The UI displays 50 recent plays. Use the paged history endpoint for older entries. Add richer stats. |
| Continue Watching | First gap in regular episodes, separate resume selection, automatic completion of ended shows with complete inventories. Read-only playback positions and progress bars. | Manual viewing actions only record or correct completions. Preserve existing positions and API support for sync clients. No external player control. Specials and non-TMDB orders need explicit mapping. |
| Plex | Read-only initial and repeat snapshot pulls, viewer-specific token and server checks, exact media matching, manual sync, optional periodic polling, retry and deduplication. No new credential copies. | Fixture tests only. A matching scanned library entry is required. TV libraries must explicitly use TMDB episode order. A flag without a date sets state without inventing a play. Full historical plays, webhook triggers and outbound sync are pending. |
| Calendar | Agenda, week and month ranges for watchlist episodes and regional theatrical and digital dates. Current subscription filtering. Configurable zones and PT region. | TMDB-backed. No Radarr or Sonarr needed. No standalone season cards, subscription feed, reminders or verified streaming premieres yet. |
| Availability | Live PT offers and TMDB links, separate included, rental and purchase labels. Reject incomplete evidence in the existing unavailability policy. | No direct provider links, departure detection, automatic requests from local video stars or availability notices. No consumer account sync is claimed. |
| Clients | Full PWA dashboard, PT-PT and English controls and embedded Lumen link. Desktop Chromium and mobile WebKit checks. | No physical iPhone test. The loopback instance is only reachable on the Mac. Use HTTPS on a separately configured host for a future device and push-notification test. |

### Inline tracking controls · 30 December 2026

- Compare `2b5ab0a8f` to `31f8e1819`. My Tracking remains the dashboard. The separate section on movie and series pages is gone. The title, status, action and rating areas use the same per-viewer read as before. Look for resume progress and Last Watched near the title or playback actions. Use the heart to favourite a title and the circular arrow to rewatch a movie.
- The checkmark by the next or in-progress episode applies to the displayed episode. It carries the target in its accessible name. SeerrOrig uses the existing Episodes fact for the watched count and the original Seasons rows for individual or season actions. Both compact layouts use the existing title summary and the shared episode tree. Opening Media Server hides and disables the personal tree until the selection workspace closes. The two trees keep independent state.
- `adf9cac63` consolidates offers in `MediaDetails/AccessOptions`. SeerrOrig uses the Streaming Providers fact and its original logos. The other layouts retain Ways to watch. Offers match on title, media type, region, provider name and kind. Linked metadata remains attributed to JustWatch through TMDB. Device choices are independent of account subscriptions. Unknown availability cannot authorize a request.
- No changes to the dashboard, API, database, playback providers, access policy or stylesheet. No new Tailwind classes. Existing legacy layout utilities in movie summary and details remain outside this change. Local copies on ports 15055, 15056 and 15057 remain untouched.
- Keep the compact episode browser at the full page width. Nesting it inside the padded summary cut into the date column at 320 pixels. Keep Ways to watch inside the compact page layout and below the movie backdrop in PersiusNG. The overlapping edge of the page could intercept taps on a visible provider link.
- On the disposable snapshot, ten writes covered marking, undoing and rewatching episodes and movies, completing the nine remaining episodes of season one, favouriting and rating. Reload confirmed 10/10, S2E1 on the dashboard and 14 plays. Editing a rating and favourite preserved a 43:15 movie position. No watchlist or request writes. Five future episodes stayed ineligible.
- The production build, type checks, 73 style checks, 187 Vitest tests and 211 Node tests passed. Lint passed with existing warnings. Edited source passed formatting. The repository-wide check still reports 15 unrelated files. Physical iPhones, installed PWA mode, live Plex and the full hosted suites remain unverified.
- Compared `/movie/157336` and `/tv/130853` in Portuguese on SeerrOrig, SeerrNGJ and PersiusNG at 390 × 844 and 1440 × 900. Screenshots cover headers, actions, progress, ratings, provider details and collapsed and expanded seasons. The four control screenshots of `/tracking` and `/collection/10` match byte for byte. The full width review covers 14 Chrome widths from 320 to 1440 and a 390-pixel WebKit touch profile.
- Known layout issues on both versions include the series queue badge at 320 pixels in SeerrOrig and the header at 320 pixels in PersiusNG. Compact layouts can wrap genres into very narrow columns. The floating desktop theme control in PersiusNG can overlap the blank end of a disclosure or a carousel arrow depending on scroll position. Address these in their shared owners.
- Local review files are in ignored `artifacts/tracking-review/inline/`. Open `pictures.html` for the before and after pictures or `comparison-final.html` for measurements and all themes. The phone comparisons follow the controls from their old location to their new one. The desktop pictures show the same viewport from the top of each page. See `writes/` for the disposable data checks and `Inline-controls.diff` for the local changes.

### Tracking on movie and series pages · 30 December 2026

- Compare `6818a71c2` with `0cc7ba038`. The dashboard keeps Continue Watching, watchlist, calendar, history and settings. The poster uses Discover's existing title link, watchlist and request controls. The watched checkmark remains a shortcut when the status slot is free. More Options and its separate tracking dialog have been removed.
- On the regular title page, see personal status, the next episode, available playback progress, a dated history disclosure, rating, favourite and regional offers. A title can be tracked without starring it. Opening it does not create a record. The star still controls calendar membership. Manual actions record completions, corrections and rewatches without asking for times.
- SeerrOrig uses the existing Seasons disclosure, newest-first episode rows and metadata. SeerrNGJ and PersiusNG use the shared season tree below the title information with room for its date column. The series page displays counts and actions for eligible regular episodes and fully aired seasons. Requests and media-server selection remain independent. No new stylesheet, migration or provider credentials.
- `72197d3a9` adds a single-title read and extends access checks to initial writes. The viewer's categories, maturity policy and blocklist apply. Per-title history shows the latest 50 dated plays, including rewatches, with a total. A failed read can be retried. The browser refreshes personal state after writes and invalidates the dashboard cache. See `2ded13b66` for the dashboard changes.
- On a disposable database, marked and undid an episode, logged a rewatch and completed a season. Exactly nine missing episodes were added. Reload showed 10/10 and the dashboard moved to S2E1. Movie rating and favourite preserved a 43:15 resume point. Movie completion, undo and rewatch persisted. Future episodes had no completion actions. No unintended watchlist or media requests were sent.
- Verified that opening unstarred Inception created no record or Planned badge. Marking it watched added one play and a dashboard entry without a star, confirmed on reload. Tested opening Bad Monkey from a poster via keyboard in Chrome and touch on the iPhone 13 WebKit profile. Expanding and collapsing the season caused no writes. The updated history text wraps, the rating control fits its row and the compact tree uses the available page width.
- Compared 42 matching states on `/tracking`, `/movie/157336` and `/tv/130853` at 390 × 844 and 1440 × 900 in all three themes. No new page overflow. The tracking controls fit 14 Chrome widths from 320 to 1440 pixels for both a watched movie with history open and a series with its season expanded. Eight desktop and phone poster comparisons at rest and on hover on `/` and `/profile/watchlist` matched the previous shelf geometry and pixels.
- Production build, type checking, 172 Vitest tests, 170 Node component and style tests, and the release notes preview passed. Lint passed with existing warnings. Edited source and OpenAPI formatting passed. The repository-wide check still reports 15 unrelated files. Physical iPhones, installed PWA mode, live Plex and download services, and the full hosted suites remain unverified.
- Known issues reproduced on both versions include the language switching from Portuguese to English after navigating from a reloaded series through the sidebar to a movie with no saved locale, and long Discover titles overlapping controls on narrow screens. Existing header and request controls can extend beyond their containers at small widths. Resolve these separately in the shared owners.
- Local evidence is under ignored `artifacts/tracking-review/title-pages/`. Watch `title-pages.mp4`, open `comparison-final.html`, or inspect `Title-pages.diff`. See `writes/` for isolated updates, `verified/` for narrow layouts and `shared/comparison.json` for Discover and profile watchlist checks. Recreate the side-by-side file from saved captures with `node artifacts/tracking-review/title-pages/compare.cjs final`.

The following interface reviews describe earlier builds. The title pages supersede their popup instructions.

### Season and episode review · 30 December 2026

- Compare `02ba5bb57` with `90c3c9185`. Open **My Tracking → Bad Monkey → More Options**. Each season starts collapsed with a watched count. Expand one or more seasons without changing history. Tracking starts with episode one for viewing in order. The series page still shows the newest episode first in SeerrOrig.
- `Tracking/Episodes.tsx` replaces the season dropdown and text list in `Tracking/Playback.tsx`. SeerrOrig shares the disclosure from `MediaDetails/UpstreamSeasons.tsx` and the episode layout and metadata lookup from `TvDetails/Season`. Stills and summaries load on expansion. Only matching show, season and episode coordinates enrich the local tracking list. If the lookup fails, titles, dates and watched actions remain usable. `AirDateBadge` wraps relative dates in the shared fact row while reserving enough space for the date beside a still.
- SeerrNGJ and PersiusNG use the expandable tree, headings and episode controls from `MediaDetails/SeasonEpisodeTree.tsx`. The popup keeps the toolbar above the scrolling rows. A season’s arrow expands it and its circle completes a fully aired, consecutively numbered season. Request and playback selection remain separate. Individual completion, undo and rewatch send no time fields. No stylesheet, API or schema changes.
- On a disposable database, verified completion and undo, rewatch, full-season marking and the persisted next episode after reload. Simulated a failed season lookup, missing and future dates and read-only resume positions at 320 pixels. The SeerrNGJ request modal used a browser-only Sonarr fixture with submissions blocked. The existing 390-pixel request toolbar still leaves only 28 pixels for the scrolling list and the underlying details panel extends 37 pixels beyond its container. These existing issues are separate from the tracking popup.
- Compared `/tracking` with `/tv/130853` in Portuguese, collapsed and expanded, across all three themes at 1440 × 900 and 390 × 844. Season controls, title typography and spacing match the series layout. Original series controls retained their dimensions. At 320 pixels the SeerrOrig episode row now fits 254 pixels with both date badges, down from 288 pixels of content. The separate series header actions still extend 14 pixels beyond the page in both builds. The tracking popup fits all 14 tested Chrome widths from 320 to 1440 pixels. Verified touch, keyboard focus, Escape and scrolling to the last episode, including mobile WebKit on the iPhone 13 profile.
- Production build, type checking, 110 focused Vitest cases, 112 shared style and component checks and release notes preview passed. Lint passed with existing warnings. Edited files passed formatting. The repository-wide check still reports 17 untouched files. Physical devices, installed PWA mode, live download services, live Plex and full hosted browser suites remain unverified.
- Local evidence is under ignored `artifacts/tracking-review/seasons/`. Watch `Season-popup.mp4`, compare `base/` with `final/`, or run `node artifacts/tracking-review/seasons/compare.cjs` to check the recorded measurements. See `verified.log` and `compact.log` for responsive and interaction checks, `controls2.log` for isolated writes and `checks-confirmed.log` for automated results.

### Discover poster controls · 30 December 2026

- Compared `a7fb17251` with `5c7d9f1ea`. The extra row below tracking posters could be obscured by the rating popover. My Tracking now uses Discover's `TitleCard` controls inside the poster. Hover, tap once or press Enter to reveal the watched checkmark at the top right and **… More Options** in the same position as Discover's Request button. The next episode and read-only resume information stay below the poster. The first tap reveals controls without changing tracking data.
- The view filters, History and Settings share a toolbar. The episode and rating controls use the shared action rows. The watchlist action and Close share the modal footer and can wrap on small screens. No new CSS, changes to request handling or manual time inputs.
- Compared the same Portuguese profile on `/`, `/tracking` and `/profile/watchlist` with posters at rest and revealed, plus the tracking dialog. At 1440 × 900 and 390 × 844 in SeerrOrig, SeerrNGJ and PersiusNG the poster frame and main button dimensions and offsets matched Discover. Existing Discover and profile watchlist controls retained their geometry. PersiusNG Discover still measures 404 pixels wide on a 390-pixel viewport in both builds. My Tracking fits 390 pixels.
- Production build, type checks, lint with existing warnings, 73 style tests, 60 focused integration and component tests and 25 poster and theme checks passed. Verified keyboard, touch, long titles, read-only progress, episode selection and scrolling. Tested Chrome at 12 widths from 320 to 1440 pixels and WebKit with the iPhone 13 profile. Episode completion, undo, season and movie writes were checked on a disposable database. Physical devices, installed PWA mode, live Plex and the full hosted suites remain unverified.
- Local evidence is under ignored `artifacts/tracking-review/posters/`. Compare `chrome-base/` with `final/`, run `node artifacts/tracking-review/posters/geometry.cjs` to check recorded measurements or watch `Discover-actions.mp4`. See `verified/` and `verified.log` for responsive checks and `controls.log` for the isolated writes.

### Earlier My Tracking interface review · 30 December 2026

- The main sidebar places My Tracking after Series. In the native preview it is the fourth bottom shortcut on mobile. Requests is still in the mobile menu. Embedded Lumen has its own sidebar shortcut subject to the existing access checks. Standalone Lumen stays separate.
- The overview uses SeerrNG's existing `Slider`, `TitleCard`, poster grid and action buttons. Use the checkmark for a movie or the current episode. Open **… More Options** for the scrollable episode list, season completion, offers, rating, favourite and watchlist. Sync and preview controls are under the gear. History and calendar share a portrait list layout. No new stylesheet or utility classes.
- The web UI no longer accepts timestamps, playback positions or runtimes, or offers a manual playback status selector. It shows a date for manual completions. Existing stored positions, states and client API fields remain compatible. Plex can supply offsets when present. Its local preview uses samples. No live consumer streaming account sync has been verified.
- Compared `ff4a55e11` with `29c27dea3` and `fe4af0950` together using the same PT profile. Inspect ignored `artifacts/tracking-review/{before,after}/` for screenshots at 1440 × 900 and 390 × 844. Checked `/tracking` overview and episodes, `/profile/watchlist` and `/discover/tv` in SeerrOrig, SeerrNGJ and PersiusNG. Also checked calendar, history and settings on the preview theme. Live discovery rankings can vary. The earlier fork comparison in `artifacts/comparison` predates these changes.
- On the production build, Chrome passed 12 viewport widths from 320 to 1440 pixels. Mobile WebKit passed the iPhone 13 profile. Tested navigation, scrolling, season changes, future episodes, read-only offsets and offers. Verified keyboard focus and Escape in all three themes. On a disposable SQLite copy, marked and undid an episode, completed a season and movie, and verified the next episode and persisted results after reload. The requests contained no time or duration fields.
- Passed production build, i18n, type checks, lint with existing warnings, 73 style tests, 51 tracking and policy tests, 7 dialog focus tests, 11 navigation and theme checks, 4 poster checks and 20 Lumen browser cases. Changed source passed formatting. The repository-wide check still reports 17 untouched files in `artifacts/tracking-review/formats.log`. Focused browser coverage excludes the full hosted Playwright and Cypress suites, installed PWA mode, physical devices and live Plex.

### Resume development on this Mac

The previews use compiled production builds to exercise real migrations. The original settings, SQLite files, logs and randomly generated local login are under ignored `artifacts/tracking`. Read `artifacts/tracking/login.json` privately. Never copy credentials into examples, logs or commits. The demo has no linked Plex server and no download services. The preview owner has provider IDs 8, 337, 119 and 350 saved in the existing profile. The application defaults to Europe/Lisbon for tracking. The previews use the full native frontend. The optional preview switch is off in normal deployments.

Check listeners with `lsof -nP -iTCP:15055 -iTCP:15056 -iTCP:15057 -iTCP:15059 -sTCP:LISTEN`. Port 15055 uses the repository build from before the season review. Port 15056 uses an isolated compiled copy in ignored `artifacts/season-preview/app`, with a separate SQLite snapshot, settings, cache and logs in `artifacts/season-preview/config`. If 15056 is inactive, run `./artifacts/season-preview/start.sh` from the repository root to restart that snapshot.

Port 15059 serves the integrated title pages from `artifacts/inline-preview/app` and a private copy under `artifacts/inline-preview/config`. If inactive, run `./artifacts/inline-preview/start.sh` from the repository root.

Port 15057 runs the previous title pages from `artifacts/title-preview/production` using its own snapshot under `artifacts/title-preview/config`. If inactive, run `./artifacts/title-preview/start.sh` from the repository root. These builds do not reload working tree edits. They share the original login and use different sessions. Use separate private browser profiles when comparing versions. Port 15058 was reserved for disposable browser tests.

For a future rebuild of the original preview, use the following commands at the repository root only once the instance on 15055 is offline.

```sh
export PATH="$PWD/artifacts/tools/node_modules/.bin:$PWD/artifacts/scan/bin:$PATH"
export NEXT_TELEMETRY_DISABLED=1 CYPRESS_INSTALL_BINARY=0 TMPDIR=/private/tmp
pnpm install --frozen-lockfile
pnpm build
./scripts/start-tracking-preview.sh
```

For a restart of a current build only the last command is needed. A fresh clone needs the Node and pnpm versions above and standard first-run setup. The personal profile and its login are deliberately absent from Git. Keep hot-reload SQLite on another directory because the development data source uses schema synchronization.

### Initial milestone verification before the interface review

- Upgraded the isolated original production SQLite database. Tested schema creation, constraints, user deletion and rollback on in-memory SQLite. Also ran two up/down cycles through TypeORM with embedded PostgreSQL 19 (PGlite). This does not cover a networked PostgreSQL deployment.
- Production build, translation checks and 73 UI contract checks passed. The focused run passed 185 tests across 18 suites. Separate upstream streaming request admission checks passed seven cases. The full upstream test matrix remains unverified. See the OrbStack deployment above for the later ARM64 runtime check.
- Three preview stars, real metadata and offers, four sample observations on first pull and zero repeated. Tested local login, marking and undoing, next episode, saving and reloading a movie position, adding and removing another star, calendar ranges, history and settings. Watchlist and history survived a restart.
- Chromium baseline and candidate at 1440 × 900 and 390 × 844 on `/profile/watchlist` and `/lumen/watchlist`. New `/tracking` checked at the same sizes and with an iPhone 13 WebKit browser profile. Expanded episode and progress controls passed width checks at 320, 375, 390, 428, 768, 1024, 1260 and 1440 pixels after reducing nested padding. Baseline lists were empty. Candidate lists were populated. Screenshots, logs and local-only test drivers are in ignored `artifacts/`. Other themes, installed PWA mode and live accounts were outside the browser checks.
- Repeat the core automated checks using `pnpm exec vitest run server/lib/tracking/ server/routes/tracking.test.ts server/migration/personalTracking.test.ts server/lib/streamingRequestPolicy.test.ts src/components/Tracking/`. On macOS keep the canonical temporary directory above to avoid the test path guard rejecting a symlink.
- Git hooks include Semgrep, lint and formatting. If adding API messages, regenerate their source catalog and i18n fingerprints. Review moved source references before updating any locale equivalence records.

### Known scaling constraints

The interactive dashboard returns up to 100 tracked titles and loads up to 60 regular seasons per title. Statistics and calendar reflect that loaded subset. Large libraries need cursor-based catalog pagination and background metadata refresh. Runtime metadata is still required for the enriched dashboard and manual episode validation. The separate history endpoint reads local records, with rating checks for protected viewers. Never interpret a partial result as a completed show or confirmed unavailability.

## Follow-on work in order

1. Reconcile full Plex history with confirmed, viewer-specific mappings. Verify free accounts, revocation and retries before optional outbound writes or authenticated webhook triggers. Keep Plex Watchlist imports separate from request automation.
2. Add calendar subscriptions, reminders and verified streaming premieres. Investigate provider-specific schedule changes.
3. Extend the sync interface using verified per-source capabilities. Build a reviewable Netflix file importer first. Test exports separately per language, profile and date format. Do not promise background account sync for commercial services.
4. Integrate viewer-visible library availability with subscription offers. Add explicit opt-in request and approval preferences, season evidence, periodic rechecks and notifications through the existing outbox. Require reliable departure data and never act on unknown availability.
5. Test installed iPhone PWA and Web Push over HTTPS, refine gestures and accessibility. Evaluate an API-based SwiftUI client after contracts stabilize.
6. Pilot opt-in Home Assistant events from one explicitly paired Apple TV user. Require revocable, narrowly scoped tokens. No changes to the household installation during development.
