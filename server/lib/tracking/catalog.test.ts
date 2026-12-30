import TheMovieDb from '@server/api/themoviedb';
import { TrackingState } from '@server/entity/Tracking';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import type { TrackingStatus } from '@server/interfaces/api/tracking';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchTitle, localDay, offers, type CatalogTitle } from './catalog';
import { projectTitle } from './dashboard';

const user = new User({ id: 2, permissions: 0 });
const movie = { mediaType: 'movie', tmdbId: 7 } as const;
const series = { mediaType: 'tv', tmdbId: 42 } as const;
const today = '2026-07-15';

// Exercise the real TMDB normalizers while replacing only the transport.
function mockTmdb(responses: Record<string, unknown>) {
  return vi
    .spyOn(
      TheMovieDb.prototype as unknown as {
        get(path: string): Promise<unknown>;
      },
      'get'
    )
    .mockImplementation(async (path) => {
      if (!(path in responses)) throw new Error('Unmocked TMDB request');
      return responses[path];
    });
}

afterEach(() => vi.restoreAllMocks());

describe('tracking catalog', () => {
  it('uses the viewer’s local date across midnight and daylight saving changes', () => {
    const summer = new Date('2026-07-14T23:30:00Z');
    expect(localDay('Europe/Lisbon', summer)).toBe(today);
    expect(localDay('America/New_York', summer)).toBe('2026-07-14');
    expect(localDay('Europe/Lisbon', new Date('2026-12-14T23:30:00Z'))).toBe(
      '2026-12-14'
    );
  });

  it('keeps only PT dates and distinguishes subscriptions, rentals and purchases', async () => {
    const netflix = { provider_id: 8, provider_name: 'Netflix' };
    const apple = { provider_id: 350, provider_name: 'Apple TV' };
    const link = 'https://www.themoviedb.org/movie/7/watch?locale=PT';
    mockTmdb({
      '/movie/7': {
        id: 7,
        title: 'Test film',
        'watch/providers': {
          results: {
            US: { flatrate: [apple] },
            PT: {
              flatrate: [netflix, netflix],
              rent: [apple],
              buy: [apple],
              link,
            },
          },
        },
        release_dates: {
          results: [
            {
              iso_3166_1: 'US',
              release_dates: [{ type: 3, release_date: '2026-07-20' }],
            },
            {
              iso_3166_1: 'PT',
              release_dates: [
                { type: 2, release_date: '2026-07-18T00:00:00Z' },
                { type: 3, release_date: '2026-07-18' },
                { type: 4, release_date: '2026-09-10' },
                { type: 4, release_date: '2026-02-31' },
                { type: 5, release_date: '2026-12-10' },
              ],
            },
          ],
        },
      },
    });
    const result = await fetchTitle(user, movie, 'PT');
    expect(result?.releases).toMatchObject([
      { kind: 'theatrical', date: '2026-07-18' },
      { kind: 'digital', date: '2026-09-10' },
    ]);
    expect(offers(result?.offers, [8, 350])).toMatchObject({
      availabilityKnown: true,
      link,
      providers: [
        { kind: 'subscription', name: 'Netflix', subscribed: true },
        { kind: 'rent', name: 'Apple TV', subscribed: false },
        { kind: 'buy', name: 'Apple TV', subscribed: false },
      ],
    });
    expect(offers(result?.offers, [350]).providers[0].subscribed).toBe(false);
  });

  it('treats missing offers as unknown and rejects misleading watch links', () => {
    expect(offers(undefined, [8])).toMatchObject({
      availabilityKnown: false,
      providers: [],
    });
    for (const link of [
      'http://www.themoviedb.org/movie/7/watch',
      'https://www.themoviedb.org.example.org/',
      'https://themoviedb.org@other.example/',
      'javascript:alert(1)',
    ])
      expect(offers({ link }, [8]).link).toBeUndefined();
  });

  it('skips disabled categories before fetching and refuses mismatched media', async () => {
    const get = mockTmdb({ '/movie/7': { id: 8, title: 'Other movie' } });
    const restricted = new User({
      permissions: 0,
      settings: new UserSettings({ enabledMediaCategories: { movie: false } }),
    });
    expect(await fetchTitle(restricted, movie, 'PT')).toBeUndefined();
    expect(get).not.toHaveBeenCalled();
    expect(await fetchTitle(user, movie, 'PT')).toBeUndefined();
  });

  it('sorts regular episodes, drops mismatched and duplicate rows and filters invalid release dates', async () => {
    const first = {
      show_id: 42,
      season_number: 1,
      episode_number: 1,
      name: 'Pilot',
      air_date: today,
    };
    const get = mockTmdb({
      '/tv/42': {
        id: 42,
        name: 'Test series',
        status: 'Ended',
        number_of_episodes: 3,
        number_of_seasons: 2,
        seasons: [
          { season_number: 0 },
          { id: 11, season_number: 1, episode_count: 2 },
          { id: 12, season_number: 2, episode_count: 1 },
        ],
      },
      '/tv/42/season/1': {
        id: 11,
        season_number: 1,
        episodes: [
          { ...first, episode_number: 2, air_date: '2026-02-29' },
          first,
          first,
          { ...first, show_id: 99, episode_number: 3 },
        ],
      },
      '/tv/42/season/2': {
        id: 99,
        season_number: 2,
        episodes: [{ ...first, season_number: 2 }],
      },
    });
    const result = await fetchTitle(user, series, 'PT');
    expect(result).toMatchObject({
      ended: true,
      incomplete: true,
      episodes: [
        { episode: 1, airDate: today },
        { episode: 2, airDate: undefined },
      ],
      releases: [
        { kind: 'episode', name: 'Pilot', date: today, season: 1, episode: 1 },
      ],
    });
    expect(get.mock.calls.map(([path]) => path)).not.toContain(
      '/tv/42/season/0'
    );
  });
});

