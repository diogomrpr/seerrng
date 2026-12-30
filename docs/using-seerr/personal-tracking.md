# My Tracking

Choose **My Tracking** in the left sidebar, just below **Series**. On a phone, use the play icon in the bottom bar. The page lives at `/tracking`. In Portuguese, look for **O meu progresso**. Embedded Lumen also links to the page from its sidebar and watchlist. Access follows the signed-in viewer's movie and TV categories and content restrictions. Administrators can still restrict non-admin users to Lumen.

## Start tracking

1. Open a movie or series from search, Discover or My Tracking. Look for your progress by the title, use the heart in the action buttons to toggle a favourite, or choose **My Rating** near the review scores. You can do all of this without adding the title to your watchlist. Opening a title leaves your records unchanged.
2. For a movie, choose **Mark Watched**. For a series, use the checkmark beside the current episode or expand a season. Its count shows watched episodes out of the total. Mark an individual aired episode or complete a fully aired season. Specials are excluded. Expanding a season leaves your history unchanged.
3. On the dashboard, hover over a poster, tap once or press **Enter** to reveal its controls. Select the title to go to its details page. The **checkmark** at the top right marks the movie or displayed episode watched. When a later episode has a resume point, the checkmark applies to **Now Watching**. **Next Episode** shows the first gap in regular TMDB order.
4. **Continue Watching** shows the next episode and any saved resume position. The app records the date when you mark something watched. There is no time to enter. Available Plex positions appear automatically after a sync. They are read-only and do not seek an external player.
5. Use **Mark Unwatched** to undo a completion or **Log Rewatch** to add another play. A returning show can be caught up without being complete. Automatic completion requires an ended or canceled show with a full watched inventory.

In **SeerrOrig**, expand a season in the existing **Seasons** section. Episodes appear newest first with their air dates, available stills and summaries. Use the buttons below an episode or **Mark Season Watched** at the top. If artwork or summaries fail to load, the tracking list and actions remain available.

In **SeerrNGJ** and **PersiusNG**, use the arrow to open a season and its circle to mark a fully aired season watched. Tap an episode’s circle, number or title to toggle its watched state. The circular arrow logs a rewatch. The plus and minus buttons expand or collapse all seasons. If **Media Server** is open, its list selects files for playback. Close it to return to your episode history.

Expand **Last Watched** to see the most recent 50 dated plays for this title and their sources. The total includes earlier plays. A Plex flag without a date can indicate watched status without a dated play. A watchlist star follows releases on your calendar. Removing the star preserves your activity. Personal tracking actions never submit requests or change playback selections.

Choose the clock beside **Personal Calendar** to see your 50 most recent dated completions. Statistics count currently completed movies and episodes and all dated, non-undone plays within the loaded titles. The dashboard loads up to 100 titles and 60 regular seasons per title. A warning indicates an incomplete catalog. Refresh after a provider outage. Dated history is independently available through the API.

## Calendar and availability

Find regional offers in **Streaming Providers** in SeerrOrig or **Ways to watch** in SeerrNGJ and PersiusNG. **Included** reflects the subscriptions configured for your account. Device checkboxes only remember which services you use in this browser. Expand the rental and purchase options to see separate offers where available.

The calendar uses watchlisted titles and TMDB. No Radarr or Sonarr setup is required. Agenda, week and month show upcoming episodes and regional movie theatrical and digital dates. An episode numbered one can indicate a new season. Dates can change. Filters use current subscription offers. They do not predict which service will carry a release.

**Settings** in My Tracking controls the time zone, initially Europe/Lisbon. Use your profile settings for streaming region and subscriptions. Region falls back to the server preference, then PT. The local preview account has Netflix, Disney+, Amazon Prime Video and Apple TV configured. Other accounts use their own choices. Availability comes from TMDB and JustWatch. Included, other subscriptions, rentals and purchases are separate. The supplied link opens the regional TMDB watch page. Missing offers are unknown. This feature never starts a download or bypasses existing request approval rules.

