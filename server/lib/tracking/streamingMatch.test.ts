import TheMovieDb from '@server/api/themoviedb';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { afterEach, expect, it, vi } from 'vitest';
import {
  resolveStreamingMedia,
  StreamingMatchError,
  type StreamingMedia,
} from './streamingMatch';

const user = new User({ settings: new UserSettings({ locale: 'pt-PT' }) });
const movie = {
  id: 8,
  title: 'O Verão',
  original_title: 'The Summer',
  release_date: '2021-08-03',
};
const show = {
  id: 12,
  name: 'O Jardim',
  original_name: 'The Garden',
  original_language: 'en',
  first_air_date: '2020-06-01',
  external_ids: { tvdb_id: 104 },
  seasons: [{ id: 30, season_number: 1, episode_count: 1 }],
};
const episode = {
  id: 45,
  name: 'O Início',
  season_number: 1,
  episode_number: 1,
  show_id: show.id,
};
const season = { id: 30, season_number: 1, episodes: [episode] };
const film = { mediaType: 'movie', tmdbId: movie.id } as const;
const tv = { mediaType: 'tv', season: 1, episode: 1 } as const;
const page = (...results: unknown[]) => ({
  page: 1,
  total_pages: 1,
  total_results: results.length,
  results,
});

// Keep the real TMDB normalizers, locale, and upstream error wrapping.
function fixtures(overrides: Record<string, unknown> = {}) {
  const responses: Record<string, unknown> = {
    '/movie/8': movie,
    '/tv/12': show,
    '/tv/12/season/1': season,
    '/find/104': { movie_results: [movie], tv_results: [show] },
    '/search/movie': page(movie),
    '/search/tv': page(show),
    ...overrides,
  };
  return vi
    .spyOn(
      TheMovieDb.prototype as unknown as {
        get(
          path: string,
          config: { params: { language: string } }
        ): Promise<unknown>;
      },
      'get'
    )
    .mockImplementation(async (path, { params }) => {
      if (!(path in responses)) throw new Error('Unexpected request');
      const result = responses[path];
      if (result instanceof Error) throw result;
      return typeof result === 'function' ? result(params.language) : result;
    });
}

afterEach(() => vi.restoreAllMocks());

it.each([' O   VERA\u0303O ', 'The Summer'])(
  'matches localized or original film titles exactly (%s)',
  async (title) => {
    const get = fixtures({
      '/search/movie': page(
        { ...movie, id: 4, release_date: '1997-08-03' },
        movie
      ),
    });
    expect(
      await resolveStreamingMedia(user, {
        mediaType: 'movie',
        title,
        year: 2021,
      })
    ).toMatchObject(film);
    expect(get.mock.calls[0][1].params).toMatchObject({
      language: 'pt-PT',
      primary_release_year: 2021,
      include_adult: false,
    });
  }
);

it.each([
  page(movie, { ...movie, id: 9 }),
  page(
    movie,
    ...Array.from({ length: 19 }, (_, i) => ({ id: i + 20, title: 'Other' }))
  ),
  { ...page(movie), total_pages: 2 },
  { ...page(movie), total_results: 2 },
  page({ ...movie, title: 'O Verao' }),
  page({ ...movie, title: 'O Verão 2' }),
  page({ ...movie, media_type: 'tv' }),
  page({ ...movie, release_date: '' }),
])(
  'rejects ambiguous, incomplete or inexact search result %#',
  async (response) => {
    fixtures({ '/search/movie': response });
    await expect(
      resolveStreamingMedia(user, {
        mediaType: 'movie',
        title: 'O Verão',
        year: 2021,
      })
    ).rejects.toThrow(StreamingMatchError);
  }
);

it('matches only the requested title type for TVDB and verifies the series premiere year', async () => {
  fixtures();
  expect(
    await resolveStreamingMedia(user, { mediaType: 'movie', tvdbId: 104 })
  ).toMatchObject(film);
  expect(
    await resolveStreamingMedia(user, {
      ...tv,
      tvdbId: 104,
      title: 'The Garden',
      year: 2020,
    })
  ).toMatchObject({ ...tv, tmdbId: show.id });
  await expect(
    resolveStreamingMedia(user, { ...tv, tvdbId: 104, year: 2021 })
  ).rejects.toThrow(StreamingMatchError);
});

it('never falls back to a search if IDs conflict, an ID is stale or metadata disagrees', async () => {
  const get = fixtures({
    '/find/105': { tv_results: [show] },
    '/find/106': { tv_results: [show, { ...show, id: 21 }] },
    '/find/107': { tv_results: [] },
    '/find/108': { movie_results: [{ ...movie, title: 'Elsewhere' }] },
    '/movie/55': movie,
  });
  for (const media of [
    { ...film, tvdbId: 104, tmdbId: 33 },
    { ...film, title: 'Another Movie' },
    { ...film, tmdbId: 55 },
    { ...tv, tvdbId: 105 },
    { ...tv, tvdbId: 106 },
    { ...tv, tvdbId: 107, title: show.name },
    { ...film, tvdbId: 108, title: movie.title },
  ])
    await expect(resolveStreamingMedia(user, media)).rejects.toThrow(
      StreamingMatchError
    );
  expect(get.mock.calls.some(([path]) => path.startsWith('/search/'))).toBe(
    false
  );
});

