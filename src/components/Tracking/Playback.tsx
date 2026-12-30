import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import Tooltip from '@app/components/Common/Tooltip';
import { ArrowUturnLeftIcon, CheckIcon } from '@heroicons/react/24/outline';
import type {
  TrackingTitle,
  TrackingUpdate,
} from '@server/interfaces/api/tracking';
import { useIntl, type IntlShape } from 'react-intl';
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

export function resumePosition(
  intl: IntlShape,
  {
    positionSeconds,
    progressPercent,
  }: Pick<TrackingTitle, 'positionSeconds' | 'progressPercent'>
) {
  if (positionSeconds > 0) return timestamp(positionSeconds);
  if (progressPercent)
    return intl.formatNumber(progressPercent / 100, { style: 'percent' });
}

export function WatchedAction({
  item,
  today,
  save,
  busy,
  inline = false,
}: PlaybackProps & { busy: boolean; inline?: boolean }) {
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
    <Tooltip content={action}>
      <Button
        buttonSize="sm"
        className={inline ? undefined : 'poster-control poster-control-icon'}
        buttonType={watched ? 'default' : 'success'}
        iconOnly={!inline || item.mediaType === 'tv'}
        disabled={busy}
        aria-label={`${action} · ${item.title}`}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          save({ ...coordinate, status: watched ? 'planned' : 'watched' });
        }}
      >
        {watched ? (
          <ArrowUturnLeftIcon aria-hidden="true" />
        ) : (
          <CheckIcon aria-hidden="true" />
        )}
        {inline && item.mediaType === 'movie' && action}
      </Button>
    </Tooltip>
  );
}

export default function Playback({
  item,
  inline = false,
}: {
  item: TrackingTitle;
  inline?: boolean;
}) {
  const intl = useIntl();
  const { nextEpisode: next, resumeEpisode: resume } = item;
  const current = resume ?? next;
  const { positionSeconds, durationSeconds, progressPercent } = current ?? item;
  const position = resumePosition(intl, current ?? item);
  const percent =
    positionSeconds > 0 && durationSeconds > 0
      ? Math.min(100, (positionSeconds / durationSeconds) * 100)
      : progressPercent;
  const different =
    resume &&
    (resume.season !== next?.season || resume.episode !== next?.episode);
  return (
    <div className={inline ? undefined : 'card-spacing-before'}>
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
      {position && (
        <>
          <p className="card-table-value" data-wrap="true">
            {intl.formatMessage(messages.resume, {
              position,
            })}
          </p>
          {!!percent && (
            <div className="app-progress-track" aria-hidden="true">
              <div
                className="app-progress-fill"
                style={{
                  width: `${percent}%`,
                }}
              />
            </div>
          )}
        </>
      )}
      {!next && !resume && !position && (
        <Badge badgeType={item.status === 'watched' ? 'success' : 'primary'}>
          {intl.formatMessage(messages[item.status])}
        </Badge>
      )}
    </div>
  );
}
