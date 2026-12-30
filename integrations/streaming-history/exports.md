# Netflix and Prime Video export formats

Use a fresh provider export to cover older activity that a browser history page
may omit. Each file is a snapshot. Later plays require a later export or a
separate live source. These parsers have been tested with synthetic CSV files.
No real account or Portuguese export has been verified.

## Choosing the file

| Provider | Export | Evidence retained |
| --- | --- | --- |
| Netflix | [Download All](https://help.netflix.com/en/node/101917) on the intended profile's viewing activity page. Use `NetflixViewingHistory.csv` with `Title,Date` or `Título,Data`. | One observation per title or episode and calendar day. |
| Netflix | [Request the account data](https://help.netflix.com/en/node/100624) and extract `CONTENT_INTERACTION/ViewingActivity.csv`. Use the original `Profile Name`, `Title` and `Start Time` columns. | UTC start time and, if present, `Duration` in hours, minutes and seconds. Supplemental video rows are skipped. |
| Prime Video | [Request Amazon data](https://www.amazon.com/hz/privacy-central/data-requests/preview.html) and extract `PrimeVideo.ViewingHistory.csv` with `Title` and `Playback Start Datetime (UTC)`. | UTC start time and integer `Seconds Viewed` when available. Only Full and Feature are accepted when a material description is populated. Explicit autoplay, promotional, trailer and live entries are excluded. |

Keep only the relevant extracted CSV in a private directory. Keep ZIP archives
and unrelated account data out of the import directory. Use UTF-8 comma-delimited
files with a header. Standard quoted cells, doubled quotes, embedded line breaks
and an optional UTF-8 BOM are accepted. Invalid quoting, uneven columns,
duplicate headers, ambiguous profile columns and conflicting playback durations
stop the import. Each file is limited to 100,000 data records before the runner's
own limits.

## One viewer per import

Set `exportProfile` to the exact source profile name or ID. The runner binds its
local state to this value. Matching is case-sensitive. If a file lacks profile
information, first verify independently that every row belongs to this viewer.
Only then add `"singleProfile": true`. A shared Amazon account export without
viewer identifiers may mix household activity. Skip it unless you can isolate
the intended viewer reliably.

For dates such as `03/04/24`, specify `"dateOrder": "DMY"` or `"dateOrder": "MDY"`
based on the **file**, regardless of browser language. Without a choice,
ambiguous numeric dates are skipped. Absolute timestamps are converted to UTC.
Date-only values retain the provider's printed day. A timezone-free clock in
a generic Prime date column contributes only a day. Distinct UTC play times
remain separate. Zero or malformed played durations are skipped.

Netflix season labels and Prime episode-first names are supported when the
series and episode can be distinguished. Ambiguous punctuation, untranslated
formats and unusual episode orders may require a local mapping. Review matches
before syncing. Neither provider parser infers completion, resume position or
runtime from a bookmark, an elapsed duration or the mere presence of a row.

## Evidence and checks

The [Netflix data dictionary walkthrough](https://www.dataquest.io/blog/python-tutorial-analyze-personal-netflix-data/)
explains UTC start times. A [public header example](https://github.com/pandeatharva/NetflixDataAnalysis/blob/main/ViewingActivity.csv)
illustrates Netflix's episode suffix. Prime format references include a
[description of the export fields](https://watchrecap.audioutil.com/prime-video-wrapped)
and [Streamagator's Amazon importer](https://github.com/baohx2000/streamagator/blob/e040250a80303d9042cc9c7b3888431b5729a96d/src/parsers/amazon.ts)
under the MIT license. These references informed the field names and format
checks. The implementation and fixtures are independent.

Run `node --test integrations/streaming-history/exports.test.mjs` from the
repository root. These tests are offline and require only Node 24.
