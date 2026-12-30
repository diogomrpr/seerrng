# What each input can establish

Start with the [runner setup](README.md). Each configuration belongs to one
SeerrNG viewer and one streaming profile. The local history stays in SeerrNG.
No Home Assistant, Trakt or streaming password is required by the server.

| Source | Recover previous activity | Collect subsequent activity |
| --- | --- | --- |
| Netflix | [Profile or account CSV](exports.md) and [visible dated activity](dated.md) | Scheduled reads of the selected profile, new files, or opt-in browser playback |
| Prime Video | [ViewingHistory CSV](exports.md) and [visible watch history](dated.md) | Scheduled history reads, new files, or opt-in browser playback |
| Disney+ | Only a verified personal export with explicit column mapping, if available | Measured resume progress or opt-in browser playback |
| Apple TV | Only a verified personal export with explicit column mapping, if available | Measured resume progress or opt-in browser playback |

This is a capability table for the code tested on fixtures. No provider has
been verified against a live subscriber account. Available profile history can
include viewing on a TV or phone. The [browser playback companion](../browser-playback/README.md)
only observes the browser in which it is installed. It can submit completion
after a genuine player end. A title leaving a shelf has no meaning here.

## Migration from older activity

1. Check that the selected export belongs to the intended viewer. Import a
   small sample with `--dry-run` and inspect the counts. Then use `--once` and
   compare **My Tracking → History** with the source. Keep a backup of the
   server data before bulk imports. Revoking a token prevents future writes,
   and leaves the existing local records intact.
2. Keep the CSV available across cycles until `deferred` reaches zero. The
   daily page import and timestamped export merge by source, title, episode
   and day in the viewer's time zone. Multiple distinct exact times survive.
   `playedSeconds` is elapsed viewing time. It does not establish a bookmark.
3. For Netflix and Prime Video, use a second configuration with a different
   state directory for scheduled account reads. Check the [visible-history
   options](dated.md). A file check cannot request or download a new export.
4. For Disney+ or Apple, review the actual file before assigning custom
   columns. [Apple Data & Privacy](https://support.apple.com/en-euro/102283)
   and [Disney's data request portal](https://privacy.thewaltdisneycompany.com/en/current-privacy-policy/data-subject-rights-portal/)
   are starting points. Availability, scope, profile identity and column names
   are unverified. Never import purchases, watchlists or recommendations as
   history. An Apple TV app export can include other services. Isolate the
   intended service first.

Example for an explicitly selected CSV with header
`Viewer,Name,SeriesSeason,Episode,Started,PlayedSeconds,DidFinish`. This is a
custom mapping example, not an asserted provider format.

```json
{
  "columns": {
    "profile": "Viewer",
    "title": "Name",
    "season": "SeriesSeason",
    "episode": "Episode",
    "date": "Started",
    "playedSeconds": "PlayedSeconds",
    "completed": "DidFinish"
  }
}
```

Only map `completed` if the source explicitly states completion. Accepted
values are lowercase `true` and `false`. A date without a clock stays activity
even with a completion flag. Review rejected rows at the source. Logs report
counts only. A changed mapping produces a different fingerprint.

## Title and episode matching

SeerrNG checks TMDB and TVDB identities, account restrictions, air dates,
season membership and episode labels. Provide the series title, with TMDB
season and episode order. A season plus one unique episode name is also
accepted. A matching original title is allowed. Conflicting IDs, ambiguous
or incomplete searches and unknown air dates cannot create a play.

Optional mappings use the exact title for films, `Series S1E2` for numbered
episodes, or `Series S1 Episode Name` for a named episode. Provide a TMDB
movie or series ID, or a TVDB movie or series ID and TMDB episode coordinates.
For example, this private configuration fragment maps two labels.

```json
{
  "mappings": {
    "Interstellar": { "mediaType": "movie", "tmdbId": 157336 },
    "Bad Monkey S1E2": { "mediaType": "tv", "tmdbId": 130853, "season": 1, "episode": 2 }
  }
}
```

## Continue Watching on Disney+ and Apple TV

The default page readers inspect one visible, identified Continue Watching
section, including headings in English or Portuguese. They accept only
positive elapsed and total times in `M:SS` or `H:MM:SS`, or a measured
percentage from a native progress element or ARIA progress bar between
1 and 99 percent. A percentage never turns into an estimated time. An episode
requires coordinates such as `T2 E3`. A film requires a movie link or an exact
manual mapping. Missing, conflicting, zero and finished positions do nothing.
No observation from these sections can create historical activity, mark an
episode completed or infer prior episodes.

Override CSS selectors only after inspecting the signed-in page. The optional
`selectors` keys are `shelf`, `row`, `title`, `episode`, `position`, `duration`
and `progress`. Scope the shelf to the actual Continue Watching section. Do
not select a list of recommendations or use a percentage without playback
evidence. The active profile must still be independently visible and verified
before and after each read. A changed layout may require reconfiguration.
