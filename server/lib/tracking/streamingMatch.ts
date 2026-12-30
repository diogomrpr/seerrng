import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbMovieDetails,
  TmdbMovieResult,
  TmdbTvDetails,
  TmdbTvResult,
} from '@server/api/themoviedb/interfaces';
import type { User } from '@server/entity/User';
import type { TrackingId } from '@server/interfaces/api/tracking';
import { getSettings } from '@server/lib/settings';
import { isHttpNotFoundError } from '@server/utils/httpError';

export interface StreamingMedia {
  mediaType: 'movie' | 'tv';
  tmdbId?: number;
  tvdbId?: number;
  title?: string;
  year?: number;
  season?: number;
  episode?: number;
  episodeTitle?: string;
}

export class StreamingMatchError extends Error {}

const positive = (n?: number): n is number =>
  n !== undefined && Number.isSafeInteger(n) && n > 0;

// Keep punctuation and accents significant, including in short titles.
const normalized = (name = '') =>
  name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();

function matches(
  media: StreamingMedia,
  result: TmdbMovieResult | TmdbTvResult | TmdbMovieDetails | TmdbTvDetails,
  partial = false
) {
  if ('media_type' in result && result.media_type !== media.mediaType)
    return false;
  if (media.mediaType === 'movie' ? 'name' in result : 'title' in result)
    return false;
  const date =
    'release_date' in result ? result.release_date : result.first_air_date;
  if (
    media.year !== undefined &&
    (!partial || date) &&
    !date?.startsWith(`${media.year}-`)
  )
    return false;
  const names =
    'title' in result
      ? [result.title, result.original_title]
      : [result.name, result.original_name];
  if (media.title === undefined || (partial && !names.some(Boolean)))
    return true;
  const title = normalized(media.title);
  return names.some((name) => normalized(name) === title);
}

async function identify(
  tmdb: TheMovieDb,
  media: StreamingMedia,
  language: string
) {
  const { mediaType, title, year, tmdbId, tvdbId } = media;
  if (tvdbId !== undefined) {
    if (!positive(tvdbId) || tvdbId > 1_000_000_000)
      throw new StreamingMatchError();
    const found = await tmdb.getByExternalId({
      type: 'tvdb',
      externalId: tvdbId,
      language,
    });
    const rows = mediaType === 'movie' ? found.movie_results : found.tv_results;
    if (rows.length !== 1 || (tmdbId !== undefined && tmdbId !== rows[0].id))
      throw new StreamingMatchError();
    // Some /find results provide only an ID. Check available metadata here
    // and always verify all supplied fields against the full title below.
    if (!matches(media, rows[0], true)) throw new StreamingMatchError();
    return rows[0].id;
  }
  if (tmdbId !== undefined) return tmdbId;
  if (!title) throw new StreamingMatchError();
  const query = {
    query: title.trim(),
    year,
    language,
    throwOnError: true,
    includeAdult: false,
  };
  const page =
    mediaType === 'movie'
      ? await tmdb.searchMovies(query)
      : await tmdb.searchTvShows(query);
  // A full or truncated page cannot establish uniqueness. Never pick by popularity.
  if (
    page.page !== 1 ||
    page.total_pages !== 1 ||
    page.results.length >= 20 ||
    page.total_results !== page.results.length
  )
    throw new StreamingMatchError();
  const exact = page.results.filter((row) => matches(media, row));
  if (exact.length !== 1) throw new StreamingMatchError();
  if (mediaType === 'movie' && !year) {
    // Standalone labels on history pages don't necessarily describe a movie.
    // Rule out a matching series before accepting a title-only film.
    const shows = await tmdb.searchTvShows(query);
    if (
      shows.page !== 1 ||
      shows.total_pages > 1 ||
      shows.results.length >= 20 ||
      shows.total_results !== shows.results.length ||
      shows.results.some((row) => matches({ ...media, mediaType: 'tv' }, row))
    )
      throw new StreamingMatchError();
  }
  return exact[0].id;
}

