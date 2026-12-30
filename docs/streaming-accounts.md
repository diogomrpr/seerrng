# Prime Video and HBO Max account sync

Experimental on the local personal fork. The adapters and the login flow have been exercised with synthetic data. Portuguese subscriber accounts and the OrbStack deployment still need testing. The last published tracking release does not contain these adapters.

## What connects

Open **My Tracking → Settings → Streaming History** at `/tracking#streaming` on a trusted HTTPS installation. The personal account controls are restricted to administrators in this experimental build. Choosing a streaming subscription for availability does not grant account access.

1. Choose **Prime Video** or **HBO Max** and **Connect Account**. A fresh browser opens on the server for this one sign-in. Check the service address, sign in directly and complete any provider challenges yourself. The remote screen carries what you type through your server. Only use a server and network you trust. Never paste passwords or session data into chat or a configuration file.
2. Select your profile on the service and click **Check Profile**. The server verifies the active ID and name through the provider API. Check the displayed name. For HBO Max you can also specify up to ten exact series names, one per line. Those names are sent to HBO Max for catalogue searches. SeerrNG does not send your whole watchlist.
3. Choose manual updates or an interval of 1, 6, 12 or 24 hours. **Confirm and Sync** closes the login display and starts the first API read. Each returned observation goes through media matching and your existing access restrictions. A successful empty response is possible.
4. **Sync Now** refreshes immediately. Change the frequency and save it to reschedule. **Reconnect** starts a fresh sign-in and lets you change profile or HBO Max titles. Enter all desired titles again. An expired login or changed profile pauses the schedule. **Disconnect** deletes this link, including the saved session and schedule. Imported activity remains. To invalidate the original session at the provider, use its account security settings.

No permanent browser, extension, separate reader, Trakt account, Home Assistant or playback client token is needed. The internal APIs may change or refuse access. The service decides how long a session lasts. The HTTP client accepts ordinary cookie renewals after a successful pull. There is no guaranteed permanent login, password storage, automated MFA, DRM access or fallback to reading pages.

## What to expect

| Service | API observations | Limits |
| --- | --- | --- |
| Prime Video | Active profile on the European Prime Video site, dated history, optional current progress and title metadata. Only the newest identified play can receive the current percentage. 1–99% supplies resume progress. Explicit 100% supplies a completion. Unknown progress leaves a dated activity only. | Five pages and 150 recent entries per read. Title IDs alone may require a catalogue request. No stream or licence is requested. The observed time identifies a play, not its exact end time. The account may expose fewer entries or reject a request. |
| HBO Max | Series identified on Continue Watching plus optional exact names. The API reader checks episode lists across seasons and uses only explicit completed flags. An undated flag can advance the next episode. | No dated archive, film history, resume time or rewatch count. A missing episode never undoes a manual mark. No completed episodes can be inferred from a shelf entry disappearing. Other series may be missing. |

These are overlapping reads with idempotent local writes. Account history could include other devices when the service reports them for your selected profile. Test this before relying on it. Use [file import](using-seerr/personal-tracking.md#prime-video-and-hbo-max-files) for older dated entries. Existing external clients remain optional for previous installations.

## Single-container setup for maintainers

The default image has no embedded Chromium. The opt-in Docker build adds Chromium, a private display and the launcher to the same SeerrNG container. Existing API connections can sync without Chromium when the HTTPS origin and encryption key remain configured. A new connection or reconnection needs the optional browser. Do not mount another process's running SQLite configuration. Start with a separate test volume and trusted built-in TLS. Make no changes to other services.

The launcher requires Linux ARM64 or x86-64, user namespaces, Landlock ABI 6 or later, a non-root account, no capabilities, no new privileges and the restricted seccomp additions below. A host policy that denies one of these features will block interactive login. Keep isolation enabled. Do not use privileged mode, a host network or an unconfined profile.

From the fork root, generate a separate profile from the [pinned Moby default](https://github.com/moby/profiles/blob/8c7b0d245fcc96dcb12ded02e1c2a976933cda90/seccomp/default.json). The helper checks the SHA-256 digest and writes a new file to standard output. Review it before use. Its only added allowances are a namespace mask for clone, two flag combinations for unshare and chroot. These rules apply to the entire opt-in container. The launcher drops capabilities before starting the private display, loopback relay and browser, then confines each with separate filesystem and network rules.

```sh
mkdir -p artifacts/streaming
curl --fail --silent --show-error \
  https://raw.githubusercontent.com/moby/profiles/8c7b0d245fcc96dcb12ded02e1c2a976933cda90/seccomp/default.json \
  --output artifacts/streaming/moby-default.json
node deploy/prepare-streaming-seccomp.mjs artifacts/streaming/moby-default.json > artifacts/streaming/login.json
```

For a test Compose project rooted at the checkout, merge these options into its SeerrNG service. Set the example origin to the exact HTTPS address used to open the app, including a non-default port and no trailing slash. Use the existing trusted certificate and built-in HTTPS listener for that host. WebSocket upgrades must reach that same listener. Do not expose a VNC port.

```yaml
services:
  seerrng:
    build:
      context: .
      args:
        STREAMING_BROWSER: 'true'
    init: true
    cap_drop: [ALL]
    security_opt:
      - no-new-privileges:true
      - seccomp=./artifacts/streaming/login.json
    tmpfs:
      - /tmp:rw,nosuid,nodev,size=512m,mode=1777
    shm_size: 256m
    environment:
      SEERR_STREAMING_ORIGIN: https://seerr.example.test:15061
```

Keep `/app/config` persistent. The default 32-byte encryption key is generated in `config/.streaming/browser.key` for the first link. Protect that directory with mode 0700 and the file with mode 0600. For a separately provisioned key, set `SEERR_STREAMING_KEY_FILE` to an absolute, private file owned by the application user with 32 raw bytes. Do not store keys in the repository or alongside database exports. Back up the key separately. Losing the key requires restoring it or disconnecting all affected links and pairing again.

## Verification before a release

- Verify Linux namespace support and the restricted image on the target engine with a disposable volume. Confirm the login window closes on cancellation, disconnect, ten-minute timeout and restart. Check that the ordinary deployment still starts without the feature.
- Test one account and one provider at a time. Compare known entries with the selected profile, including a partial Prime play, a watched episode and an unwatched one. Confirm a repeat pull adds no duplicates. Change profile mid-read to verify suspension.
- Play a new episode on a different device, close the sign-in window and wait for the next scheduled check. Verify the new observation on the correct profile. Test ordinary expiry and explicit disconnection. Do not retain provider responses, session data or screenshots of account details.
- A rejected private endpoint, login challenge or changed format is a failed verification. Report the service, operation and sanitized issue code. Do not simulate another device or disable provider protections.

See [architecture](tracking-architecture.md#native-api-connections), [sources and licensing](../deploy/streaming-notices.txt) and the [OpenAPI contract](../seerr-api.yml).
