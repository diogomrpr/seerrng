import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbMovieDetails,
  TmdbTvDetails,
  TmdbWatchProviders,
} from '@server/api/themoviedb/interfaces';
import { MediaType } from '@server/constants/media';
import type { User } from '@server/entity/User';
import type {
  TrackingEpisode,
  TrackingId,
  TrackingRelease,
  TrackingTitle,
} from '@server/interfaces/api/tracking';
import {
  isMediaTypeEnabledForUser,
  mayAccessVideo,
} from '@server/lib/mediaAccess';
import {
  isVideoAllowedByMaturityPolicy,
  type UserVideoMaturityPolicy,
} from '@server/lib/videoMaturityPolicy';
import { mapWithConcurrency } from '@server/utils/concurrency';

export const localDay = (timeZone: string, now = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

export function validDay(raw?: string | null) {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return;
  const parsed = new Date(raw);
  if (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === raw
  )
    return raw;
}

export function offers(
  data: TmdbWatchProviders | undefined,
  subscriptions: number[]
) {
  const providers: TrackingTitle['providers'] = [];
  for (const [field, kind] of [
    ['flatrate', 'subscription'],
    ['rent', 'rent'],
    ['buy', 'buy'],
  ] as const) {
    for (const entry of data?.[field] ?? []) {
      if (
        !entry.provider_name ||
        !entry.provider_id ||
        providers.some((p) => p.name === entry.provider_name && p.kind === kind)
      )
        continue;
      providers.push({
        name: entry.provider_name,
        kind,
        subscribed:
          kind === 'subscription' && subscriptions.includes(entry.provider_id),
      });
    }
  }
  const link =
    data?.link && /^https:\/\/(www\.)?themoviedb\.org\//i.test(data.link)
      ? data.link
      : undefined;
  return { providers, availabilityKnown: providers.length > 0, link };
}

export interface CatalogTitle extends TrackingId {
  title: string;
  posterPath?: string;
  episodes: TrackingEpisode[];
  ended: boolean;
  incomplete: boolean;
  offers?: TmdbWatchProviders;
  releases: TrackingRelease[];
}

function movieDates(
  movie: TmdbMovieDetails,
  region: string
): TrackingRelease[] {
  const results: TrackingRelease[] = [];
  for (const country of movie.release_dates.results) {
    if (country.iso_3166_1 !== region) continue;
    for (const release of country.release_dates) {
      const date = validDay(release.release_date.slice(0, 10));
      if (!date || ![2, 3, 4].includes(release.type)) continue;
      const kind = release.type === 4 ? 'digital' : 'theatrical';
      if (!results.some((row) => row.kind === kind && row.date === date)) {
        results.push({
          mediaType: 'movie',
          tmdbId: movie.id,
          title: movie.title,
          date,
          kind,
        });
      }
    }
  }
  return results;
}

async function episodeList(
  tmdb: TheMovieDb,
  show: TmdbTvDetails,
  onlySeason?: number
) {
  const seasons = show.seasons
    .filter(
      (s) =>
        s.season_number > 0 && (!onlySeason || s.season_number === onlySeason)
    )
    .sort((a, b) => a.season_number - b.season_number);
  // Never claim completion or bulk-mark from a truncated or mismatched season.
  let incomplete =
    seasons.length > 60 ||
    !seasons.length ||
    (!onlySeason &&
      (show.number_of_seasons !== seasons.length ||
        seasons.some((season, i) => season.season_number !== i + 1)));
  const lists = await mapWithConcurrency(
    seasons.slice(0, 60),
    2,
    async (season) => {
      const seasonNumber = season.season_number;
      try {
        const result = await tmdb.getTvSeason({ tvId: show.id, seasonNumber });
        if (
          result.season_number !== seasonNumber ||
          (season.id && result.id !== season.id)
        ) {
          incomplete = true;
          return [];
        }
        const episodes: TrackingEpisode[] = [];
        const seen = new Set<number>();
        for (const row of result.episodes) {
          if (
            row.show_id !== show.id ||
            row.season_number !== seasonNumber ||
            row.episode_number < 1 ||
            seen.has(row.episode_number)
          ) {
            incomplete = true;
            continue;
          }
          seen.add(row.episode_number);
          episodes.push({
            season: seasonNumber,
            episode: row.episode_number,
            name: row.name,
            airDate: validDay(row.air_date),
            watched: false,
            positionSeconds: 0,
            durationSeconds: 0,
          });
        }
        episodes.sort((a, b) => a.episode - b.episode);
        if (
          episodes.length !== season.episode_count ||
          episodes.some((e, i) => e.episode !== i + 1)
        )
          incomplete = true;
        return episodes;
      } catch {
        incomplete = true;
        return [];
      }
    }
  );
  const episodes = lists.flat();
  if (
    !onlySeason &&
    show.number_of_episodes > 0 &&
    episodes.length < show.number_of_episodes
  )
    incomplete = true;
  return { episodes, incomplete };
}

// Authorize the same metadata snapshot that was used to identify the title.
export async function visibleTitle(
  user: User,
  id: TrackingId,
  details: TmdbMovieDetails | TmdbTvDetails,
  policy?: UserVideoMaturityPolicy
) {
  const type = id.mediaType === 'movie' ? MediaType.MOVIE : MediaType.TV;
  return (
    details.id === id.tmdbId &&
    !('adult' in details && details.adult) &&
    (!policy || isVideoAllowedByMaturityPolicy(details, type, policy)) &&
    (await mayAccessVideo(user, type, id.tmdbId, details))
  );
}

export async function fetchTitle(
  user: User,
  id: TrackingId,
  region: string,
  {
    onlySeason,
    includeEpisodes = true,
    policy,
  }: {
    onlySeason?: number;
    includeEpisodes?: boolean;
    policy?: UserVideoMaturityPolicy;
  } = {}
): Promise<CatalogTitle | undefined> {
  if (!isMediaTypeEnabledForUser(user, id.mediaType)) return;
  const tmdb = new TheMovieDb();
  const type = id.mediaType === 'movie' ? MediaType.MOVIE : MediaType.TV;
  const details =
    type === MediaType.MOVIE
      ? await tmdb.getMovie({ movieId: id.tmdbId })
      : await tmdb.getTvShow({ tvId: id.tmdbId });
  if (!(await visibleTitle(user, id, details, policy))) return;
  const base = {
    mediaType: id.mediaType,
    tmdbId: id.tmdbId,
    posterPath: details.poster_path,
    offers: details['watch/providers']?.results?.[region],
  };
  if ('title' in details)
    return {
      ...base,
      title: details.title,
      episodes: [],
      ended: true,
      incomplete: false,
      releases: movieDates(details, region),
    };
  const list = includeEpisodes
    ? await episodeList(tmdb, details, onlySeason)
    : { episodes: [], incomplete: false };
  const releases: TrackingRelease[] = list.episodes.flatMap((e) =>
    e.airDate
      ? [
          {
            mediaType: 'tv',
            tmdbId: id.tmdbId,
            title: details.name,
            kind: 'episode',
            name: e.name,
            season: e.season,
            episode: e.episode,
            date: e.airDate,
          },
        ]
      : []
  );
  return {
    ...base,
    ...list,
    title: details.name,
    ended: ['Ended', 'Canceled'].includes(details.status),
    releases,
  };
}
