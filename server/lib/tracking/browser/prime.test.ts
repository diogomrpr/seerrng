import { expect, it } from 'vitest';
import { primeActivity, primeProfile } from './prime';
import { SourceError, type ApiClient } from './source';

const website = 'https://www.primevideo.com';
const catalogue =
  'https://atv-ps-eu.primevideo.com/cdp/catalog/GetPlaybackResources';
const base = website + '/region/eu/api/';
const viewer = { id: 'viewer-1', name: 'João' };
const selected = { ...viewer, isSelected: true };
const stamp = '2025-11-07T01:00:02.321Z';
const time = Date.parse(stamp);
const movie = {
  gti: 'amzn1.dv.gti.film',
  title: { text: 'A &amp; B (2020)', href: 'https://example.invalid' },
  time,
  children: [],
};
const plain = {
  media: { mediaType: 'movie', title: 'A & B', year: 2020 },
  observedAt: stamp,
};
const widget = (content: unknown) => ({
  widgets: [
    { widgetType: 'irrelevant' },
    { widgetType: 'watch-history', content: { content } },
  ],
});
const history = (titles: unknown[], nextToken?: unknown) =>
  widget({ titles: [{ date: '7 de novembro de 2025', titles }], nextToken });
const progress = (percentage: unknown) => ({ progress: { percentage } });

function fixture() {
  const data = {
    catalogue: {} as Record<string, unknown>,
    profiles: [
      {
        profiles: [selected, { id: 'other', isSelected: false, name: 'Outro' }],
      },
    ] as unknown[],
    pages: [history([movie])] as unknown[],
    enrichments: {} as Record<string, unknown>,
    calls: [] as string[],
    headers: [] as (Record<string, string> | undefined)[],
    tokens: [] as unknown[],
    groups: [] as string[][],
    fault: undefined as Error | undefined,
  };
  let index = 0;
  let page = 0;
  const api: ApiClient = {
    get: async (raw, headers) => {
      data.calls.push(raw);
      data.headers.push(headers);
      const url = new URL(raw);
      if (url.origin + url.pathname === catalogue)
        return data.catalogue[url.searchParams.get('asin')!];
      if (raw === base + 'getProfiles')
        return data.profiles[Math.min(index++, data.profiles.length - 1)];
      if (url.origin + url.pathname === base + 'getWatchHistorySettingsPage') {
        if (data.fault) throw data.fault;
        data.tokens.push(JSON.parse(url.searchParams.get('widgetArgs')!));
        return data.pages[page++];
      }
      if (url.origin + url.pathname === base + 'enrichItemMetadata') {
        data.groups.push(JSON.parse(url.searchParams.get('titleIDsToEnrich')!));
        return { enrichments: data.enrichments };
      }
      throw new Error('Unexpected request');
    },
  };
  return { api, data, read: () => primeActivity(api, viewer) };
}

it('reads only the selected account profile and only from the European first-party website', async () => {
  const { api, data } = fixture();
  expect(await primeProfile(api)).toEqual(viewer);
  expect(data.calls).toEqual([base + 'getProfiles']);
  expect(data.headers).toEqual([{ Accept: 'application/json' }]);
});

it('resolves bare history identifiers through catalogue metadata alone, with one lookup per GTI', async () => {
  const { data, read } = fixture();
  const id = 'amzn1.dv.gti.sample';
  data.pages = [
    history([
      { gti: id, time },
      { gti: id, time: time - 2000 },
    ]),
  ];
  data.enrichments[id] = progress(27);
  data.catalogue[id] = {
    catalogMetadata: {
      catalog: { id, entityType: 'Movie', title: 'A & B', releaseYear: 2020 },
    },
  };
  expect(await read()).toEqual([
    { ...plain, progressPercent: 27 },
    { ...plain, observedAt: new Date(time - 2000).toISOString() },
  ]);
  const lookups = data.calls.filter((url) => url.startsWith(catalogue + '?'));
  expect(lookups).toHaveLength(1);
  expect(new URL(lookups[0]).searchParams.getAll('desiredResources')).toEqual([
    'CatalogMetadata',
  ]);
  expect(lookups[0]).not.toMatch(/deviceID|deviceType|license|manifest|token/i);
  expect(data.calls.at(-1)).toEqual(base + 'getProfiles');
  const other = fixture();
  other.data.pages = [history([{ gti: id, time }])];
  other.data.catalogue[id] = {
    catalogMetadata: {
      catalog: { id: 'another', title: 'Wrong', entityType: 'Movie' },
    },
  };
  await expect(other.read()).rejects.toMatchObject({ reason: 'unavailable' });
});

