# Streaming history runner

This experimental client imports private CSV exports or reads visible account pages. Both modes can run on a different machine from SeerrNG. Use separate configurations for each viewer, service and input mode.

**Verification status** — Fixture tests only. A synthetic CSV was delivered through the authenticated route into the test database. Live provider accounts and profile selectors remain unverified. Use only with your own profiles where the service permits automated reads. Provider session expiry, layout changes, region restrictions and missing labels can stop a sync.

| Provider | Fixed browser destination | Evidence from browser |
| --- | --- | --- |
| `netflix` | [Viewing activity](https://www.netflix.com/viewingactivity) | Dated history |
| `prime` | [Watch history](https://www.primevideo.com/settings/watch-history) | Dated history |
| `disney` | [Home](https://www.disneyplus.com/home) | Visible Continue Watching progress |
| `apple` | [Apple TV](https://tv.apple.com/pt) | Visible Continue Watching progress |

In browser mode, a history date records activity for that day. A shelf reading records when the runner observed a resume position or percentage. Neither proves completion or supplies an exact viewing time. Missing entries never undo watched status. Only rows loaded by the configured page reader are available, so initial history can be incomplete. See [provider options](providers.md) for parsing, mappings and limits.

## Set up one viewer and one service

From the repository root on macOS or Linux, install the project's dependencies with Node 24 and pnpm. Use a private folder outside any checkout, cloud sync, shared volume or web root.

```sh
pnpm install --frozen-lockfile
umask 077
dir="$HOME/.config/seerrng-history/netflix"
mkdir -p "$dir"
chmod 700 "$dir"
config="$dir/config.json"
runner=integrations/streaming-history/runner.mjs
```

- `seerrngUrl` is the HTTPS origin, optionally including a port. Use a trusted certificate. For a private CA, set `export NODE_EXTRA_CA_CERTS="/absolute/path/to/ca.pem"` before launching Node. Never disable TLS verification.
- Save the chosen JSON as `$config` with mode 600. Replace example values. Relative paths resolve from the config file. Omit `tokenFile` for the first connection and dry run.
- Choose one input mode. Keep `stateDir` private, separate from the input, and initially empty.

### Option A — import CSV files

This mode works without a browser or graphical session. It checks files you supply. It cannot request new exports or refresh a provider account. A schedule imports updates when another file arrives.

```sh
mkdir -m 700 "$dir/exports"
```

```json
{
  "provider": "netflix",
  "seerrngUrl": "https://watch.example.test:15061",
  "stateDir": "state",
  "exportDir": "exports",
  "exportProfile": "My profile",
  "intervalMinutes": 60,
  "dateOrder": "DMY"
}
```

Use sibling directories `exportDir` and `stateDir` under the same owner-only folder. Supply only UTF-8 CSV files you trust. Before moving a completed file into `exportDir`, set its permissions to 600. Use an atomic rename on the same filesystem to avoid partial reads. A cycle reads up to 16 regular `.csv` files, 8 MiB each, 16 MiB combined, with at most 100,000 parsed events. Split larger exports into batches retaining the header. Leave files in place until the reported `deferred` count reaches zero. The runner never deletes or moves them. Links, unsafe permissions and malformed input can block the whole batch.

For Netflix and Prime Video, try the built-in parsers first. Set `exportProfile` to the exact profile name or ID used by the export. For a profile-free file, add `"singleProfile": true` only after verifying that all rows belong to one person. Keep `exportProfile` as a stable viewer label and use a separate state directory when changing this setting.

For other layouts, add a `columns` object mapping fields to exact, distinct CSV header names. For example, an export with a viewer column, a title and an ISO date can use the following mapping.

```json
{
  "columns": {
    "profile": "Viewer",
    "title": "Title",
    "date": "Date"
  }
}
```

Custom dates use `YYYY-MM-DD` or ISO timestamps with an explicit timezone. Other column keys include `year`, `mediaType` (`movie` or `tv`), `season`, `episode`, `episodeTitle`, `playedSeconds` and `completed`. A mapped completion requires an explicit `true` and a timestamp. Map this column only when its source records genuine completion. A playback duration alone never counts as completion. Custom mappings do not imply that a service offers a compatible export.

```sh
chmod 600 "$config"
node "$runner" --config "$config" --connect
node "$runner" --config "$config" --dry-run
```

File-mode connection binds local settings without reading CSVs, opening a browser or contacting SeerrNG. Dry run checks parsing and prints candidate counts. Continue to **Pair and run** below.

### Option B — read visible account pages

Use a desktop with an active graphical session. A check can see activity from another device only if it appears on the account page.

```sh
pnpm exec playwright install chromium
```

Save the following as `$config` with mode 600. Replace the server origin, placeholder selector and viewer name.

```json
{
  "provider": "netflix",
  "seerrngUrl": "https://watch.example.test:15061",
  "stateDir": "state",
  "profileSelector": "[data-example='active-profile-name']",
  "expectedProfile": "My profile",
  "intervalMinutes": 60,
  "dateOrder": "DMY"
}
```

- `profileSelector` must select exactly one **visible active profile** label on that page, including after a reload without opening menus. Its trimmed, case-sensitive text must equal `expectedProfile`. Use a CSS selector for the active label, never a selector that finds a particular name in the list of profiles. If only an avatar is visible or names are ambiguous, leave synchronization disabled.
- Use an empty, dedicated `stateDir` for each combination of provider, account, profile and SeerrNG user. Chromium stores its signed-in session there. Keep it private and never point the runner at your normal browser profile.
- Optional `dateOrder` is `DMY` or `MDY` for ambiguous dates. Optional `selectors` and `mappings` are described in [provider options](providers.md). Only use trusted local settings.

```sh
chmod 600 "$config"
node "$runner" --config "$config" --connect
node "$runner" --config "$config" --dry-run
```

Sign in **inside Chromium** and manually select the intended profile. Complete any normal verification there, then press Enter in the terminal. The runner reloads the provider page and checks the active profile. It never requests provider credentials, exports cookies or automates login. Dry run prints counts of observations and valid candidates. It does not contact SeerrNG, change the checkpoint or validate server-side title matches. Browser session data can still change.

## Pair and run

In SeerrNG, open **Profile → Settings → Client Tokens** (`/profile/settings/client-tokens`) as the intended viewer. Create a dedicated **Playback Events Only** token. Save the single token line in `$dir/playback.key` with an owner-only editor or a secret-file mount. Keep it out of command arguments, configuration JSON, logs and Git. Add `"tokenFile": "playback.key"` to the configuration.

```sh
chmod 600 "$dir/playback.key"
node "$runner" --config "$config" --connect
node "$runner" --config "$config" --once
```

Connection pairs a fingerprint of that token locally. Only a sync sends events. Confirm the results in your library before enabling automatic checks.

```sh
node "$runner" --config "$config"
```

With no mode flag the process runs immediately, then waits `intervalMinutes` after each successful cycle (15–1440, default 60). Browser mode opens a visible Chromium window per cycle and closes it afterwards. Stop with Ctrl+C. For an existing desktop scheduler, use `--once` instead and prevent overlap. File mode can run without a display. Each invocation loads the config once. Keep the dedicated browser untouched while a check runs.

## Optional container for CSV checks

The server image already includes Node 24 and Zod. Run the file reader as a
separate unprivileged process with the same locally built image, including on
ARM64. Set `SEERRNG_IMAGE` to that image. Set `dir` to your private directory
with the JSON and its two subdirectories as above. Make sure the configured
HTTPS origin resolves and its certificate is trusted from inside the container.
For a private CA, mount the public CA certificate and configure
`NODE_EXTRA_CA_CERTS`. Never mount the main SeerrNG data volume or server keys.

```sh
docker run --rm --init --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --user "$(id -u):$(id -g)" --entrypoint node \
  --mount "type=bind,src=$PWD/integrations/streaming-history,dst=/app/history,readonly" \
  --mount "type=bind,src=$dir,dst=/private-history" \
  "$SEERRNG_IMAGE" /app/history/runner.mjs --config /private-history/config.json --dry-run
```

Pair and start as above by changing the mode flag. Use a non-root UID that
owns the files inside the container. Host file sharing can translate ownership
and permissions. Check them before enabling writes. Browser mode still requires
a separate interactive desktop. This container example has not been run on
the target Mac mini.

## Safety and recovery

- A result with `status: "no-evidence"` means no usable records were found. Check the source, selected viewer, page layout or [CSV format](exports.md) before relying on synchronization. Empty reads never clear your library.
- Browser mode checks the account page and active label before and after each read. A changed or unverifiable profile blocks the batch. Sign in again with `--connect` after expiry. Use a fresh directory for a different viewer or destination.
- Only validated title or media identifiers, episode details, dates or progress, provider and opaque event identity go to `POST /api/v1/tracking/events` over HTTPS. Redirects fail closed. Counts omit titles, usernames, URLs and credentials. The local checkpoint can contain one pending event with title and progress. Protect it like the browser profile.
- Up to 50 events are sent per cycle, oldest first, with an interrupted delivery retried first. Browser mode remembers up to 10,000 fingerprints and only the last position per shelf item, sending position changes to the server. An undated shelf cannot rewind a newer resume point. File mode archives up to one million fingerprints and stops if the archive fills. Deferred rows must still appear on a later read. Counts for `unchanged`, `conflicts` and `unmatched` correspond to HTTP 200, 409 and 422. Correct ambiguous titles through mappings. An unchanged rejected observation is skipped on future runs.
- File mode uses an exclusive `reading.lock` in the state directory. After an abrupt shutdown, check that no runner is using that configuration before removing a stale lock. Leave the other state files in place.
- Automatic mode retries transient failures with jittered exponential backoff from about 30 seconds to 15 minutes. A SeerrNG retry hint can extend this to one hour. One-shot commands return a nonzero exit code on failure. Authentication, profile and configuration errors stop the process.
- Renew a scoped token before expiry by updating its private file and repeating `--connect`. A pending event is bound to the original key. If that key is permanently lost, keep the old directory private and start a fresh directory with a new token. Previously visible activity may be rediscovered, but missing pending entries cannot be recovered automatically. Revoke unused tokens in SeerrNG and sign out of unused provider sessions.

Run the offline tests with `node --test integrations/streaming-history/runner.test.mjs`. They use synthetic accounts, a simulated browser, a mock HTTP receiver and a real CSV dry run through the command line.
