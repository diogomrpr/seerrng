// Upstream Seerr v3.5.1 (564bfb08) season presentation with optional personal actions.
import AirDateBadge from '@app/components/AirDateBadge';
import CachedImage from '@app/components/Common/CachedImage';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import {
  EpisodeActions,
  SeasonAction,
  type seasonGroups,
} from '@app/components/Tracking/Episodes';
import defineMessages from '@app/utils/defineMessages';
import type { SeasonWithEpisodes } from '@server/models/Tv';
import type { ReactNode } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.TvDetails.Season', {
  somethingwentwrong: 'Something went wrong while retrieving season data.',
  noepisodes: 'Episode list unavailable.',
});

type SeasonProps = {
  seasonNumber: number;
  tvId: number;
  tracking?: ReturnType<typeof seasonGroups>[number];
  episodeCount?: number;
  disabled?: boolean;
};

export function useSeasonDetails(tvId: number, seasonNumber: number) {
  return useSWR<SeasonWithEpisodes>(
    `/api/v1/tv/${tvId}/season/${seasonNumber}`
  );
}

type EpisodeDetails = SeasonWithEpisodes['episodes'][number];

export function SeasonEpisode({
  episode,
  children,
}: {
  episode: Pick<EpisodeDetails, 'episodeNumber' | 'name'> &
    Partial<Pick<EpisodeDetails, 'airDate' | 'overview' | 'stillPath'>>;
  children?: ReactNode;
}) {
  return (
    <div className="upstream-season-episode">
      <div className="upstream-season-episode-copy">
        <div className="upstream-season-episode-heading">
          <h3 className="upstream-season-episode-title">
            {episode.episodeNumber} - {episode.name}
          </h3>
          {episode.airDate && (
            // Reserve room for one full date while letting relative badges wrap.
            <div>
              <AirDateBadge airDate={episode.airDate} />
            </div>
          )}
        </div>
        {episode.overview && <p>{episode.overview}</p>}
        {children}
      </div>
      {episode.stillPath && (
        <div className="upstream-season-episode-image">
          <CachedImage
            type="tmdb"
            className="upstream-season-still"
            src={episode.stillPath}
            alt=""
            fill
          />
        </div>
      )}
    </div>
  );
}

const Season = ({
  seasonNumber,
  tvId,
  tracking,
  episodeCount,
  disabled,
}: SeasonProps) => {
  const intl = useIntl();
  const { data, error } = useSeasonDetails(tvId, seasonNumber);

  if (tracking) {
    // Preserve the series order and match optional stills and summaries by coordinate.
    const details = new Map(
      (Array.isArray(data?.episodes) ? data.episodes : [])
        .filter((e) => e.showId === tvId && e.seasonNumber === seasonNumber)
        .map((e) => [e.episodeNumber, e])
    );
    return (
      <fieldset className="upstream-season-episodes" disabled={disabled}>
        {tracking.episodes.length === episodeCount && (
          <SeasonAction group={tracking} />
        )}
        {tracking.episodes
          .slice()
          .reverse()
          .map((row) => {
            const detail = details.get(row.episode);
            return (
              <SeasonEpisode
                key={row.episode}
                episode={{
                  episodeNumber: row.episode,
                  name: row.name,
                  airDate: row.airDate,
                  overview: detail?.overview,
                  stillPath: detail?.stillPath,
                }}
              >
                <EpisodeActions row={row} />
              </SeasonEpisode>
            );
          })}
      </fieldset>
    );
  }
  if (!data && !error) {
    return <LoadingSpinner />;
  }

  if (!data) {
    return <div>{intl.formatMessage(messages.somethingwentwrong)}</div>;
  }

  return (
    <div className="upstream-season-episodes">
      {data.episodes.length === 0 ? (
        <p>{intl.formatMessage(messages.noepisodes)}</p>
      ) : (
        data.episodes
          .slice()
          .reverse()
          .map((episode) => (
            <SeasonEpisode key={episode.episodeNumber} episode={episode} />
          ))
      )}
    </div>
  );
};

export default Season;