it('fails closed on a missing or ambiguous selected profile or any changed ID or name', async () => {
  for (const [profiles, reason] of [
    [[], 'signin'],
    [[selected, selected], 'profile'],
    [[{ ...selected, isSelected: false }], 'profile'],
    [[{ ...selected, id: '' }], 'profile'],
  ] as const) {
    const { api, data } = fixture();
    data.profiles = [{ profiles }];
    await expect(primeProfile(api)).rejects.toMatchObject({ reason });
  }
  for (const at of [0, 1, 2]) {
    for (const next of [
      { ...selected, id: 'viewer-2' },
      { ...selected, name: 'Other' },
    ]) {
      const { read, data } = fixture();
      data.profiles = [
        ...Array(at).fill({ profiles: [selected] }),
        { profiles: [next] },
      ];
      await expect(read()).rejects.toMatchObject({ reason: 'profile' });
      expect(data.tokens).toHaveLength(at === 0 ? 0 : 1);
      expect(data.groups).toHaveLength(at === 2 ? 1 : 0);
    }
  }
});

it('normalizes Portuguese seasons, catalog episodes and films without requesting playback resources or exposing provider identifiers', async () => {
  const { data, read } = fixture();
  data.pages = [
    history([
      movie,
      {
        title: { text: 'Série - Temporada 3' },
        children: [
          { gti: 'e2', time, title: { text: 'Episódio 2: Regresso' } },
          { gti: 'e3', time, title: { text: 'T3 E3 - O dia' } },
          { gti: 'invalid', time, title: { text: 'T2 E3 - Divergente' } },
          { gti: 'missing', time, title: { text: 'Sem coordenadas' } },
        ],
      },
      { gti: 'catalog', time },
      { gti: 'trailer', time, title: { text: 'Trailer - Outra Série' } },
      { gti: 'bad', time, title: { text: 'https://example.invalid/' } },
      {
        gti: 'ad',
        time,
        title: { text: 'Amostra' },
        entityType: 'Bonus Content',
      },
    ]),
  ];
  data.enrichments = {
    [movie.gti]: progress(100),
    e2: progress(86.7),
    e3: progress(99.9),
    catalog: {
      catalogMetadata: {
        catalog: { entityType: 'TV Show', episodeNumber: 7, title: 'Noite' },
        family: {
          tvAncestors: [
            { catalog: { seasonNumber: 2 } },
            { catalog: { title: 'Outro [PT/EN]' } },
          ],
        },
      },
    },
  };
  expect(await read()).toEqual([
    { ...plain, completed: true },
    {
      media: { mediaType: 'tv', title: 'Série', season: 3, episode: 2 },
      observedAt: stamp,
      progressPercent: 86,
    },
    {
      media: { mediaType: 'tv', title: 'Série', season: 3, episode: 3 },
      observedAt: stamp,
      progressPercent: 99,
    },
    {
      media: { mediaType: 'tv', title: 'Outro', season: 2, episode: 7 },
      observedAt: stamp,
    },
  ]);
  expect(data.calls.every((u) => u.startsWith(base))).toBe(true);
  expect(data.calls.join(' ')).not.toMatch(
    /deviceID|deviceType|GetPlaybackResources|license|example.invalid|viewer-1/i
  );
});