## Import streaming history

Open **My Tracking → History**. Recent History lists confirmed plays. Streaming Activity shows items that a provider reports as played without confirming completion. A calendar date remains a date. An exact start time appears in your selected time zone. Multiple starts of the same episode can appear on one day. Only a confirmed completion counts as watched.

### Prime Video and HBO Max accounts

The experimental fork adds **Connect Account** under **My Tracking → Settings → Streaming History** on a server with [account sync enabled](../streaming-accounts.md). An administrator can sign in to a provider, verify the displayed profile and choose a schedule. The server opens a temporary browser for sign-in only. Later syncs use the provider’s unofficial API. Both services still need testing with Portuguese accounts.

Prime Video can return recent dated plays and current progress. HBO Max can mark completed episodes for series in Continue Watching and up to ten extra series you choose. It cannot supply a dated archive. **Disconnect** removes the saved session and schedule. It keeps existing history. No streaming subscription settings are changed.

### Prime Video and HBO Max files

The local development version includes **My Tracking → Settings → Streaming History** at `/tracking#streaming`. You can also choose **Import History** from History. This uses your existing SeerrNG sign-in. It requires no extension, separate program or playback token. The feature is absent from test release 2.

1. Select the service. **Get My Data** opens the provider's site. For [Amazon](https://www.amazon.es/hz/privacy-central/data-requests/preview.html), request Prime Video data and extract the viewing history CSV. For [HBO Max](https://help.hbomax.com/pt-pt/answer/detail/000002542), choose Access in the privacy form and request dated viewing activity by profile. A response may take time. Neither the contents nor the file format are guaranteed.
2. Choose a UTF-8 CSV with a header, commas between fields, up to 5 MiB and 10,000 data rows. Select a single profile from the file. If no profile is given, confirm **Only My History** only if you know every row is yours. Cancel if the file mixes viewers.
3. Review the first five entries and the total for your selection. Only after you confirm does the browser send the selected activity to SeerrNG. The file and profile names stay in your browser. The server may query the metadata provider to identify titles. Ambiguous matches are skipped.
4. Check the result and open **History**. You can stop further batches or reimport a file after an interruption. This preserves existing entries and skips duplicates. Repeat with a fresh file for later activity. No automatic account refresh is enabled.

For Prime Video, an example header is `Title,Playback Start Datetime (UTC),Seconds Viewed,Profile ID`. For HBO Max, SeerrNG accepts `Profile,Title,Date,Season,Episode` or `Perfil,Título,Data,Temporada,Episódio`. This is a suggested layout for dated HBO Max activity. We have no verified HBO Max export schema. Use the series title and the season and episode numbers for TV. Leave both number fields blank for a movie. Prefer YYYY-MM-DD. Numeric dates with slashes are day first.

Elapsed viewing seconds cannot establish a resume position or completion. This import leaves watched flags, your next episode, statistics and streaming preferences unchanged. The provider links and parsers have yet to be verified against a subscriber's Portuguese files.

### Optional external clients

In **Profile → Settings → Client Tokens**, choose **Playback Events Only**. Use one token per source and viewer. Keep it private and revoke it there if needed. The scope lasts up to 90 days. The account must sign in again to issue a replacement. Configuring subscriptions only changes availability labels.

Choose a [history source](../../integrations/streaming-history/providers.md) and follow [the runner instructions](../../integrations/streaming-history/README.md). Netflix and Prime Video have experimental readers for visible account history and supplied CSV exports. Disney+ and Apple TV shelf observations can supply only resume progress. The [optional browser companion](../../integrations/browser-playback/README.md) can report the end of playback observed in that browser. It cannot observe your TV. No provider has been tested with a live account. There is no Home Assistant dependency.

## Plex preview and real connections

Open the gear in **My Tracking** and choose **Sync From Plex**. The isolated preview uses sample activity only. Add Only Murders in the Building, Interstellar or Bad Monkey to try it. The other example titles have no simulated plays. A second pull should import zero unchanged records. The preview flag only takes effect on an explicitly loopback-bound server for local user 1 without a linked Plex identity or configured Plex machine ID.

