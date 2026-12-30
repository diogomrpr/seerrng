import Button from '@app/components/Common/Button';
import type {
  TrackingEpisode,
  TrackingId,
  TrackingTitle,
  TrackingUpdate,
} from '@server/interfaces/api/tracking';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import messages from './messages';

export type SaveState = (
  change: Omit<TrackingUpdate, keyof TrackingId>
) => void;

const timestamp = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

const readTimestamp = (value: string) => {
  const [minutes, seconds] = value.split(':').map(Number);
  return minutes * 60 + seconds;
};

function PositionEditor({
  positionSeconds,
  durationSeconds,
  save,
}: {
  positionSeconds: number;
  durationSeconds: number;
  save: SaveState;
}) {
  const intl = useIntl();
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="card-stack"
      onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        const position = readTimestamp(String(values.get('position')));
        const duration = readTimestamp(String(values.get('duration')));
        setInvalid(position >= duration);
        if (position < duration) {
          save({
            status: 'watching',
            positionSeconds: position,
            durationSeconds: duration,
          });
        }
      }}
    >
      <div className="app-action-row" data-action-placement="leading">
        <label className="card-table-heading">
          {intl.formatMessage(messages.position)}
          <input
            type="text"
            name="position"
            size={7}
            required
            pattern="[0-9]{1,4}:[0-5][0-9]"
            defaultValue={timestamp(positionSeconds)}
          />
        </label>
        <label className="card-table-heading">
          {intl.formatMessage(messages.duration)}
          <input
            type="text"
            name="duration"
            size={7}
            required
            pattern="[0-9]{1,4}:[0-5][0-9]"
            defaultValue={durationSeconds ? timestamp(durationSeconds) : ''}
          />
        </label>
        <Button type="submit" buttonType="primary">
          {intl.formatMessage(messages.progress)}
        </Button>
      </div>
      {invalid && (
        <p role="alert" className="page-error-message">
          {intl.formatMessage(messages.progressError)}
        </p>
      )}
    </form>
  );
}

function Episodes({
  item,
  today,
  save,
}: {
  item: TrackingTitle;
  today: string;
  save: SaveState;
}) {
  const intl = useIntl();
  const [choice, setChoice] = useState<number>();
  const season =
    choice ??
    item.resumeEpisode?.season ??
    item.nextEpisode?.season ??
    item.episodes[0].season;
  const episodes = item.episodes.filter((entry) => entry.season === season);
  const aired = episodes.every(
    (entry) => entry.airDate && entry.airDate <= today
  );
  return (
    <section className="card-stack">
      <div className="app-action-row" data-action-placement="leading">
        <label className="card-table-heading">
          {intl.formatMessage(messages.episodes)}
          <select
            value={season}
            onChange={(event) => setChoice(Number(event.target.value))}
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
            {intl.formatMessage(messages.markSeason)}
          </Button>
        )}
      </div>
      <ul className="card-list">
        {episodes.map(
          ({
            episode,
            watched,
            name,
            airDate,
            positionSeconds,
            durationSeconds,
          }) => {
            const label = intl.formatMessage(messages.episode, {
              season,
              episode,
            });
            const action = intl.formatMessage(
              watched ? messages.markUnwatched : messages.markWatched
            );
            return (
              <li key={episode} className="card-stack">
                <div
                  className="app-action-row"
                  data-action-placement="distributed"
                >
                  <span className="card-table-value" data-wrap="true">
                    {watched ? '✓' : '–'} {label} · {name}
                    {airDate && (
                      <time dateTime={airDate}>
                        {' '}
                        ·{' '}
                        {intl.formatDate(airDate, {
                          timeZone: 'UTC',
                          dateStyle: 'medium',
                        })}
                      </time>
                    )}
                  </span>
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
                {!watched && airDate && airDate <= today && (
                  <details>
                    <summary className="card-subheading">
                      {intl.formatMessage(
                        positionSeconds ? messages.resume : messages.progress,
                        { position: timestamp(positionSeconds) }
                      )}
                    </summary>
                    <PositionEditor
                      key={`${season}-${episode}-${positionSeconds}-${durationSeconds}`}
                      positionSeconds={positionSeconds}
                      durationSeconds={durationSeconds}
                      save={(change) => save({ ...change, season, episode })}
                    />
                  </details>
                )}
              </li>
            );
          }
        )}
      </ul>
    </section>
  );
}

