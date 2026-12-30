# Personal tracking architecture

## Scope and gaps in the baseline

| Area | Reuse | Extension or gap |
| --- | --- | --- |
| Persistence | [TypeORM](../server/datasource.ts) loads matching SQLite and PostgreSQL migration trees in production. Development SQLite uses schema synchronization. | Media, seasons, requests and episode availability describe shared content. A personal completion must never change those facts or delete history with a watchlist row. |
| Identity | [Authentication](../server/middleware/auth.ts), session or API key authority, the user security mutation lock, category, content and maturity checks | Derive the owner from the authenticated actor. Apply current visibility to responses and scope database reads and writes by owner. Keep watch data out of shared caches. |
| Discovery and lists | [Watchlist](../server/entity/Watchlist.ts) uniquely associates user, type and TMDB ID. Local video stars already work independently of Plex. [Follow](../server/lib/follow) covers standing interests, episode availability and movie reviews. | Use saved movies and shows as tracked titles. Keep previous activity after un-starring. A request, a library scan and a viewing are separate actions. |
| Plex | [Watch status](../server/lib/mediaServerWatchStatus.ts), [viewer permissions](../server/lib/mediaServerAvailability.ts), scanned rating keys, [My Library](../server/lib/discoveryIntegrations/mediaServerLibrary.ts), token refresh and [watchlist sync](../server/lib/watchlistsync.ts) | Current snapshots and request deduplication do not preserve individual plays. Read with the viewer's server token. Skip unverifiable identities and episode orders. Never substitute the owner's history. |
| Trakt, Simkl, AniList | [Discovery accounts](../server/lib/discoveryIntegrations/accounts.ts), per-provider libraries, cached episode reads and [write intents](../server/lib/discoveryIntegrations/tracking.ts) | Provider action receipts are distinct from local history. Keep external writes separately opt-in. The local path must work without OAuth, API subscriptions or scrobbling services. |
| Calendar | Existing [release calendar](../server/lib/releaseCalendar) collects service calendars, normalizes dates and stores snapshots. TMDB details and season clients already cache responses. | Build a separate watchlist projection without requiring a request, Sonarr or Radarr. Treat date-only releases as calendar days in the user's zone. Skip undated entries and preserve incomplete-state warnings. |
| Availability and requests | Existing user region and provider picks, TMDB watch providers, [request policy](../server/lib/streamingRequestPolicy.ts), MediaRequest admission checks, destination and quota enforcement | Preserve rental and purchase evidence separately. Missing subscription data must not authorize requests. No user preference may bypass approval permissions. |
| Jobs and alerts | [Job scheduler](../server/job/schedule.ts) with cluster leases and [notification manager](../server/lib/notifications/index.ts) with durable outbox, Web Push and agents | Use a per-user opt-in cadence with bounded retries. Add deduplicated reminder events later. No separate queue or Redis deployment. |
| API and clients | Express at /api/v1 validates requests against [OpenAPI](../seerr-api.yml). Native Next PWA, embedded Lumen, [iOS](../ios/README.md) SwiftUI server picker and per-site WKWebView | Use a JSON API for the tracking dashboard and actions. Prioritize a free PWA. The wrapper currently contains a session limit and StoreKit code. A full SwiftUI client is a later decision. |

## Storage and reconciliation decisions

Keep current state per viewer, media kind, TMDB title and episode coordinates. An independent play ledger preserves rewatches. Store UTC timestamps for instants, integer seconds for positions and date strings for TMDB release days. Series completion requires a complete episode inventory and a finished show. A returning show with no unwatched aired episodes is caught up. Unreleased episodes are never offered for automatic completion.

A provider pull produces observations, never a replacement library. Validate source identity first, normalize units, reject ambiguous matches, deduplicate retries and preserve newer local decisions. Keep existing Plex credentials in their current account store and never include them in the tracking API. Read [provider research and the proposed event contract](streaming-provider-research.md) before adding another source.

## Deployment and updates

Use the existing image and database. Do not bundle local preview data, toolchains or secrets. Back up the entire config directory before production migrations. Test a new upstream merge with fresh SQLite and an upgraded copy, PostgreSQL, authenticated HTTP smoke tests, both frontends and opt-in provider fixtures. Keep discovery, requests, downloads and media server scans independently testable.

## Milestone implementation map

The [personal tracking entities](../server/entity/Tracking.ts) have explicit owner foreign keys with cascading deletion. [Both migrations](../server/migration/trackingSchema.ts) use the same schema with dialect-specific identity and timestamp types. Do not edit an applied migration in a later milestone.

- `tracking_state` has one record per owner, type, TMDB ID and coordinate. Title-level fields use zero for both season and episode. Actual episodes use positive numbers. Season marking expands validated, aired episodes in a single transaction.
- `tracking_play` is independent of request and watchlist rows. A unique owner, source and event key deduplicates dated plays. Correcting a mark flags the latest associated play as undone. The [state writer](../server/lib/tracking/state.ts) takes the existing user security lock before opening the transaction. An undated Plex snapshot cannot undo a manual edit. A dated snapshot cannot displace a newer decision.
- `tracking_preferences` stores only time zone, polling interval, next due time and last outcome. The existing profile remains authoritative for streaming region and subscription IDs.
- The [dashboard](../server/lib/tracking/dashboard.ts) projects local viewer records onto [metadata](../server/lib/tracking/catalog.ts). Existing TMDB caching and bounded concurrent lookups supply names and dates. The advisory release list is independent of the existing administrator calendar. The separate paged ledger API reads local play records directly.
- The [sync service](../server/lib/tracking/sync.ts) uses a common snapshot interface for the Plex adapter and the explicitly isolated fixture. It reuses the Plex Watchlist timer as a wake-up source only, with distinct job and viewer leases. No new request is generated. A full initial snapshot and subsequent snapshots use identical reconciliation. There is no provider history cursor yet. Backoff doubles from 5 to 360 minutes for opt-in schedules. Never send provider errors to the client verbatim.

The next provider contract should negotiate capabilities for import, incremental pages, connection checks, renewal and optional outbound changes. Use separate, scoped credentials, store a cursor only after its events commit and record unresolved matches for explicit review. Until verified, leave these functions disabled. Keep the existing provider token refresh workflow for linked Plex users.

## Container deployment boundary

The normal [Dockerfile](../Dockerfile) includes both clients, the compiled migration trees and the API contract. No added runtime services or packages are required. The preview directory is excluded by [.dockerignore](../.dockerignore). When Docker is available, test the existing image on linux/arm64 against a new volume mounted at `/app/config`. Publish container port 5055 only on an unused loopback host port. Do not bind the Mac preview's SQLite directory into another running instance. Check `/api/v1/status`, upgrade and rollback on a disposable copy before adopting the image.