it('corroborates a localized or original episode name only on the same episode', async () => {
  fixtures({
    '/tv/12/season/1': (language: string) =>
      language === 'en'
        ? { ...season, episodes: [{ ...episode, name: 'The Start' }] }
        : season,
  });
  for (const episodeTitle of ['O Início', 'The Start']) {
    expect(
      await resolveStreamingMedia(user, {
        ...tv,
        title: show.name,
        episodeTitle,
      })
    ).toMatchObject({ ...tv, tmdbId: show.id });
  }
  await expect(
    resolveStreamingMedia(user, {
      ...tv,
      title: show.name,
      episodeTitle: 'The End',
    })
  ).rejects.toThrow(StreamingMatchError);
});

it.each([
  { ...season, id: 31 },
  { ...season, season_number: 2 },
  { ...season, episodes: [] },
  { ...season, episodes: [episode, episode] },
  { ...season, episodes: [{ ...episode, show_id: 84 }] },
  { ...season, episodes: [{ ...episode, season_number: 2 }] },
  { ...season, episodes: [{ ...episode, episode_number: 2 }] },
])(
  'refuses nonexistent and contradictory episode coordinates %#',
  async (result) => {
    fixtures({ '/tv/12/season/1': result });
    await expect(
      resolveStreamingMedia(user, { ...tv, tmdbId: show.id })
    ).rejects.toThrow(StreamingMatchError);
  }
);

it('rejects invalid media shapes before making any request', async () => {
  const get = fixtures();
  const invalid: StreamingMedia[] = [
    { ...film, episodeTitle: 'Title' },
    { ...film, season: 2 },
    { ...film, title: '  ' },
    { ...film, tmdbId: 0 },
    { mediaType: 'movie' },
    { mediaType: 'tv', title: show.name },
    { ...tv, tmdbId: show.id, season: 0 },
    { ...tv, tvdbId: -7 },
  ];
  for (const media of invalid)
    await expect(resolveStreamingMedia(user, media)).rejects.toThrow(
      StreamingMatchError
    );
  expect(get).not.toHaveBeenCalled();
});

it('converts only missing resources into permanent mismatches and propagates outages', async () => {
  const outage = Object.assign(new Error('rate limited'), {
    response: { status: 429 },
  });
  fixtures({
    '/search/movie': outage,
    '/find/104': outage,
    '/tv/12/season/1': outage,
    '/movie/8': Object.assign(new Error('missing'), {
      response: { status: 404 },
    }),
  });
  await expect(resolveStreamingMedia(user, film)).rejects.toThrow(
    StreamingMatchError
  );
  await expect(
    resolveStreamingMedia(user, { mediaType: 'movie', title: movie.title })
  ).rejects.toBe(outage);
  await expect(
    resolveStreamingMedia(user, { ...tv, tmdbId: show.id })
  ).rejects.toMatchObject({ cause: outage });
  await expect(
    resolveStreamingMedia(user, { ...tv, tvdbId: 104 })
  ).rejects.toMatchObject({ cause: outage });
});

it('accepts a unique episode name within a complete season', async () => {
  fixtures();
  expect(
    await resolveStreamingMedia(user, {
      mediaType: 'tv',
      tmdbId: 12,
      season: 1,
      episodeTitle: 'O Início',
    })
  ).toMatchObject({ ...tv, tmdbId: 12 });
});
it('does not confuse a series with a standalone film label', async () => {
  fixtures({ '/search/tv': page({ ...show, name: movie.title }) });
  await expect(
    resolveStreamingMedia(user, { mediaType: 'movie', title: movie.title })
  ).rejects.toThrow(StreamingMatchError);
});
it('rejects repeated episode names', async () => {
  fixtures({
    '/tv/12': { ...show, seasons: [{ ...show.seasons[0], episode_count: 2 }] },
    '/tv/12/season/1': {
      ...season,
      episodes: [episode, { ...episode, episode_number: 2 }],
    },
  });
  await expect(
    resolveStreamingMedia(user, {
      mediaType: 'tv',
      tmdbId: 12,
      season: 1,
      episodeTitle: 'O Início',
    })
  ).rejects.toThrow(StreamingMatchError);
});

it('uses the original language for a named episode missing in the localized season', async () => {
  fixtures({
    '/tv/12/season/1': (language: string) =>
      language === 'en'
        ? { ...season, episodes: [{ ...episode, name: 'The Start' }] }
        : season,
  });
  expect(
    await resolveStreamingMedia(user, {
      mediaType: 'tv',
      tmdbId: 12,
      season: 1,
      episodeTitle: 'The Start',
    })
  ).toMatchObject({ ...tv, tmdbId: 12 });
});
