import { describe, expect, it, vi } from 'vitest';
import { hboActivity, hboProfile } from './hbo';
import { SourceError, type ApiClient } from './source';

const host = 'https://default.prd.api.hbomax.com';
const expected = { id: 'viewer-1', name: 'Ana' };
const show = (id: string, name: string, alternateId?: string) => ({
  id,
  type: 'show',
  attributes: { name, alternateId },
});
const episode = (
  episodeNumber: number,
  done: unknown,
  owner?: string,
  seasonNumber = 1,
  videoType = 'EPISODE'
) => ({
  type: 'video',
  id: 'episode-' + episodeNumber,
  attributes: {
    videoType,
    seasonNumber,
    episodeNumber,
    viewingHistory: { completed: done },
    airDate: '2000-01-01',
  },
  ...(owner && {
    relationships: { show: { data: { type: 'show', id: owner } } },
  }),
});
const rail = (...seasons: (string | number)[]) => ({
  type: 'collection',
  id: 'season-list',
  attributes: {
    name: 'generic-show-page-rail-episodes-tabbed-content',
    component: {
      filters: [{ options: seasons.map((value) => ({ value })) }],
    },
  },
});
const profiles = (id = expected.id, name = expected.name) => ({
  data: [
    { id: 'other', attributes: { profileName: 'Other' } },
    { id, attributes: { profileName: name } },
  ],
});

function fixture(read: (url: URL) => unknown) {
  const get = vi.fn<ApiClient['get']>(async (url) => {
    const route = new URL(url);
    const value = read(route);
    if (value !== undefined) return value;
    if (route.pathname === '/users/me')
      return {
        data: {
          attributes: { anonymous: false, selectedProfileId: expected.id },
        },
      };
    if (route.pathname === '/users/me/profiles') return profiles();
    if (route.pathname === '/cms/routes/my-stuff') return { included: [] };
    throw new Error('Unexpected request');
  });
  return { get };
}

function seasonPages(read: (pageNumber: number) => unknown) {
  return fixture(({ pathname, searchParams }) => {
    if (pathname === '/cms/routes/search/result')
      return { included: [show('series', 'ABC', 'series-detail')] };
    if (pathname === '/cms/routes/show/series-detail')
      return { included: [rail(1, '1'), episode(1, true, 'series')] };
    if (pathname === '/cms/collections/season-list')
      return read(Number(searchParams.get('page[items.number]') ?? 1));
  });
}