export default function Playback({
  item,
  today,
  save,
}: {
  item: TrackingTitle;
  today: string;
  save: SaveState;
}) {
  const intl = useIntl();
  const [showEpisodes, setShowEpisodes] = useState(false);
  const [editing, setEditing] = useState(false);
  const next = item.nextEpisode;
  const current: TrackingEpisode | undefined = item.resumeEpisode ?? next;
  const movie = item.mediaType === 'movie';
  const watched = movie && item.status === 'watched';
  const coordinate = current && {
    season: current.season,
    episode: current.episode,
  };
  const code = coordinate && intl.formatMessage(messages.episode, coordinate);
  const playable = movie || (current?.airDate && current.airDate <= today);
  const { positionSeconds, durationSeconds } = current ?? item;
  const label = code
    ? intl.formatMessage(messages.markEpisode, { episode: code })
    : intl.formatMessage(
        watched ? messages.markUnwatched : messages.markWatched
      );
  return (
    <>
      {item.resumeEpisode &&
        (current?.season !== next?.season ||
          current?.episode !== next?.episode) && (
          <p className="card-subheading">
            {intl.formatMessage(messages.now, { episode: code })} ·{' '}
            {item.resumeEpisode.name}
          </p>
        )}
      {next && (
        <p className="card-subheading">
          {intl.formatMessage(messages.next, {
            episode: intl.formatMessage(messages.episode, {
              season: next.season,
              episode: next.episode,
            }),
          })}{' '}
          · {next.name}
          {next.airDate &&
            next.airDate > today &&
            ` · ${intl.formatDate(next.airDate, { timeZone: 'UTC', dateStyle: 'medium' })}`}
        </p>
      )}
      {playable && !watched && positionSeconds > 0 && (
        <>
          <span className="card-table-value">
            {intl.formatMessage(messages.resume, {
              position: timestamp(positionSeconds),
            })}
          </span>
          {durationSeconds > 0 && (
            <div className="app-progress-track" aria-hidden="true">
              <div
                className="app-progress-fill"
                style={{
                  width: `${Math.min(100, (100 * positionSeconds) / durationSeconds)}%`,
                }}
              />
            </div>
          )}
        </>
      )}
      <div className="app-action-row" data-action-placement="leading">
        {playable && (
          <Button
            buttonType={watched ? 'default' : 'success'}
            aria-label={`${label} · ${item.title}`}
            onClick={() =>
              save({ ...coordinate, status: watched ? 'planned' : 'watched' })
            }
          >
            {label}
          </Button>
        )}
        {watched && (
          <Button onClick={() => save({ status: 'watched', rewatch: true })}>
            {intl.formatMessage(messages.rewatch)}
          </Button>
        )}
        {playable && !watched && (
          <Button aria-expanded={editing} onClick={() => setEditing(!editing)}>
            {intl.formatMessage(messages.editProgress)}
          </Button>
        )}
        {item.episodes.length > 0 && (
          <Button
            aria-expanded={showEpisodes}
            onClick={() => setShowEpisodes(!showEpisodes)}
          >
            {intl.formatMessage(messages.episodes)}
          </Button>
        )}
      </div>
      {editing && playable && !watched && (
        <PositionEditor
          key={`${code}-${positionSeconds}-${durationSeconds}`}
          positionSeconds={positionSeconds}
          durationSeconds={durationSeconds}
          save={(change) => save({ ...change, ...coordinate })}
        />
      )}
      {showEpisodes && item.episodes.length > 0 && (
        <Episodes item={item} today={today} save={save} />
      )}
    </>
  );
}
