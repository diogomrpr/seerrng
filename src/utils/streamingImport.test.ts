import { describe, expect, it } from 'vitest';
import {
  HistoryFormatError,
  inspectHistory,
  parseHistory,
} from './streamingImport';

// Same Prime fixture as integrations/streaming-history/exports.test.mjs.
// The browser result must omit the profile and unrelated account columns.
const prime = [
  'Title,Playback Start Datetime (UTC),Seconds Viewed,Material Type Description,Is Autoplay,Profile ID,Content Type,Device',
  'O Dia-Vento - Temporada 2,2025-01-03T11:23:15Z,75,Full,No,123,Episode,Phone',
  'Dawn-Another Show Season 1,2025-01-03 21:46:03,275,Full,No,123,Episode,Phone',
  'Sun-Rise,2025-01-05T13:01:02.113Z,500,Feature,No,123,Movie,Phone',
  'Other,2025-01-03 11:23:25,7,Full,No,456,Movie,TV',
  'Automatic,2025-01-03 11:23:25,20,Feature,Yes,123,Movie,Phone',
  'Channel,2025-01-03 11:23:25,700,Live,No,123,Movie,Phone',
  'Preview,2025-01-03 11:23:25,90,Promo,No,123,Movie,Phone',
].join('\n');

describe('local history import', () => {
  it('refuses colliding normalized viewer labels before offering a preview', () => {
    const csv = 'Profile,Title,Date\nOwner,A,2025-01-03\n"Owner ",B,2025-01-04';
    expect(() => inspectHistory('hbo', csv)).toThrow(HistoryFormatError);
    expect(() => parseHistory('hbo', csv, 'Owner')).toThrow(HistoryFormatError);
  });
  it.each([
    ['76', ''],
    ['', '76'],
  ])('retains a known duration in duplicate records', (a, b) => {
    const rows = [
      'Title,Date Watched,Seconds Viewed',
      'Dawn,2025-01-03,' + a,
      'Dawn,2025-01-03,' + b,
    ];
    expect(
      parseHistory('prime', rows.join('\n'), undefined, true)
    ).toMatchObject({
      records: [{ playedSeconds: 76 }],
      skipped: 1,
    });
  });
  it('uses the viewer day for a date without a time', () => {
    const csv = 'Profile,Title,Date\nOwner,A,2025-01-03\nOwner,B,2025-01-04';
    expect(
      parseHistory('hbo', csv, 'Owner', false, '2025-01-03')
    ).toMatchObject({
      records: [{ observedOn: '2025-01-03' }],
      skipped: 1,
    });
  });
  it('only exposes the available profiles during inspection', () => {
    expect(inspectHistory('prime', prime)).toStrictEqual({
      profiles: ['123', '456'],
      hasProfileColumn: true,
    });
  });
  it('filters other viewers before counting and keeps only dated activity', () => {
    expect(parseHistory('prime', prime, '123')).toStrictEqual({
      records: [
        {
          media: {
            mediaType: 'tv',
            title: 'Vento',
            season: 2,
            episodeTitle: 'O Dia',
          },
          observedAt: '2025-01-03T11:23:15.000Z',
          observedOn: '2025-01-03',
          playedSeconds: 75,
        },
        {
          media: {
            mediaType: 'tv',
            title: 'Another Show',
            season: 1,
            episodeTitle: 'Dawn',
          },
          observedAt: '2025-01-03T21:46:03.000Z',
          observedOn: '2025-01-03',
          playedSeconds: 275,
        },
        {
          media: { mediaType: 'movie', title: 'Sun-Rise' },
          observedAt: '2025-01-05T13:01:02.113Z',
          observedOn: '2025-01-05',
          playedSeconds: 500,
        },
      ],
      skipped: 3,
    });
  });
  it('preserves Portuguese dates, quoted commas, line breaks and escaped quotes', () => {
    const text =
      '\uFEFF"Nome do perfil",Título,Data,Temporada,Episódio,Email\r\n"José","Mar, ""Azul""\r\nSul (2012)",03/04/24,,,private@example.com\r\nJosé,Vento,28 de março de 2024,2,7,private@example.com\r\n';
    expect(parseHistory('hbo', text, 'Jose\u0301')).toStrictEqual({
      records: [
        {
          media: { mediaType: 'movie', title: 'Mar, "Azul" Sul', year: 2012 },
          observedOn: '2024-04-03',
        },
        {
          media: { mediaType: 'tv', title: 'Vento', season: 2, episode: 7 },
          observedOn: '2024-03-28',
        },
      ],
      skipped: 0,
    });
  });
  it('accepts explicit HBO Max input with optional episode coordinates', () => {
    const text = [
      'Profile,Title,Date,Season,Episode',
      'A,Harbor,2024-01-02,1,7',
      'A,Elsewhere,2024-01-02,,',
      'A,Harbor S01E04,2024-01-05,,',
      'A,North: Temporada 1: Episódio 3 - O Primeiro,2024-01-07,,',
      'A,Harbor,2024-01-07,1,',
      'A,Harbor,2024-01-07,,2',
      'A,Harbor,2024-01-07,0,1',
      'A,Harbor,2024-01-07,1,-1',
    ].join('\n');
    expect(parseHistory('hbo', text, 'A')).toStrictEqual({
      records: [
        {
          media: { mediaType: 'tv', title: 'Harbor', season: 1, episode: 7 },
          observedOn: '2024-01-02',
        },
        {
          media: { mediaType: 'movie', title: 'Elsewhere' },
          observedOn: '2024-01-02',
        },
        {
          media: { mediaType: 'tv', title: 'Harbor', season: 1, episode: 4 },
          observedOn: '2024-01-05',
        },
        {
          media: {
            mediaType: 'tv',
            title: 'North',
            season: 1,
            episode: 3,
            episodeTitle: 'O Primeiro',
          },
          observedOn: '2024-01-07',
        },
      ],
      skipped: 4,
    });
  });
  it.each(['Profile Name', 'Nome de perfil', 'ID do perfil', 'ID de perfil'])(
    'recognizes %s and a Portuguese calendar day',
    (column) => {
      const file = `${column},Título,Data de visualização\nA,Filme,"Visto em quarta-feira, 4 de junho de 2025"`;
      expect(inspectHistory('prime', file).profiles).toEqual(['A']);
      expect(parseHistory('prime', file, 'A').records).toEqual([
        {
          media: { mediaType: 'movie', title: 'Filme' },
          observedOn: '2025-06-04',
        },
      ]);
    }
  );

  it('requires explicit selection even with one profile, and does not fall back on a typo', () => {
    const text = 'Profile Name,Title,Date\nAlice,Water,2025-03-01';
    for (const profile of [undefined, '', ' ', 'alice', 'Other']) {
      expect(() => parseHistory('hbo', text, profile, true)).toThrow();
    }
    expect(parseHistory('hbo', text, 'Alice').records).toHaveLength(1);
  });
  it('requires explicit single-viewer confirmation for unlabelled files', () => {
    const text = 'Título,Data\nVento,02/03/24';
    expect(inspectHistory('hbo', text)).toEqual({
      profiles: [],
      hasProfileColumn: false,
    });
    expect(() => parseHistory('hbo', text)).toThrow();
    expect(() => parseHistory('hbo', text, 'Alice', true)).toThrow();
    expect(parseHistory('hbo', text, undefined, true).records).toHaveLength(1);
  });
  it('converts only absolute moments, retaining distinct sessions and just the date for a local clock', () => {
    const text = [
      'Date Watched,Title,Profile Name',
      '2025-08-11T00:55:00+02:00,Fair,A',
      '2025-08-10T22:55:00Z,Fair,A',
      '2025-08-10T23:05:00Z,Fair,A',
      '2025-08-11 13:32,Plain,A',
    ].join('\n');
    expect(parseHistory('prime', text, 'A')).toStrictEqual({
      records: [
        {
          media: { mediaType: 'movie', title: 'Fair' },
          observedOn: '2025-08-10',
          observedAt: '2025-08-10T22:55:00.000Z',
        },
        {
          media: { mediaType: 'movie', title: 'Fair' },
          observedOn: '2025-08-10',
          observedAt: '2025-08-10T23:05:00.000Z',
        },
        {
          media: { mediaType: 'movie', title: 'Plain' },
          observedOn: '2025-08-11',
        },
      ],
      skipped: 1,
    });
  });
  it('rejects conflicting durations without disclosing any account data', () => {
    const text =
      'Title,Date Watched,Seconds Viewed\nPrivate,2025-01-02,5\nPrivate,2025-01-02,15';
    expect(() => parseHistory('prime', text, undefined, true)).toThrow(
      HistoryFormatError
    );
  });
  it('skips inaccurate dates, inappropriate labels, invalid viewing times and future observations', () => {
    const text = [
      'Title,Date Watched,Seconds Viewed',
      'Private,31/02/2024,12',
      'Private,2024-01-01T24:00:00Z,12',
      'Private,2024-01-01T09:00:00+35:00,12',
      'Private,2999-01-01,12',
      'Private,2024-01-01,0',
      'Private,2024-01-01,604801',
      'Preview: Test,2024-01-01,12',
      'https://example.test/a,2024-01-01,12',
      'A@example.test,2024-01-01,12',
      'Only,2024-02-29,3',
    ].join('\n');
    expect(parseHistory('prime', text, undefined, true)).toStrictEqual({
      records: [
        {
          media: { mediaType: 'movie', title: 'Only' },
          observedOn: '2024-02-29',
          playedSeconds: 3,
        },
      ],
      skipped: 9,
    });
  });
  it.each([
    '',
    'Title,Date',
    'Title,Title\nA,B',
    'Title,Título,Date\nA,B,2024-01-01',
    'Title,,Date\nA,B,2024-01-01',
    'Title,Date\nA,B,C',
    'Title,Date\nA',
    'Title,Date\n"unclosed',
    'Title,Date\na"b,2024-01-01',
    'Title,Date\n"a"suffix,2024-01-01',
    'Title,Date\nA\0B,2024-01-01',
    'Title,Date\nA\uFFFDB,2024-01-01',
    'Title,Date,Viewer Identity\nA,2024-01-01,Foo',
    'Title,Date,Profile,Perfil\nA,2024-01-01,A,B',
    'Title,Date,Profile\nA,2024-01-01,Foo\nB,2024-01-02, ',
    'Title,Date,Profile\nA,2024-01-01,',
  ])('refuses malformed or ambiguous CSV #%#', (text) => {
    expect(() => inspectHistory('hbo', text)).toThrow();
    expect(() => parseHistory('hbo', text, 'Foo', true)).toThrow();
  });
  it('enforces the actual UTF-8 byte limit and a 10,000-record data limit', () => {
    const header = 'Title,Date\n';
    const rows = 'Film,2024-01-02\n'.repeat(10_000);
    expect(inspectHistory('hbo', header + rows)).toEqual({
      profiles: [],
      hasProfileColumn: false,
    });
    expect(() =>
      inspectHistory('hbo', header + rows + 'Extra,2024-01-01')
    ).toThrow();
    expect(() =>
      inspectHistory(
        'hbo',
        header + 'é'.repeat(3 * 1024 * 1024) + ',2024-01-01'
      )
    ).toThrow();
  });
});
