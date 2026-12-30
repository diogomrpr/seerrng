# Streaming history and playback sources

Research for the first tracking milestone, 30 December 2026. **No live provider accounts were tested for this review.** This is a feasibility assessment and a proposed external API. Fixture tests can verify our handling of a response. They cannot establish account access, coverage in Portugal, or a provider's ongoing compatibility.

## What we can collect

Use the local history as the record of what the person watched. Keep the date, source, confidence and precision of each observation. Distinguish a dated viewing, an in-progress item and an explicit completion. A missing item on a Continue Watching shelf proves none of these. Never infer the viewer from the streaming service, the household or the TV.

| Source | Sign-in and profile | History and device coverage | Position | Proposed frequency | Limitations and maintenance |
| --- | --- | --- | --- | --- | --- |
| Netflix | User signs into Netflix and selects a profile before exporting. Bind the file to the signed-in SeerrNG user. | Profile activity can include plays from different devices. A [CSV download](https://help.netflix.com/en/node/101917) is documented. | No guaranteed offset or completion flag in the simple CSV. | Manual import on demand. | Localized titles and ambiguous dates need preview and correction. A partial play can produce a row. |
| Disney+ | MyDisney sign-in and [Disney+ profile](https://help.disneyplus.com/article/disneyplus-profiles). Require explicit viewer selection on a shared device. | Personalized playback on the service. No complete public viewing-history feed verified. A paired Apple TV would cover that player only. | [Continue Watching](https://help.disneyplus.com/en-GB/article/disneyplus-en-ps-remove-from-continue-watching) is user-editable. No documented offset feed verified. | No account polling. Optional device events on state changes. | Missing episode metadata, removable entries and differences between apps make shelf inference unreliable. |
| Amazon Prime Video | User signs into Amazon and selects the intended [Prime Video profile](https://www.primevideo.com/help/?nodeId=GD8VJD2EDJ2GSNEC). | [Watch History](https://www.primevideo.com/settings/watch-history) is behind sign-in. Account activity may span devices. Check profile separation in an export. | The app tracks season progress. No verified external resume feed. | User-requested export where available. Optional device events. | Marketplace, subscription channels, translated titles and profile fields vary. A purchase or search does not prove viewing. |
| Apple TV+ | Apple Account and selected [Apple TV app profile](https://support.apple.com/en-mide/guide/tvapp/atvba197d343/1.0/web/1.0). | [Play history](https://support.apple.com/en-gw/guide/tvapp/atvb2eb91635/web) can sync across signed-in devices and be cleared. The TV app aggregates more than Apple TV+ titles. | Continue Watching in the app. No verified public read API for a subscriber's positions. | No account polling. Optional events from the paired Apple TV. | App or device name alone cannot identify the subscription, episode or person. A device observer misses playback on other devices. |
| Plex | Existing linked Plex user and configured Plex Media Server (PMS). Resolve access to that specific server. | [PMS](https://developer.plex.tv/pms/) exposes library state and a paginated history where authorized. Covers clients reporting to that server for that account. | Use the user's library offsets and duration. [Plex cloud watch-state sync](https://support.plex.tv/articles/sync-watch-state-and-ratings/) omits partial progress. | Manual first. Target configurable 15-minute polling and optional [Plex Pass webhooks](https://support.plex.tv/articles/115002267687-webhooks/). | Account mapping, server permissions, different episode orders, expired access and unavailable items need tests. Verify non-Pass behavior on a real server. |

### Which integrations to build first

1. **Plex** is the strongest candidate for authorized server-side reads. Keep polling independent of webhooks. Test the exact permissions granted to a free account before advertising compatibility.
2. **Netflix** is the best first offline importer. Start with the profile CSV. Treat the [full data request](https://help.netflix.com/en/node/100624) as a distinct format. A [community sample](https://github.com/syvaca/NetflixDataAnalysis/blob/main/ViewingActivity-sample.csv) shows profile, start time, duration and bookmark fields. Verify units and semantics before offering resume. Exclude trailers, avoid assuming duration watched equals position and preserve a date-only value as such.
3. **Prime Video** needs a redacted Portuguese sample. [Amazon's data request](https://digprjsurvey.amazon.co.uk/csad/help/node/TP1zlemejtTn6pwYKS) and a [community CSV importer](https://github.com/baohx2000/streamagator) suggest an export path. The [Data Portability API scopes](https://developer.amazon.com/docs/amazon-data-portability/available-scopes.html) reviewed do not establish an available Prime Video watch-history or playback-offset scope.
4. **Disney+ and Apple TV+** should use manual entry or explicit device events until a reliable export or authorized endpoint is verified. [Disney data access](https://privacy.thewaltdisneycompany.com/en/current-privacy-policy/data-subject-rights-portal/) and [Apple Data & Privacy](https://support.apple.com/en-euro/102283) allow requests for personal information. The presence and shape of playback records remain unverified. Neither Apple's [Account Data Transfer](https://developer.apple.com/documentation/accountdatatransfer) nor [Video Subscriber Account](https://developer.apple.com/documentation/videosubscriberaccount) establishes access to TV viewing history for this app.

A browser companion could report playback in an authorized tab where platform rules permit it. It cannot observe an unrelated iPhone or TV session directly. Avoid hosted browser sessions, private service endpoints, importing cookies, collecting service passwords, automating MFA or accessing protected video. Do not schedule requests for providers with no approved, verified access path.

### Plex implementation checks

- Reuse [PlexAPI](../server/api/plexapi.ts), [PlexTvAPI](../server/api/plextv.ts) and [viewer-scoped server token resolution](../server/lib/mediaServerAvailability.ts). Keep the user's token server-side. Never fall back to an owner's state when the viewer token fails. The [User entity](../server/entity/User.ts) excludes the legacy token from default selection. That setting alone does not encrypt it. Avoid duplicating it. Any new persistent credentials need encryption with a server-managed key kept separately from the database and its backups. Never print tokens, raw responses or viewing histories.
- Inspect `viewCount`, `lastViewedAt`, `viewOffset` and `duration` for the individual movie or episode. Convert milliseconds once. An aggregate count cannot reconstruct individual rewatch dates. A later offset can represent a rewatch.
- For historical plays use the [PMS API](https://developer.plex.tv/pms/) endpoint `GET /status/sessions/history/all` with pagination, `accountID` and an overlapping `viewedAt` window. Server administrators can see other users. Verify the server-local account mapping and filter returned records again, skipping ambiguous identities. Deduplicate by user, server, account and `historyKey`. Commit a cursor only after its page persists. Do not double-count the corresponding state snapshot.
- Keep the [Universal Watchlist](https://support.plex.tv/articles/universal-watchlist/) and [existing sync action](../server/lib/watchlistsync.ts) separate from plays. Require explicit opt-in for outbound writes, suppress echoes and protect newer manual changes. Treat a webhook as a prompt to reconcile with PMS, never as independent authorization.
- Plex documents a PIN and refresh flow for newer tokens. Preserve current logins. A rejected or revoked token should pause synchronization and prompt reconnection. Retry transient errors with bounded backoff and jitter, honoring `Retry-After`. Test revocation, expired sessions, hidden libraries, duplicate events, multiple users and interrupted scans.

### Matching across providers

Prefer an exact TMDB movie ID or a TMDB series ID with validated season and episode numbers in TMDB order. A TVDB show ID alone cannot establish episode order. For TVDB-ordered episodes, resolve the episode ID using [TMDB Find](https://developer.themoviedb.org/reference/find-by-id) and verify the parent series and [episode external IDs](https://developer.themoviedb.org/reference/tv-episode-external-ids). Hold ambiguous or conflicting matches for review. Keep any user-confirmed mapping scoped to that user, source and media type.

## Home Assistant and Apple TV proposal

Home Assistant's [Apple TV integration](https://www.home-assistant.io/integrations/apple_tv/) provides an active app and a media player entity. [Player metadata](https://contributors.home-assistant.io/core/entities/media-player/) such as series, season, episode, position and duration is optional. Validate each app with the user's own devices before enabling writes. No changes to Home Assistant or Trakt are needed for development.

A future automation could use [RESTful Command](https://www.home-assistant.io/integrations/rest_command/) to send state changes and a periodic update while playing. Pair each permitted player with one explicit viewer and a revocable ingestion-only token stored in Home Assistant secrets. Disable automatic writes for shared players without a selected viewer. Never send account passwords, thumbnails, playback URLs or an administrator API key.

**Proposed endpoint, not implemented.** `POST /api/v1/tracking/events` over HTTPS with `Authorization: Bearer <per-device-token>` and `Content-Type: application/json`. The server derives the user and source from the token. Reject user IDs or arbitrary callback URLs in the payload.

```json
{
  "eventId": "living-room-20261230-193002-03",
  "sessionId": "living-room-20261230-193002",
  "event": "pause",
  "observedAt": "2026-12-30T19:44:12Z",
  "media": { "type": "tv", "tmdbId": 1399, "season": 1, "episode": 2 },
  "positionSeconds": 850,
  "durationSeconds": 3360
}
```

- Accept `start`, `progress`, `pause`, `stop` and explicit `complete`. Stopping, losing the player or seeing an idle state does not establish completion. Respect `media_position_updated_at` and avoid sending stale offsets as fresh data.
- Require an ISO timestamp with offset, bounded identifiers and finite nonnegative positions at most the known duration. Resolve the series TMDB ID or a TVDB mapping before matching season and episode. Reject ambiguous title-only matches for manual review. Preserve newer local edits, allow seeks and keep distinct replay sessions.
- Return `201` for a new event, `200` for identical retries, `409` for conflicting reuse of the same event ID within a device, `401` for missing or revoked credentials and `422` for invalid or ambiguous media. Apply request size and rate limits. Retry only network failures, `429` and temporary server failures with the same event ID.

## Reference projects

The following assessments use project documentation and license declarations. No code or assets were copied.

| Project | Architecture and useful idea | Reuse decision |
| --- | --- | --- |
| [ellite/scrob](https://github.com/ellite/scrob) | Self-hosted backend and PWA with media-server imports, webhooks, individual plays, separate rewatch cycles and episode ordering. | GPL-3.0. Use behavior as a reference and implement independently for this MIT fork. |
| [remotesojourner/universal-scrob-scrobbler](https://github.com/remotesojourner/universal-scrob-scrobbler) | Browser extension with service adapters and Scrob output. Its matrix distinguishes playback from history, lists Disney+ playback only, and reports English-only Prime scrobbling. Safari is experimental. | MIT. Useful as a capability matrix. Avoid coupling the server to private APIs or changing web selectors. Retain required notices if any code is reused later. |
| [gac3k/tv-tracker](https://github.com/gac3k/tv-tracker) | Streamed browser sign-in, persistent browser profiles, SQLite and a Redis queue. Reports history for Netflix and Prime and only a partial shelf for Disney+ and Apple TV. | The [NOTICE](https://github.com/gac3k/tv-tracker/blob/main/NOTICE) credits MIT-derived portions. No project-wide license verified. Do not copy. Persistent sessions and extra services also add risk. |
| [FezVrasta/ha-trakt-scrobbler](https://github.com/FezVrasta/ha-trakt-scrobbler) | Home Assistant custom component listening to player events, filtering short clips and matching episodes with metadata and artwork. | MIT. Model the event lifecycle independently. Skip Trakt, OAuth to Trakt and thumbnail matching. Retain notices for any later code reuse. |

## Keep availability separate from tracking

[TMDB movie](https://developer.themoviedb.org/reference/movie-watch-providers) and [season](https://developer.themoviedb.org/reference/tv-season-watch-providers) availability data requires visible JustWatch attribution. Display subscription, rental and purchase offers separately for the selected region (default PT). Link to the supplied TMDB watch page where appropriate. It is not a direct provider playback link. Missing, stale, malformed or incomplete data must remain unknown and must never trigger automatic requests. Neither a catalog listing nor its disappearance establishes an account's playback or a confirmed departure date.