const show: CatalogTitle = {
  ...series,
  title: 'Show',
  ended: true,
  incomplete: false,
  releases: [],
  episodes: [1, 2, 3].map((episode) => ({
    season: 1,
    episode,
    name: String(episode),
    airDate: today,
    watched: false,
    positionSeconds: 0,
    durationSeconds: 0,
  })),
};

function state(episode: number, status: TrackingStatus = 'watched', time = 1) {
  return Object.assign(new TrackingState(), {
    season: episode ? 1 : 0,
    episode,
    status,
    observedAt: new Date(time),
    positionSeconds: status === 'watching' ? 120 : 0,
    durationSeconds: status === 'watching' ? 1800 : 0,
  });
}

describe('personal dashboard projection', () => {
  it('fills an unwatched gap before later plays and skips future or undated episodes', () => {
    const states = [state(1), state(3)];
    const title = projectTitle(show, states, true, today, []);
    expect(title).toMatchObject({
      nextEpisode: { episode: 2 },
      continueWatching: true,
      status: 'watching',
    });
    for (const airDate of [undefined, '2026-07-16']) {
      const episodes = show.episodes.map((entry) =>
        entry.episode === 2 ? { ...entry, airDate } : entry
      );
      const pending = projectTitle(
        { ...show, episodes },
        states,
        true,
        today,
        []
      );
      expect(pending.nextEpisode).toBeUndefined();
      expect(pending.continueWatching).toBe(false);
    }
  });

  it('keeps the most recently played position separate from the first gap', () => {
    const title = projectTitle(
      show,
      [state(3, 'watching', 2), state(2, 'watching', 1)],
      true,
      today,
      []
    );
    expect(title).toMatchObject({
      nextEpisode: { episode: 1 },
      resumeEpisode: {
        episode: 3,
        positionSeconds: 120,
        durationSeconds: 1800,
      },
      continueWatching: true,
    });
  });

  it('requires a finished series and complete episode metadata before marking it watched', () => {
    const states = [state(1), state(2), state(3)];
    expect(projectTitle(show, states, true, today, [])).toMatchObject({
      status: 'watched',
      continueWatching: false,
    });
    for (const partial of [
      { ended: false },
      { incomplete: true },
      { episodes: [] },
    ]) {
      expect(
        projectTitle({ ...show, ...partial }, states, true, today, []).status
      ).not.toBe('watched');
    }
  });

  it('honors an explicit pause until newer playback resumes the series', () => {
    const pause = state(0, 'paused', 2);
    expect(
      projectTitle(show, [pause, state(1)], true, today, [])
    ).toMatchObject({ status: 'paused', continueWatching: false });
    expect(
      projectTitle(show, [pause, state(1, 'watching', 3)], true, today, [])
    ).toMatchObject({ status: 'watching', continueWatching: true });
  });

  it('keeps a movie resume position and personal rating outside the watchlist', () => {
    const title = projectTitle(
      { ...show, ...movie, episodes: [] },
      [{ ...state(0, 'watching'), favourite: true, rating: 9 }],
      false,
      today,
      []
    );
    expect(title).toMatchObject({
      inWatchlist: false,
      positionSeconds: 120,
      durationSeconds: 1800,
      continueWatching: true,
      favourite: true,
      rating: 9,
    });
  });
});
