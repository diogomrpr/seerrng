# Personal tracking roadmap

The local development branch is `feature/streaming-tracking`. Start at
[architecture](docs/tracking-architecture.md) and [provider feasibility](docs/streaming-provider-research.md).
Use [the fork](https://github.com/diogomrpr/seerrng) for future publication only after review.
The upstream remote is fetch-only. Keep small topic commits and review database and OpenAPI conflicts on every upstream update.

## Baseline verified on 30 December 2026

- Forked snapetech-org/seerrng at `45aaed9e2` (3.72.81). No new changes published.
- macOS ARM64, isolated Node 24.24.0 and pnpm 10.24.0. Frozen install and untouched production build passed, including Lumen, Next.js and the server.
- 206 original SQLite migrations. Setup and status responded on 127.0.0.1 port 15055, TMDB application authentication succeeded. No existing server configuration or media credentials imported.
- Docker daemon unavailable. Use the existing multi-platform Dockerfile and persistent config mount for future container validation.

## Milestone 1 — local review

Open [My Tracking with updated seasons](http://127.0.0.1:15056/tracking) on this Mac. Compare with the [previous popup](http://127.0.0.1:15055/tracking). The previews started with the same examples and save changes independently. See the [usage and API guide](docs/using-seerr/personal-tracking.md), [OpenAPI](seerr-api.yml) and [local API explorer](http://127.0.0.1:15056/api-docs). Use a separate config directory for any live deployment.

| Area | Implemented and tested | Limits and next step |
| --- | --- | --- |
| Local records | Per-user movie and episode state, dated history, marking fully aired seasons watched, rewatch, undo, ratings, favourites and statistics. Local watchlist stars are shared with the existing UI. | The UI displays 50 recent plays. Use the paged history endpoint for older entries. Add richer stats. |
| Continue Watching | First gap in regular episodes, separate resume selection, automatic completion of ended shows with complete inventories. Read-only playback positions and progress bars. | Manual viewing actions only record or correct completions. Preserve existing positions and API support for sync clients. No external player control. Specials and non-TMDB orders need explicit mapping. |
| Plex | Read-only initial and repeat snapshot pulls, viewer-specific token and server checks, exact media matching, manual sync, optional periodic polling, retry and deduplication. No new credential copies. | Fixture tests only. A matching scanned library entry is required. TV libraries must explicitly use TMDB episode order. A flag without a date sets state without inventing a play. Full historical plays, webhook triggers and outbound sync are pending. |
| Calendar | Agenda, week and month ranges for watchlist episodes and regional theatrical and digital dates. Current subscription filtering. Configurable zones and PT region. | TMDB-backed. No Radarr or Sonarr needed. No standalone season cards, subscription feed, reminders or verified streaming premieres yet. |
| Availability | Live PT offers and TMDB links, separate included, rental and purchase labels. Reject incomplete evidence in the existing unavailability policy. | No direct provider links, departure detection, automatic requests from local video stars or availability notices. No consumer account sync is claimed. |
| Clients | Full PWA dashboard, PT-PT and English controls and embedded Lumen link. Desktop Chromium and mobile WebKit checks. | No physical iPhone test. The loopback instance is only reachable on the Mac. Use HTTPS on a separately configured host for a future device and push-notification test. |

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

Check both listeners with `lsof -nP -iTCP:15055 -iTCP:15056 -sTCP:LISTEN`. Port 15055 uses the repository build from before the season review. Automatic approval review blocked interrupting it. Leave it running and keep its active build files intact. Port 15056 uses an isolated compiled copy in ignored `artifacts/season-preview/app`, with a separate SQLite snapshot, settings, cache and logs in `artifacts/season-preview/config`. It shares the initial local login. Use a separate private window for comparison if signing in again. The copy does not reload working tree edits. If 15056 is inactive, run `./artifacts/season-preview/start.sh` from the repository root to restart that snapshot.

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
- Production build, translation checks and 73 UI contract checks passed. The focused run passed 185 tests across 18 suites. Separate upstream streaming request admission checks passed seven cases. Full upstream test matrix and Docker/ARM64 container runtime remain unverified.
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