The real adapter is experimental and tested with fixtures. On a separate normal instance, configure Plex and a library scan, link the viewer and use **Sync From Plex**. Enable polling in My Tracking settings if desired. Intervals are manual only, 1, 6, 12 or 24 hours. The existing Plex Watchlist timer checks which users are due. A failure retries after five minutes, doubling up to six hours. Manual sync does not require polling. Reconnect a revoked account through existing Plex settings.

The pull uses the signed-in account, checks the server identity and reads scanned tracked titles only. Select TMDB episode order for a TV library. Unknown orders, inaccessible libraries, conflicting IDs and missing rating keys are skipped. Current watched flags, the latest known play date and available resume offsets are imported. A flag without a date updates state only. The adapter favors a watched flag when Plex also reports a partial replay. No full household history, remote unwatch, outbound write or webhook is enabled. No Plex Pass feature is required by the code. Live free-account behavior remains unverified.

## API for clients

See `/api-docs` and [the OpenAPI contract](../../seerr-api.yml). All routes use the existing authentication middleware. Prefer a signed-in session. Never distribute an administrator key. Times are ISO instants with offsets, playback values are integer seconds, and calendar days are date-only.

| Method and path under /api/v1 | Use |
| --- | --- |
| POST /watchlist | Send mediaType and tmdbId. The existing star and unstar API remains authoritative. |
| GET /tracking | Read the dashboard, recent history, offers, statistics, next episodes, preferences and upcoming dates. |
| GET /tracking/{mediaType}/{tmdbId} | Read one accessible movie or TV series, including its episodes, offers, local date, time zone, total plays and recent history. Use `movie` or `tv`. This read does not create records. |
| GET /tracking/history | Read up to 100 dated plays in insertion order, newest first. Pass the returned next value as before until null. Protected viewers still require fresh rating evidence. |
| GET or POST /tracking/browser/{provider} | Administrator browser session on the configured HTTPS host. Read status or manage a profile and schedule for prime or hbo. See [connection details](../streaming-accounts.md). |
| POST /tracking/import | Signed-in browser only. Supply the CSRF token and X-Tracking-User-Id matching the current session. Send provider `prime` or `hbo` and 1–10 dated records. Inspect recorded, unchanged, unmatched and conflicts. |
| POST /tracking/events | Send a single observation using a dedicated playback client token. See the [event contract](../streaming-provider-research.md#external-event-api). |
| GET /tracking/activity | Read up to 100 accessible streaming activity records per page. Pass next as before until null. Retry a failed page before advancing. |
| PUT /tracking/state | Update an accessible movie or series, a season, or an episode. Watchlist membership is independent. For a rewatch set rewatch to true and use one UUID requestId per play, retained on retries. |
| PUT /tracking/settings | Send timeZone and/or plexIntervalHours. Zero disables polling. |
| POST /tracking/plex | Request a pull. Inspect imported, skipped and fixture. A concurrent sync returns 409. |

To mark the second episode watched, send this JSON to the state endpoint.

```json
{"mediaType":"tv","tmdbId":107113,"season":1,"episode":2,"status":"watched"}
```

Manual actions in the web app omit `positionSeconds`, `durationSeconds` and `occurredAt`. The API retains these fields for existing clients and integrations with playback data. For a full season omit `episode`. For a movie, rating or favourite omit both `season` and `episode`. Invalid, foreign or unavailable selections fail without changing history.

## Sources and attribution

This fork implements a user-requested feature. No separate upstream ticket was used. The existing SeerrNG watchlist, permission rules, metadata clients, scheduler and visual components retain their original attribution. See [provider research](../streaming-provider-research.md), [feature comparison](../feature-comparison.md), [NOTICE](../../NOTICE.md) and [the source ledger](../../UPSTREAM_ATTRIBUTION.md).
