import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import ThreeItemScroll from '@app/components/Common/ThreeItemScroll';
import { ArrowUturnLeftIcon, CheckIcon } from '@heroicons/react/24/outline';
import type {
  TrackingTitle,
  TrackingUpdate,
} from '@server/interfaces/api/tracking';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import messages from './messages';

export type SaveState = (
  change: Pick<
    TrackingUpdate,
    'season' | 'episode' | 'status' | 'rewatch' | 'rating' | 'favourite'
  >
) => void;

type PlaybackProps = {
  item: TrackingTitle;
  today: string;
  save: SaveState;
};

const timestamp = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`;

export function Episodes({ item, today, save }: PlaybackProps) {
  const intl = useIntl();
  const [season, setSeason] = useState(
    () =>
      item.resumeEpisode?.season ??
      item.nextEpisode?.season ??
      item.episodes[0].season
  );
  const episodes = item.episodes.filter((entry) => entry.season === season);
  const aired = episodes.every(
    (entry) => entry.airDate && entry.airDate <= today
  );
  return (
    <section className="card-stack">
      <div className="app-filter-row">
        <label className="card-table-heading">
          {intl.formatMessage(messages.episodes)}
          <select
            name="season"
            value={season}
            onChange={(event) => setSeason(Number(event.target.value))}
          >
            {[...new Set(item.episodes.map((entry) => entry.season))].map(
              (number) => (
                <option key={number} value={number}>
                  {intl.formatMessage(messages.season, { season: number })}
                </option>
              )
            )}
          </select>
        </label>
        {aired && episodes.some((entry) => !entry.watched) && (
          <Button
            buttonType="success"
            buttonSize="sm"
            onClick={() => save({ season, status: 'watched' })}
          >
            <CheckIcon aria-hidden="true" />
            {intl.formatMessage(messages.markSeason)}
          </Button>
        )}
      </div>
      <ThreeItemScroll
        key={season}
        label={intl.formatMessage(messages.season, { season })}
      >
        {episodes.map(
          ({ episode, watched, name, airDate, positionSeconds }) => {
            const label = intl.formatMessage(messages.episode, {
              season,
              episode,
            });
            const action = intl.formatMessage(
              watched ? messages.markUnwatched : messages.markWatched
            );
            return (
              <div
                key={episode}
                className="app-action-row"
                data-action-placement="distributed"
              >
                <div>
                  <span className="card-table-value" data-wrap="true">
                    {watched ? '✓' : '–'} {label} · {name}
                  </span>
                  {airDate && (
                    <p className="card-subheading">
                      <time dateTime={airDate}>
                        {intl.formatDate(airDate, {
                          timeZone: 'UTC',
                          dateStyle: 'medium',
                        })}
                      </time>
                      {!watched &&
                        positionSeconds > 0 &&
                        ` · ${intl.formatMessage(messages.resume, { position: timestamp(positionSeconds) })}`}
                    </p>
                  )}
                </div>
                {airDate && airDate <= today && (
                  <div className="app-action-row">
                    <Button
                      aria-label={`${action} · ${item.title} · ${label}`}
                      buttonType={watched ? 'default' : 'success'}
                      buttonSize="sm"
                      onClick={() =>
                        save({
                          season,
                          episode,
                          status: watched ? 'planned' : 'watched',
                        })
                      }
                    >
                      {action}
                    </Button>
                    {watched && (
                      <Button
                        buttonSize="sm"
                        onClick={() =>
                          save({
                            season,
                            episode,
                            status: 'watched',
                            rewatch: true,
                          })
                        }
                      >
                        {intl.formatMessage(messages.rewatch)}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          }
        )}
      </ThreeItemScroll>
    </section>
  );
}

export function WatchedAction({ item, today, save }: PlaybackProps) {
  const intl = useIntl();
  const current = item.resumeEpisode ?? item.nextEpisode;
  if (item.mediaType === 'tv' && (!current?.airDate || current.airDate > today))
    return null;
  const watched = item.mediaType === 'movie' && item.status === 'watched';
  const coordinate = current && {
    season: current.season,
    episode: current.episode,
  };
  const action = coordinate
    ? intl.formatMessage(messages.markEpisode, {
        episode: intl.formatMessage(messages.episode, coordinate),
      })
    : intl.formatMessage(
        watched ? messages.markUnwatched : messages.markWatched
      );
  return (
    <Button
      buttonSize="sm"
      buttonType={watched ? 'default' : 'success'}
      iconOnly
      title={action}
      aria-label={`${action} · ${item.title}`}
      onClick={() =>
        save({ ...coordinate, status: watched ? 'planned' : 'watched' })
      }
    >
      {watched ? (
        <ArrowUturnLeftIcon aria-hidden="true" />
      ) : (
        <CheckIcon aria-hidden="true" />
      )}
    </Button>
  );
}

export default function Playback({ item }: { item: TrackingTitle }) {
  const intl = useIntl();
  const { nextEpisode: next, resumeEpisode: resume } = item;
  const current = resume ?? next;
  const { positionSeconds, durationSeconds } = current ?? item;
  const different =
    resume &&
    (resume.season !== next?.season || resume.episode !== next?.episode);
  return (
    <>
      {different && (
        <p className="card-table-value" data-wrap="true" title={resume.name}>
          {intl.formatMessage(messages.now, {
            episode: intl.formatMessage(messages.episode, {
              season: resume.season,
              episode: resume.episode,
            }),
          })}
        </p>
      )}
      {next && (
        <p className="card-table-value" data-wrap="true" title={next.name}>
          {intl.formatMessage(messages.next, {
            episode: intl.formatMessage(messages.episode, {
              season: next.season,
              episode: next.episode,
            }),
          })}
        </p>
      )}
      {positionSeconds > 0 && (
        <>
          <p className="card-table-value" data-wrap="true">
            {intl.formatMessage(messages.resume, {
              position: timestamp(positionSeconds),
            })}
          </p>
          {durationSeconds > 0 && (
            <div className="app-progress-track" aria-hidden="true">
              <div
                className="app-progress-fill"
                style={{
                  width: `${Math.min(100, (positionSeconds / durationSeconds) * 100)}%`,
                }}
              />
            </div>
          )}
        </>
      )}
      {!next && !resume && !positionSeconds && (
        <Badge badgeType={item.status === 'watched' ? 'success' : 'primary'}>
          {intl.formatMessage(messages[item.status])}
        </Badge>
      )}
    </>
  );
}
