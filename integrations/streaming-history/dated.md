# Netflix and Prime Video dated activity

These experimental readers use the visible [Netflix Viewing Activity](https://www.netflix.com/viewingactivity)
and [Prime Video Watch History](https://www.primevideo.com/settings/watch-history)
pages in the runner's signed-in Chromium profile. The runner checks the visible
profile name before and after the read. Only use permitted access to your own
account. A date represents activity, with no inference about completion,
duration or the time of day. A missing row never changes local records.

The defaults are **unverified on live accounts**. Six offline Chromium tests use
synthetic history pages. The selectors reference public markup described by
[rocktimsaikia's MIT-licensed extension](https://github.com/rocktimsaikia/netflix-watch-history/blob/604ebb09bcb79f013b8cda35d38ee4e63c41b221/src/content.js)
and the [older Prime Video exporter](https://github.com/caret-collective/watch-history-exporter-for-amazon-prime-video/blob/v2.1.0/watch-history-exporter-for-amazon-prime-video.js)
under the Unlicense. The implementation is independent. It reads visible text
only and never intercepts requests, queries private APIs or opens hidden data.

- Netflix defaults to visible activity rows with title and date columns.
  [Netflix's Portuguese guide](https://help.netflix.com/pt-pt/node/101917)
  describes choosing the profile and using **Mostrar mais**.
- Prime recognizes title links within activity items and dated groups, plus
  episodes already expanded. Missing dates, collapsed lists and multiple
  conflicting titles are skipped. Older or regional layouts may require
  overrides. No history deletion or profile action is performed.
- English and Portuguese season, episode and month labels are accepted.
  Named episodes need an unambiguous series and season. Results preserve the
  displayed calendar day. Set `dateOrder` to `DMY` for day-first dates or
  `MDY` for month-first dates. Without it, ambiguous numeric dates are skipped.
  ISO dates work independently. Relative dates, trailers and previews are skipped.
- Expansion is off by default. Set `selectors.maxExpansions` to 1, 2 or 3 for
  bounded **Show More** clicks on Netflix or scrolling the last Prime row
  into view. Expansion stops if the visible list does not grow. At most 2,000
  observations are considered per snapshot. This may leave older history unread.

Example configuration fragment for a custom page layout with group headings.
Use only selectors for the signed-in history list. The fields other than
`row` are CSS selectors relative to a row. A date can also be found inside
the row's nearest `group` ancestor. Omit overrides to use defaults.

```json
{
  "dateOrder": "DMY",
  "selectors": {
    "row": ".history-entry",
    "title": ".name",
    "group": ".day-group",
    "date": ".date",
    "season": ".season",
    "episode": ".episode",
    "maxExpansions": 0
  }
}
```

Run `node --test integrations/streaming-history/dated.test.mjs` with the
workspace Playwright Chromium installed. Set `CHROMIUM_PATH` to a Chrome for
Testing executable if needed. No real account or internet access is required.
