import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCsv, readExport } from './exports.mjs';

const personal = { singleProfile: true };
const netflix = (text, cfg = personal) => readExport('netflix', text, cfg);
const prime = (text, cfg = personal) => readExport('prime', text, cfg);

test('CSV preserves UTF-8 BOM data, CRLF, escaped quotes, quoted breaks and trailing empty cells', () => {
  assert.deepEqual(
    parseCsv(
      '\uFEFF"First",Second,Third\r\n"hello, ""World""","line\r\nbreak",\r\n\r\nA,B,C'
    ),
    [
      ['First', 'Second', 'Third'],
      ['hello, "World"', 'line\r\nbreak', ''],
      ['A', 'B', 'C'],
    ]
  );
});
test('CSV errors fail closed without quoting raw data', () => {
  for (const sample of [
    '',
    'Name,,Date',
    'Date,date',
    'A,B\nX',
    'A,B\n1,2,3',
    'A\n"unclosed',
    'A\nawk"ward',
    'A\n"raw"suffix',
    'A\nB\0C',
  ]) {
    assert.throws(() => parseCsv(sample), /^Error: Review the CSV format/);
  }
  assert.throws(() =>
    netflix('Title,Date,Start Time\nFilm,2024-01-02,2024-01-03')
  );
  assert.throws(() => prime('Title,Date\nFilm,2024-01-01'));
  assert.throws(() => readExport('apple', 'Title,Date\nFilm,2024-01-01'));
});
test('Netflix single profile exports require explicit opt-in and preserve dates without guessing completion', () => {
  const text =
    'Title,Date\n"Sea, Land",03/04/24\n"List: Season 1: ""Morning""",18/02/24\nPreview: New,18/02/24\nYesterday,31/02/24';
  assert.throws(() => readExport('netflix', text, {}));
  assert.deepEqual(netflix(text), [
    {
      title: 'List',
      mediaType: 'tv',
      season: 1,
      episodeTitle: 'Morning',
      observedOn: '2024-02-18',
    },
  ]);
  assert.deepEqual(netflix(text, { ...personal, dateOrder: 'DMY' })[0], {
    title: 'Sea, Land',
    observedOn: '2024-04-03',
  });
  assert.deepEqual(netflix('Título,Data\n"Filme\nDois",19/06/2023'), [
    { title: 'Filme Dois', observedOn: '2023-06-19' },
  ]);
});
test('Netflix ViewingActivity filters profiles, supplemental clips and zero plays, keeps distinct UTC times, never uses bookmarks', () => {
  const text = [
    'Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country',
    'A,2025-02-08 13:06:21,00:04:10,,Road: Season 3: North (Episode 5),,Laptop,01:37:40,,PT',
    'A,2025-02-08 13:08:10,00:00:21,,Road: Season 3: North (Episode 5),,Laptop,01:40:00,,PT',
    'B,2025-02-08 13:06:21,00:04:10,,Other,,,01:37:40,,PT',
    'A,2025-02-08 13:06:21,00:04:10,,Extras,TRAILER,,01:37:40,,PT',
    'A,2025-02-08 13:06:21,00:00:00,,Empty,,,01:37:40,,PT',
  ].join('\n');
  assert.throws(() => netflix(text));
  assert.throws(() => netflix(text, { exportProfile: 'missing' }));
  const result = netflix(text, { exportProfile: 'A' });
  assert.equal(result.length, 2);
  assert.deepEqual(result[0], {
    title: 'Road',
    mediaType: 'tv',
    season: 3,
    episode: 5,
    episodeTitle: 'North',
    observedOn: '2025-02-08',
    observedAt: '2025-02-08T13:06:21.000Z',
    playedSeconds: 250,
  });
  assert.equal(result[1].playedSeconds, 21);
  assert.equal(result[1].observedAt, '2025-02-08T13:08:10.000Z');
});
test('Netflix two-digit US example timestamp and Prime offset are normalized with conservative precision', () => {
  assert.deepEqual(
    netflix(
      'Start Time,Title,Duration,Profile Name\n3/18/2013 23:57,Water,0:11:36,A'
    ),
    [
      {
        title: 'Water',
        observedOn: '2013-03-18',
        observedAt: '2013-03-18T23:57:00.000Z',
        playedSeconds: 696,
      },
    ]
  );
  assert.deepEqual(
    prime(
      'Date Watched,Title\n2025-08-11T00:55:00+02:00,Fair\n2025-08-11 13:32,Plain'
    ),
    [
      {
        title: 'Fair',
        observedOn: '2025-08-10',
        observedAt: '2025-08-10T22:55:00.000Z',
      },
      { title: 'Plain', observedOn: '2025-08-11' },
    ]
  );
});
test('Prime Video material and autoplay filtering, episode-first titles, explicit movie, profile isolation', () => {
  const text = [
    'Title,Playback Start Datetime (UTC),Seconds Viewed,Material Type Description,Is Autoplay,Profile ID,Content Type',
    'O Dia-Vento - Temporada 2,2025-01-03T11:23:15Z,75,Full,No,123,Episode',
    'Dawn-Another Show Season 1,2025-01-03 21:46:03,275,Full,No,123,Episode',
    'Sun-Rise,2025-01-05T13:01:02.113Z,500,Feature,No,123,Movie',
    'Other,2025-01-03 11:23:25,7,Full,No,456,Movie',
    'Automatic,2025-01-03 11:23:25,20,Feature,Yes,123,Movie',
    'Channel,2025-01-03 11:23:25,700,Live,No,123,Movie',
    'Preview,2025-01-03 11:23:25,90,Promo,No,123,Movie',
  ].join('\n');
  assert.throws(() => prime(text));
  const result = prime(text, { exportProfile: '123' });
  assert.deepEqual(result, [
    {
      title: 'Vento',
      mediaType: 'tv',
      season: 2,
      episodeTitle: 'O Dia',
      observedAt: '2025-01-03T11:23:15.000Z',
      observedOn: '2025-01-03',
      playedSeconds: 75,
    },
    {
      title: 'Another Show',
      mediaType: 'tv',
      season: 1,
      episodeTitle: 'Dawn',
      observedAt: '2025-01-03T21:46:03.000Z',
      observedOn: '2025-01-03',
      playedSeconds: 275,
    },
    {
      title: 'Sun-Rise',
      mediaType: 'movie',
      observedAt: '2025-01-05T13:01:02.113Z',
      observedOn: '2025-01-05',
      playedSeconds: 500,
    },
  ]);
});
test('the runner may bind unlabelled personal files to a named ledger only by explicit opt-in', () => {
  const text = 'Title,Date\nOne,2025-11-18';
  const cfg = { exportProfile: 'Alice', singleProfile: true };
  assert.deepEqual(netflix(text, cfg), [
    { title: 'One', observedOn: '2025-11-18' },
  ]);
  assert.throws(() => netflix(text, { exportProfile: 'Alice' }));
  assert.throws(() =>
    netflix('Title,Date,Viewer Identity\nOne,2025-11-18,A', cfg)
  );
  assert.throws(() => netflix('Title,Date,Profile\nOne,2025-11-18,Bob', cfg));
  assert.throws(() => netflix('Title,Date,Profile\nOne,2025-11-18,', cfg));
});
test('rejects empty or conflicting exports and filters improper durations', () => {
  assert.throws(() => prime('Title,Date Watched'));
  assert.throws(() =>
    prime(
      'Title,Date Watched,Seconds Viewed\nFirst,2026-01-02,5\nFirst,2026-01-02,15'
    )
  );
  assert.deepEqual(
    prime(
      'Title,Date Watched,Seconds Viewed\nFirst,2026-01-02,-1\nSecond,2026-01-03,604801'
    ),
    []
  );
});