describe('HBO Max profile ownership', () => {
  it('only exposes the verified selected profile', async () => {
    const api = fixture(() => undefined);
    expect(await hboProfile(api)).toEqual(expected);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('stops before reading lists or disclosing titles on an anonymous session', async () => {
    const api = fixture(() => ({
      data: { attributes: { anonymous: true, selectedProfileId: expected.id } },
    }));
    await expect(hboActivity(api, expected, ['ABC'])).rejects.toMatchObject({
      reason: 'signin',
    });
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it.each([
    { id: 'different', name: 'Ana' },
    { id: expected.id, name: 'ana' },
  ])('checks profile ID and name before a read', async (other) => {
    const api = fixture(() => undefined);
    await expect(hboActivity(api, other, ['ABC'])).rejects.toMatchObject({
      reason: 'profile',
    });
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('rejects duplicate selected identities and unmapped IDs', async () => {
    for (const data of [
      profiles('different').data,
      [...profiles().data, ...profiles().data],
    ]) {
      const api = fixture(({ pathname }) =>
        pathname === '/users/me/profiles' ? { data } : undefined
      );
      await expect(hboProfile(api)).rejects.toMatchObject({
        reason: 'profile',
      });
    }
  });

  it('discards all results if the selected profile changed during a read', async () => {
    let checks = 0;
    const api = fixture(({ pathname }) => {
      if (pathname === '/users/me/profiles' && ++checks === 2)
        return profiles(expected.id, 'Renamed');
      if (pathname === '/cms/routes/search/result')
        return { included: [show('s', 'ABC')] };
      if (pathname === '/cms/routes/show/s')
        return { included: [episode(1, true, 's')] };
    });
    await expect(hboActivity(api, expected, ['ABC'])).rejects.toMatchObject({
      reason: 'profile',
    });
    expect(checks).toBe(2);
  });
});

describe('HBO Max completion evidence', () => {
  it('uses only linked Continue Watching shows and explicit, unambiguous episode completions', async () => {
    const api = fixture(({ pathname }) => {
      if (pathname === '/cms/routes/my-stuff')
        return {
          included: [
            {
              type: 'collection',
              id: 'watching',
              attributes: { name: 'rail-continue-watching' },
              relationships: {
                items: { data: [{ type: 'collectionItem', id: 'card' }] },
              },
            },
            {
              type: 'collectionItem',
              id: 'card',
              relationships: {
                video: { data: { type: 'video', id: 'episode-3' } },
              },
            },
            episode(3, false, 's'),
            show('s', 'Série', 'external'),
            show('unrelated', 'Recommendation'),
            show('other', 'My List'),
          ],
        };
      if (pathname === '/cms/routes/show/external')
        return {
          included: [
            episode(1, true, 's'),
            episode(1, true, 's'),
            episode(2, false, 's'),
            episode(3, undefined, 's'),
            episode(4, true, 's', 1, 'MOVIE'),
            episode(5, 'true', 's'),
            episode(6, true, 'other'),
            episode(0, true, 's'),
            episode(7, true, 's', 0),
            episode(8, true),
            episode(9, true, 's'),
            episode(9, false, 's'),
            episode(9, true, 's'),
            { ...episode(10, true, 's'), type: 'show' },
          ],
        };
    });
    expect(await hboActivity(api, expected, ['série'])).toEqual([
      {
        media: { mediaType: 'tv', title: 'Série', season: 1, episode: 1 },
        completed: true,
      },
    ]);
    const requests = api.get.mock.calls;
    expect(requests.map(([url]) => new URL(url).pathname)).toEqual([
      '/users/me',
      '/users/me/profiles',
      '/cms/routes/my-stuff',
      '/cms/routes/show/external',
      '/users/me',
      '/users/me/profiles',
    ]);
    for (const [url, headers] of requests) {
      expect(new URL(url).origin).toBe(host);
      expect(Object.keys(headers ?? {})).toEqual(['Accept', 'x-disco-params']);
    }
  });

  it('queries only explicit candidates and skips ambiguous or unsafe matches', async () => {
    const names = [
      'A & B',
      'Other',
      'Café',
      'Unrelated',
      'Bad ID',
      'Bad Path',
      'More pages',
    ];
    const api = fixture(({ pathname, searchParams }) => {
      if (pathname !== '/cms/routes/search/result') return;
      const name = searchParams.get('contentFilter[query]');
      if (name === 'A & B')
        return { included: [show('a', 'A & B'), show('b', 'A & B')] };
      if (name === 'Bad ID') return { included: [show('..', 'Bad ID')] };
      if (name === 'Bad Path')
        return { included: [show('abc', 'Bad Path', 'https://other.invalid')] };
      if (name === 'More pages')
        return {
          included: [show('one', 'More pages')],
          data: { meta: { itemsTotalPages: 2 } },
        };
      return { included: [show('c', 'Cafe'), show('d', 'Other title')] };
    });
    expect(
      await hboActivity(api, expected, [
        ...names,
        '  a & b ',
        'https://else.invalid',
        '',
      ])
    ).toEqual([]);
    const queries = api.get.mock.calls
      .map(([url]) => new URL(url).searchParams.get('contentFilter[query]'))
      .filter(Boolean);
    expect(queries).toEqual(names);
  });

  it('refuses a conflicting show identity on the series page', async () => {
    const api = fixture(({ pathname }) => {
      if (pathname === '/cms/routes/search/result')
        return { included: [show('s', 'ABC')] };
      if (pathname === '/cms/routes/show/s')
        return { included: [show('s', 'Different'), episode(1, true, 's')] };
    });
    await expect(hboActivity(api, expected, ['ABC'])).rejects.toMatchObject({
      reason: 'unavailable',
    });
  });

  it('requires explicit ownership in season pages containing multiple shows', async () => {
    const api = seasonPages(() => ({
      included: [
        show('other', 'Recommended'),
        episode(2, true),
        episode(3, true, 'series'),
      ],
    }));
    const rows = await hboActivity(api, expected, ['ABC']);
    expect(rows.map((row) => row.media.episode)).toEqual([1, 3]);
  });

  it('walks season pages with missing later metadata, scopes each request and deduplicates episodes', async () => {
    const api = seasonPages((n) => ({
      data:
        n === 2 ? [] : { meta: { itemsCurrentPage: n, itemsTotalPages: 3 } },
      included: [
        episode(n, true),
        episode(22, true, 'other'),
        episode(23, true, 'series', 2),
      ],
    }));
    expect(await hboActivity(api, expected, ['abc'])).toEqual(
      [1, 2, 3].map((episode) => ({
        media: { mediaType: 'tv', title: 'ABC', season: 1, episode },
        completed: true,
      }))
    );
    const urls = api.get.mock.calls
      .map(([url]) => new URL(url))
      .filter((u) => u.pathname.includes('/collections/'));
    expect(urls).toHaveLength(3);
    for (const { searchParams } of urls) {
      expect(searchParams.get('pf[show.id]')).toBe('series');
      expect(searchParams.get('pf[seasonNumber]')).toBe('1');
    }
  });

  it.each([
    { itemsTotalPages: 51 },
    { itemsTotalPages: '2' },
    { itemsCurrentPage: 2 },
  ])('refuses incorrect or excessive paging metadata', async (meta) => {
    const api = seasonPages(() => ({ data: { meta }, included: [] }));
    await expect(hboActivity(api, expected, ['ABC'])).rejects.toMatchObject({
      reason: 'unavailable',
    });
    expect(api.get).toHaveBeenCalledTimes(6);
  });

  it('rejects a partial result on a changed total or malformed later page', async () => {
    for (const next of [
      { data: { meta: { itemsTotalPages: 1 } }, included: [] },
      { data: [] },
    ]) {
      const api = seasonPages((n) =>
        n === 1
          ? {
              data: { meta: { itemsTotalPages: 2 } },
              included: [episode(3, true)],
            }
          : next
      );
      await expect(hboActivity(api, expected, ['ABC'])).rejects.toMatchObject({
        reason: 'unavailable',
      });
    }
  });

  it('bounds total requests across series', async () => {
    const api = fixture(({ pathname }) =>
      pathname === '/cms/routes/search/result' ? { included: [] } : undefined
    );
    await expect(
      hboActivity(
        api,
        expected,
        Array.from({ length: 220 }, (_, i) => 'Sample ' + i)
      )
    ).rejects.toMatchObject({ reason: 'unavailable' });
    expect(api.get.mock.calls.length).toBeLessThanOrEqual(200);
  });

  it('preserves session errors and redacts transport details', async () => {
    const expired = fixture(() => {
      throw SourceError.forCode('signin');
    });
    await expect(hboProfile(expired)).rejects.toMatchObject({
      reason: 'signin',
    });
    const unavailable = fixture(() => {
      throw new Error('private account details');
    });
    await expect(hboProfile(unavailable)).rejects.toEqual(
      SourceError.forCode('unavailable')
    );
  });
});
