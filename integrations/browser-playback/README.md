# SeerrNG Browser Playback

Experimental Manifest V3 extension for a dedicated desktop Chromium profile.
One profile sends to one viewer. It observes playback only in this browser.
It cannot recover account history or see an iPhone, Apple TV or another device.
**No live streaming provider has been verified.** Use only where the service permits it.

## Install

1. Run SeerrNG with a trusted HTTPS certificate and the playback event endpoint.
   From the repository root with Node 24, replace the example origin and select
   only the sites you want to enable.

   ```sh
   node integrations/browser-playback/build.mjs https://watch.example.test:15061 netflix,disney,prime,apple
   ```

2. Open the browser's Extensions page. Enable developer mode and **Load unpacked**
   from `artifacts/browser-playback`. Keep that directory private. Rebuilding
   replaces this local bundle. Reload the extension after rebuilding.
3. Sign in to SeerrNG as the intended viewer. Create a separate client token
   with the single `playback` scope. The session-authenticated endpoint
   `POST /api/v1/auth/client-tokens` accepts
   `{"name":"Laptop browser","scopes":["playback"],"days":30}`.
   Use the normal CSRF header when enabled. Never use an administrator API key.
4. In **Extension options**, verify the server and sites, paste the token
   and choose **Enable Playback Sync**. Reload existing streaming tabs.
   Use a separate browser profile for each viewer. Changing streaming profiles
   does not switch SeerrNG users.

Reopen options to see the last delivery result. A saved token is checked on
its first event. A 401 or 403 calls for checking token scope, expiry and
permissions. A 422 indicates a rejected match. Choose **Disconnect** to forget
the local token and revoke it under SeerrNG client tokens to invalidate it.
Reload any open streaming tabs after disconnecting.

## Matching

The selected hosts are `www.netflix.com`, `www.disneyplus.com`,
`www.primevideo.com` and `tv.apple.com`. Detection uses a small set of possible
player paths and public JSON-LD, browser Media Session titles and page titles.
A movie needs a title and year. A TV episode needs a series and positive season
and episode numbers, such as `Harbor S01E03`. Ambiguous or missing metadata
is skipped unless you explicitly map the exact page.

For a private mapping file, put the following shape in a file outside source
control and pass its filename as the last build argument. Use a unique player
path for each movie or episode in TMDB order. Paths exclude queries and
fragments. Never map a shared player URL. Mappings override automatic metadata.

```json
{
  "https://www.netflix.com/watch/123": { "mediaType": "movie", "tmdbId": 157336 },
  "https://www.disneyplus.com/play/example": { "mediaType": "tv", "tvdbId": 123, "season": 1, "episode": 2 }
}
```

Only standard top-level video events are observed. A player must start in a
visible document, measure at least 240 pixels wide and have a finite duration
of five minutes to seven days. After ten seconds of playback, progress is sent
at most once every 30 seconds, plus pauses and explicit endings at or beyond
95%. Ads, previews and changing episode paths can still cause misidentification.
Frames, live streams, inaccessible players and short episodes can be missed.

## Privacy and verification

The extension uses browser-local storage restricted to trusted extension
contexts. It stores a revocable token on disk in your browser profile. It does
not sync the token or write it to the manifest. The service worker checks the
sender and sends only the event, timing, media identity, provider and random
session ID to `POST /api/v1/tracking/events` over HTTPS with `X-Api-Key`.
It omits cookies, referrers and page URLs and refuses redirects. It never
reads streaming credentials, private APIs or video content. Transient failures
get at most two retries with the same event. There is no offline queue.

```sh
node --test integrations/browser-playback/playback.test.mjs
node integrations/browser-playback/smoke.mjs
```

The build and fixture tests have no external dependencies. The optional smoke
test uses the repository's Playwright installation, a disposable Chromium
profile and the example bundle above. Set `CHROMIUM_PATH` to an installed
Chrome for Testing executable if needed. It intercepts a synthetic player
document, plays a silent audio fixture in a video element and stubs the
worker's fetch. No provider account is used. It captures the extension's
native options controls at 320, 390, 768 and 1440 pixels under
`artifacts/browser-playback-checks` in initial, invalid, enabled and reset
states. This new browser-owned options page has no prior app baseline. It
adds no CSS, markup or controls to SeerrNG or the streaming sites.
