import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import PageErrorMessage from '@app/components/Common/PageErrorMessage';
import ThreeItemScroll from '@app/components/Common/ThreeItemScroll';
import Tooltip from '@app/components/Common/Tooltip';
import { ArrowPathIcon, HeartIcon } from '@heroicons/react/24/outline';
import { HeartIcon as SolidHeartIcon } from '@heroicons/react/24/solid';
import type {
  TrackingDetailsResponse,
  TrackingTitle,
} from '@server/interfaces/api/tracking';
import { useId } from 'react';
import { useIntl } from 'react-intl';
import Episodes from './Episodes';
import messages from './messages';
import Playback, { WatchedAction } from './Playback';
import type { TitleTracker } from './useTitleTracking';

function TitleHistory({ data }: { data: TrackingDetailsResponse }) {
  const intl = useIntl();
  const { history, plays, timeZone } = data;
  if (!history.length) return null;
  const label = intl.formatMessage(messages.history);
  return (
    <details>
      <summary className="card-table-value" data-wrap="true">
        {intl.formatMessage(messages.lastWatched, {
          date: intl.formatDate(history[0].occurredAt, {
            timeZone,
            dateStyle: 'medium',
          }),
        })}
        {' · '}
        {intl.formatMessage(messages.plays, { plays })}
      </summary>
      <ThreeItemScroll label={label}>
        {history.map((entry, index) => (
          <p key={index} className="card-table-value" data-wrap="true">
            {entry.episode &&
              intl.formatMessage(messages.episode, {
                season: entry.season,
                episode: entry.episode,
              }) + ' · '}
            <time dateTime={entry.occurredAt}>
              {intl.formatDate(entry.occurredAt, {
                timeZone,
                dateStyle: 'medium',
                timeStyle: entry.source === 'manual' ? undefined : 'short',
              })}
            </time>
            {' · '}
            {intl.formatMessage(
              entry.source === 'manual'
                ? messages.manualEntry
                : entry.source === 'fixture'
                  ? messages.fixture
                  : messages.plexEntry
            )}
          </p>
        ))}
      </ThreeItemScroll>
    </details>
  );
}

type Props = { tracking: TitleTracker };

export function PersonalRating({ tracking }: Props) {
  const intl = useIntl();
  const ratingId = useId();
  const { data, disabled, save } = tracking;
  if (!data) return null;
  return (
    <div className="media-fact-row">
      <label className="card-table-heading" htmlFor={ratingId}>
        {intl.formatMessage(messages.rating)}
      </label>
      <div>
        <select
          className="compact-control"
          id={ratingId}
          name="rating"
          disabled={disabled}
          value={data.item.rating ?? 0}
          onChange={(event) =>
            save({ rating: Number(event.target.value) || null })
          }
        >
          <option value={0}>{intl.formatMessage(messages.unrated)}</option>
          {Array.from({ length: 10 }, (_, i) => (
            <option key={i} value={i + 1}>
              {i + 1}/10
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function TitleActions({ tracking }: Props) {
  const intl = useIntl();
  const { data, disabled, save } = tracking;
  if (!data) return null;
  const { item, today } = data;
  const Heart = item.favourite ? SolidHeartIcon : HeartIcon;
  const favourite = intl.formatMessage(messages.favourite);
  const rewatch = intl.formatMessage(messages.rewatch);
  return (
    <>
      {item.mediaType === 'movie' && (
        <>
          <WatchedAction
            item={item}
            today={today}
            save={save}
            busy={disabled}
            inline
          />
          {item.status === 'watched' && (
            <Tooltip content={rewatch}>
              <Button
                buttonSize="sm"
                iconOnly
                aria-label={rewatch}
                disabled={disabled}
                onClick={() => save({ status: 'watched', rewatch: true })}
              >
                <ArrowPathIcon aria-hidden="true" />
              </Button>
            </Tooltip>
          )}
        </>
      )}
      <Tooltip content={favourite}>
        <Button
          buttonSize="sm"
          iconOnly
          aria-label={favourite}
          buttonType={item.favourite ? 'warning' : 'default'}
          aria-pressed={item.favourite}
          disabled={disabled}
          onClick={() => save({ favourite: !item.favourite })}
        >
          <Heart aria-hidden="true" />
        </Button>
      </Tooltip>
    </>
  );
}

export function PersonalStatus({ item }: { item: TrackingTitle }) {
  const intl = useIntl();
  if (item.status === 'planned' && !item.inWatchlist) return null;
  return (
    <Badge badgeType={item.status === 'watched' ? 'success' : 'primary'}>
      {intl.formatMessage(messages[item.status])}
    </Badge>
  );
}

export function EpisodeCount({ item }: { item: TrackingTitle }) {
  const intl = useIntl();
  return (
    <span className="card-table-value" data-wrap="true">
      {intl.formatMessage(messages.watchedCount, {
        watched: item.episodes.filter((e) => e.watched).length,
        total: item.episodes.length,
      })}
    </span>
  );
}

// The original theme already has a status strip and an Episodes fact.
export function ViewingActivity({
  tracking,
  showSummary = true,
}: Props & { showSummary?: boolean }) {
  const { data, disabled, save } = tracking;
  if (!data) return null;
  const { item, today } = data;
  const hasPosition = !!(
    item.nextEpisode ||
    item.resumeEpisode ||
    item.positionSeconds > 0
  );
  const showCount = showSummary && item.episodes.length > 0;
  const showStatus =
    showSummary && (item.inWatchlist || item.status !== 'planned');
  if (!hasPosition && !data.history.length && !showCount && !showStatus)
    return null;
  return (
    <div className="media-fact-row detail-card-heading-spacing">
      {showStatus && <PersonalStatus item={item} />}
      {showCount && <EpisodeCount item={item} />}
      {hasPosition && (
        <div className="media-fact-row">
          <Playback item={item} inline />
          {item.mediaType === 'tv' && (
            <WatchedAction
              item={item}
              today={today}
              save={save}
              busy={disabled}
              inline
            />
          )}
        </div>
      )}
      <TitleHistory data={data} />
    </div>
  );
}

export function TrackingNotice({ tracking }: Props) {
  const intl = useIntl();
  const { error, data, retry, busy } = tracking;
  if (!error && !data?.partial) return null;
  return (
    <PageErrorMessage
      title={intl.formatMessage(error ? messages.loadError : messages.partial)}
      severity={error ? 'error' : 'warning'}
      retry={{
        onClick: retry,
        tooltip: intl.formatMessage(messages.retry),
        busy,
      }}
    />
  );
}

export function PersonalEpisodes({
  tracking,
  hidden = false,
}: Props & { hidden?: boolean }) {
  const { data, save, disabled } = tracking;
  if (!data?.item.episodes.length) return null;
  return (
    <div hidden={hidden}>
      <fieldset
        className="card-list card-spacing-before"
        disabled={disabled || hidden}
      >
        <Episodes
          key={data.item.tmdbId}
          partial={data.partial}
          item={data.item}
          today={data.today}
          save={save}
        />
      </fieldset>
    </div>
  );
}