export async function resolveStreamingMedia(
  user: User,
  media: StreamingMedia
): Promise<
  TrackingId & {
    season?: number;
    episode?: number;
    details: TmdbMovieDetails | TmdbTvDetails;
    airDate?: string | null;
  }
> {
  const { mediaType, tvdbId, season, episode, episodeTitle } = media;
  if (
    (media.title !== undefined && !normalized(media.title)) ||
    (episodeTitle !== undefined && !normalized(episodeTitle)) ||
    (mediaType === 'movie'
      ? season !== undefined ||
        episode !== undefined ||
        episodeTitle !== undefined
      : !positive(season) ||
        (episode === undefined ? !episodeTitle : !positive(episode)))
  )
    throw new StreamingMatchError();

  const tmdb = new TheMovieDb();
  const language =
    user.settings?.metadataLocale ||
    user.settings?.locale ||
    getSettings().main.locale ||
    'en';
  try {
    const tmdbId = await identify(tmdb, media, language);
    if (!positive(tmdbId)) throw new StreamingMatchError();
    const details =
      mediaType === 'movie'
        ? await tmdb.getMovie({ movieId: tmdbId, language })
        : await tmdb.getTvShow({ tvId: tmdbId, language });
    const reverseId = details.external_ids.tvdb_id;
    if (
      details.id !== tmdbId ||
      !matches(media, details) ||
      (tvdbId !== undefined && reverseId !== undefined && reverseId !== tvdbId)
    )
      throw new StreamingMatchError();
    if ('title' in details) return { mediaType, tmdbId, details };

    const seasons = details.seasons.filter((s) => s.season_number === season);
    if (seasons.length !== 1) throw new StreamingMatchError();
    const [expected] = seasons;
    const readEpisode = async (locale: string, allowLocalizedMiss = false) => {
      const result = await tmdb.getTvSeason({
        tvId: tmdbId,
        seasonNumber: expected.season_number,
        language: locale,
      });
      const rows = result.episodes.filter((row) =>
        episode === undefined
          ? normalized(row.name) === normalized(episodeTitle)
          : row.episode_number === episode
      );
      if (
        allowLocalizedMiss &&
        !rows.length &&
        episode === undefined &&
        expected.episode_count === result.episodes.length &&
        result.season_number === season &&
        (!expected.id || result.id === expected.id)
      )
        return;
      if (
        episode === undefined &&
        (expected.episode_count !== result.episodes.length ||
          !positive(rows[0]?.episode_number) ||
          result.episodes.filter(
            (e) => e.episode_number === rows[0].episode_number
          ).length !== 1)
      )
        throw new StreamingMatchError();
      if (
        result.season_number !== season ||
        (expected.id && result.id !== expected.id) ||
        rows.length !== 1 ||
        rows[0].season_number !== season ||
        rows[0].show_id !== tmdbId
      )
        throw new StreamingMatchError();
      return rows[0];
    };
    const original = details.original_language;
    const fallback = !!original && original !== language;
    const row =
      (await readEpisode(language, fallback)) ??
      (fallback ? await readEpisode(original) : undefined);
    if (!row) throw new StreamingMatchError();
    if (episodeTitle && normalized(row.name) !== normalized(episodeTitle)) {
      if (!original || original === language || !positive(row.id))
        throw new StreamingMatchError();
      const alternate = await readEpisode(original);
      if (
        !alternate ||
        alternate.id !== row.id ||
        normalized(alternate.name) !== normalized(episodeTitle)
      )
        throw new StreamingMatchError();
    }
    return {
      mediaType,
      tmdbId,
      season,
      episode: row.episode_number,
      details,
      airDate: row.air_date,
    };
  } catch (error) {
    if (isHttpNotFoundError(error)) throw new StreamingMatchError();
    throw error;
  }
}