it('merges overlapping pages and attaches current progress only to the newest play, regardless of page order', async () => {
  const { data, read } = fixture();
  const newer = { ...movie, time: time + 1000 };
  const token = 'part+2 / "not a URL"&extra=x';
  data.pages = [history([movie], token), history([movie, newer, newer])];
  data.enrichments = { [movie.gti]: progress(42) };
  expect(await read()).toEqual([
    {
      ...plain,
      observedAt: new Date(time + 1000).toISOString(),
      progressPercent: 42,
    },
    plain,
  ]);
  expect(data.tokens).toEqual([{}, { nextToken: token }]);
  expect(data.groups).toEqual([[movie.gti]]);
  expect(data.calls.some((raw) => new URL(raw).searchParams.has('extra'))).toBe(
    false
  );
});

it('retains the date only for missing, invalid or zero progress', async () => {
  for (const percent of [
    undefined,
    0,
    -1,
    '100',
    null,
    101,
    Infinity,
    Number.NaN,
  ]) {
    const { data, read } = fixture();
    if (percent !== undefined)
      data.enrichments = { [movie.gti]: progress(percent) };
    expect(await read()).toEqual([plain]);
  }
});

it('cannot attach a completion to an undated play or a previous viewing with the same title', async () => {
  for (const value of [undefined, null, time / 1000, Date.now() + 86400000]) {
    const { data, read } = fixture();
    data.pages = [history([{ ...movie, time: value }, movie])];
    data.enrichments = { [movie.gti]: progress(100) };
    expect(await read()).toEqual([plain]);
  }
  const { data, read } = fixture();
  data.pages = [
    history([movie, { ...movie, gti: 'other-id', time: time + 1000 }]),
  ];
  data.enrichments = { [movie.gti]: progress(100) };
  const result = await read();
  expect(result).toHaveLength(2);
  expect(result[1]).toEqual(plain);
});

it('bounds history pages, protects against cursor loops and requests progress in small batches', async () => {
  const { data, read } = fixture();
  data.pages = Array.from({ length: 6 }, (_, page) =>
    history([{ ...movie, time: time + page }], String(page + 1))
  );
  expect(await read()).toHaveLength(5);
  expect(data.tokens).toHaveLength(5);
  const cyclic = fixture();
  cyclic.data.pages = [
    history([movie], 'repeated'),
    history([movie], 'repeated'),
  ];
  await expect(cyclic.read()).rejects.toMatchObject({ reason: 'unavailable' });
  expect(cyclic.data.groups).toEqual([]);
  const many = fixture();
  many.data.pages = [
    history(
      Array.from({ length: 151 }, (_, i) => ({
        ...movie,
        gti: 'id' + i,
        title: { text: 'Filme ' + i },
      })),
      'more'
    ),
  ];
  expect(await many.read()).toHaveLength(150);
  expect(many.data.groups.map((g) => g.length)).toEqual([
    20, 20, 20, 20, 20, 20, 20, 10,
  ]);
  expect(many.data.tokens).toHaveLength(1);
});

it('distinguishes an empty history from a missing widget and never exposes provider errors', async () => {
  const { data, read } = fixture();
  data.pages = [widget({ message: 'Sem histórico' })];
  expect(await read()).toEqual([]);
  for (const response of [
    { widgets: [] },
    widget({}),
    widget({ titles: [{}] }),
    history([movie], { bad: 1 }),
    '<html>',
  ]) {
    const bad = fixture();
    bad.data.pages = [response];
    await expect(bad.read()).rejects.toMatchObject({ reason: 'unavailable' });
  }
  for (const fault of [
    SourceError.forCode('signin'),
    new Error('fixture: private account page'),
  ]) {
    const failed = fixture();
    failed.data.fault = fault;
    await expect(failed.read()).rejects.toMatchObject({
      reason: fault instanceof SourceError ? 'signin' : 'unavailable',
      message: expect.not.stringContaining('private'),
    });
  }
});
