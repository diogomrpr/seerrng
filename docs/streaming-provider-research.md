# Streaming history and playback sources

Research for the first tracking milestone, 30 December 2026. **No live provider accounts were tested for this review.** The local implementation includes an event API, an optional scheduled reader and a desktop playback companion. See [provider setup and evidence](../integrations/streaming-history/providers.md). Fixture tests can verify our handling of a response. They cannot establish account access, coverage in Portugal, or a provider's ongoing compatibility.

## What we can collect

Use the local history as the record of what the person watched. Keep the date, source, confidence and precision of each observation. Distinguish a dated viewing, an in-progress item and an explicit completion. A missing item on a Continue Watching shelf proves none of these. Never infer the viewer from the streaming service, the household or the TV.

| Source | Sign-in and profile | History and device coverage | Position | Collection method | Limitations and maintenance |
| --- | --- | --- | --- | --- | --- |
| Netflix | User signs into Netflix and selects a profile before exporting. Bind the file to the signed-in SeerrNG user. | Profile activity can include plays from different devices. A [CSV download](https://help.netflix.com/en/node/101917) is documented. | No guaranteed offset or completion flag in the simple CSV. | Read loaded activity on a schedule or import profile CSV files. | Localized titles and ambiguous dates need preview and correction. A partial play can produce a row. |
| Disney+ | MyDisney sign-in and [Disney+ profile](https://help.disneyplus.com/article/disneyplus-profiles). Require explicit viewer selection on a shared device. | Personalized playback on the service. No complete public viewing-history feed verified. A desktop browser can report only its own playback. | [Continue Watching](https://help.disneyplus.com/en-GB/article/disneyplus-en-ps-remove-from-continue-watching) is user-editable. No documented offset feed verified. | Optional shelf progress and local browser playback. | Missing episode metadata, removable entries and differences between apps make shelf inference unreliable. |
| Amazon Prime Video | User signs into Amazon and selects the intended [Prime Video profile](https://www.primevideo.com/help/?nodeId=GD8VJD2EDJ2GSNEC). | [Watch History](https://www.primevideo.com/settings/watch-history) is behind sign-in. Account activity may span devices. Check profile separation in an export. | The app tracks season progress. No verified external resume feed. | Scheduled reads of visible history or supplied CSV files. | Marketplace, subscription channels, translated titles and profile fields vary. A purchase or search does not prove viewing. |
| Apple TV+ | Apple Account and selected [Apple TV app profile](https://support.apple.com/en-mide/guide/tvapp/atvba197d343/1.0/web/1.0). | [Play history](https://support.apple.com/en-gw/guide/tvapp/atvb2eb91635/web) can sync across signed-in devices and be cleared. The TV app aggregates more than Apple TV+ titles. | Continue Watching in the app. No verified public read API for a subscriber's positions. | Optional shelf progress and local browser playback. | App or device name alone cannot identify the subscription, episode or person. The browser companion misses playback on other devices. |
| Plex | Existing linked Plex user and configured Plex Media Server (PMS). Resolve access to that specific server. | [PMS](https://developer.plex.tv/pms/) exposes library state and a paginated history where authorized. Covers clients reporting to that server for that account. | Use the user's library offsets and duration. [Plex cloud watch-state sync](https://support.plex.tv/articles/sync-watch-state-and-ratings/) omits partial progress. | Manual first. Target configurable 15-minute polling and optional [Plex Pass webhooks](https://support.plex.tv/articles/115002267687-webhooks/). | Account mapping, server permissions, different episode orders, expired access and unavailable items need tests. Verify non-Pass behavior on a real server. |

### What works in fixtures and what still needs confirmation

1. **Plex** can use its existing server integration independently. Verify viewer-specific account behavior, history coverage and free-account permissions on a live server.
2. **Netflix** has visible profile activity, a simple CSV and an [account export](https://help.netflix.com/en/node/100624). The reader handles date-only records and full CSV rows with profile, start time and elapsed duration. The [sample](https://github.com/syvaca/NetflixDataAnalysis/blob/main/ViewingActivity-sample.csv) also has bookmark fields. The importer ignores bookmarks and supplemental video rows. Neither elapsed time nor a bookmark establishes completion.
3. **Prime Video** has an account page and a [data request process](https://digprjsurvey.amazon.co.uk/csad/help/node/TP1zlemejtTn6pwYKS). The [CSV parser](../integrations/streaming-history/exports.md) handles supported ViewingHistory headers. Verify the Portuguese layout and viewer identity before importing. [Amazon Data Portability scopes](https://developer.amazon.com/docs/amazon-data-portability/available-scopes.html) do not establish an available Prime Video watch-history or playback-offset scope for this deployment.
4. **Disney+ and Apple TV+** can supply only measured shelf progress and observed browser playback in our fixtures. [Disney data access](https://privacy.thewaltdisneycompany.com/en/current-privacy-policy/data-subject-rights-portal/) and [Apple Data & Privacy](https://support.apple.com/en-euro/102283) allow requests for personal information. A [third-party account of Apple exports](https://buho-app.com/sources/apple-tv) describes a Video Play Activity CSV. We have no verified native schema for either service. Only import a verified, viewer-specific file with an explicit column mapping. Neither Apple's [Account Data Transfer](https://developer.apple.com/documentation/accountdatatransfer) nor [Video Subscriber Account](https://developer.apple.com/documentation/videosubscriberaccount) establishes access to TV viewing history for this app.

A scheduled account reader uses a dedicated local Chromium profile under the viewer's control. The user completes sign-in interactively. The reader never exports cookies, automates MFA or calls private APIs. It reads visible fields on fixed pages and requires a single matching active profile before and after the read. It stops on account ambiguity or an expired session. Default schedules run hourly with a 15-minute minimum. Check service rules before enabling automated reads. No consumer account history API has been verified. See [configuration](../integrations/streaming-history/README.md) for authorization, retries and operational limits.

### Plex implementation checks

- Reuse [PlexAPI](../server/api/plexapi.ts), [PlexTvAPI](../server/api/plextv.ts) and [viewer-scoped server token resolution](../server/lib/mediaServerAvailability.ts). Keep the user's token server-side. Never fall back to an owner's state when the viewer token fails. The [User entity](../server/entity/User.ts) excludes the legacy token from default selection. That setting alone does not encrypt it. Avoid duplicating it. Any new persistent credentials need encryption with a server-managed key kept separately from the database and its backups. Never print tokens, raw responses or viewing histories.
- Inspect `viewCount`, `lastViewedAt`, `viewOffset` and `duration` for the individual movie or episode. Convert milliseconds once. An aggregate count cannot reconstruct individual rewatch dates. A later offset can represent a rewatch.
- For historical plays use the [PMS API](https://developer.plex.tv/pms/) endpoint `GET /status/sessions/history/all` with pagination, `accountID` and an overlapping `viewedAt` window. Server administrators can see other users. Verify the server-local account mapping and filter returned records again, skipping ambiguous identities. Deduplicate by user, server, account and `historyKey`. Commit a cursor only after its page persists. Do not double-count the corresponding state snapshot.
- Keep the [Universal Watchlist](https://support.plex.tv/articles/universal-watchlist/) and [existing sync action](../server/lib/watchlistsync.ts) separate from plays. Require explicit opt-in for outbound writes, suppress echoes and protect newer manual changes. Treat a webhook as a prompt to reconcile with PMS, never as independent authorization.
- Plex documents a PIN and refresh flow for newer tokens. Preserve current logins. A rejected or revoked token should pause synchronization and prompt reconnection. Retry transient errors with bounded backoff and jitter, honoring `Retry-After`. Test revocation, expired sessions, hidden libraries, duplicate events, multiple users and interrupted scans.

### Matching across providers

Prefer an exact TMDB movie ID or a TMDB series ID with validated season and episode numbers in TMDB order. A TVDB show ID alone cannot establish episode order. For TVDB-ordered episodes, resolve the episode ID using [TMDB Find](https://developer.themoviedb.org/reference/find-by-id) and verify the parent series and [episode external IDs](https://developer.themoviedb.org/reference/tv-episode-external-ids). Hold ambiguous or conflicting matches for review. Keep any user-confirmed mapping scoped to that user, source and media type.

## External event API

The implementation is independent of Home Assistant and Trakt. The earlier home automation proposal was withdrawn. Use a revocable per-viewer client token issued through a signed-in session with only the `playback` scope. Submit JSON to `POST /api/v1/tracking/events` over trusted HTTPS with `X-API-Key`. Server API keys and cookie-only writes are rejected. The token can submit observations for its owner but cannot read their profile or history. A sender selects the source from a fixed list. This is a label asserted by a trusted client, not cryptographic proof of a subscription.

```json
{
  "provider": "netflix",
  "sessionId": "example-session-42",
  "event": "pause",
  "observedAt": "2026-03-20T19:44:12Z",
  "media": { "mediaType": "tv", "tmdbId": 1399, "season": 1, "episode": 2 },
  "positionSeconds": 850,
  "durationSeconds": 3360
}
```

- A `progress` or `pause` event updates a resume point. An observed `resume` snapshot may instead include only an integer `progressPercent` from 1 to 99. A shelf cannot rewind a position, overwrite a manual decision or create a completed play.
- An `activity` event requires `observedOn` and may include `observedAt` and `playedSeconds` for timestamped exports. A day without a time remains a calendar day. Activity does not change the watchlist, completion status, requests or statistics.
- Only a `complete` event writes a dated play. It must include a real timestamp. If a position and duration are supplied, the position must reach at least 95 percent. A progress event alone never suffices. Use the same session ID on retries, and a distinct ID for a rewatch.
- The API returns 201 for a new observation, 200 for a duplicate or stale update, 400 for invalid input, 401 or 403 for denied access, 409 for conflicting operations and 422 for rejected matches. The rate limit is 120 per viewer per minute in addition to general limits. Retry temporary failures and 429 with backoff. See [OpenAPI](../seerr-api.yml).
- The [desktop extension](../integrations/browser-playback/README.md) requires its own separate opt-in browser profile. It is optional. Its playback events cover only recognized players in that profile. A signed-in iPhone, smart TV or Apple TV remains outside its visibility.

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
