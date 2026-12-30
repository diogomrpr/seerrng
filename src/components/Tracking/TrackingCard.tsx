import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import Modal from '@app/components/Common/Modal';
import TitleCard from '@app/components/TitleCard';
import globalMessages from '@app/i18n/globalMessages';
import { getSafeHttpsHref } from '@app/utils/safeUrl';
import { EllipsisHorizontalIcon, StarIcon } from '@heroicons/react/24/outline';
import type {
  TrackingTitle,
  TrackingUpdate,
} from '@server/interfaces/api/tracking';
import { useId } from 'react';
import { useIntl } from 'react-intl';
import Episodes from './Episodes';
import messages from './messages';
import Playback, { WatchedAction, type SaveState } from './Playback';

function Offers({ item, region }: { item: TrackingTitle; region: string }) {
  const intl = useIntl();
  const link = getSafeHttpsHref(item.link);
  if (!item.availabilityKnown || !item.providers.length) {
    return (
      <p className="card-table-value" data-wrap="true">
        {intl.formatMessage(messages.unknown, { region })}
      </p>
    );
  }
  const subscriptions = item.providers.filter(
    ({ kind }) => kind === 'subscription'
  );
  const transactions = item.providers.filter(
    ({ kind }) => kind !== 'subscription'
  );
  const offers = (providers: TrackingTitle['providers']) => (
    <div className="media-fact-row">
      {providers.map(({ name, kind, subscribed }) => (
        <span
          key={`${kind}-${name}`}
          className="card-table-value"
          data-wrap="true"
        >
          <Badge
            badgeType={
              subscribed && kind === 'subscription' ? 'success' : 'light'
            }
          >
            {intl.formatMessage(
              subscribed && kind === 'subscription'
                ? messages.included
                : messages[kind]
            )}
          </Badge>{' '}
          {name}
        </span>
      ))}
    </div>
  );
  return (
    <div>
      {subscriptions.length > 0 && transactions.length > 0 ? (
        <>
          {offers(subscriptions)}
          <details>
            <summary className="card-subheading">
              {[
                ...new Set(
                  transactions.map(({ kind }) =>
                    intl.formatMessage(messages[kind])
                  )
                ),
              ].join(' · ')}
            </summary>
            {offers(transactions)}
          </details>
        </>
      ) : (
        offers(item.providers)
      )}
      <div className="media-metadata-attribution">
        <span className="media-metadata-attribution-label">
          {intl.formatMessage(messages.attribution, { region })}
        </span>
        {link && (
          <a
            className="media-metadata-attribution-link"
            href={link}
            target="_blank"
            rel="noopener noreferrer"
          >
            {intl.formatMessage(messages.tmdb)}
          </a>
        )}
      </div>
    </div>
  );
}

type CardProps = {
  item: TrackingTitle;
  today: string;
  busy: boolean;
  onUpdate: (update: TrackingUpdate) => void;
};

export default function TrackingCard({
  item,
  today,
  busy,
  onUpdate,
  showText,
  onOpen,
  onRefresh,
}: CardProps & {
  showText: boolean;
  onOpen: () => void;
  onRefresh: () => void;
}) {
  const intl = useIntl();
  const { mediaType, tmdbId, title } = item;
  const save: SaveState = (change) =>
    onUpdate({ mediaType, tmdbId, ...change });
  const options = intl.formatMessage(messages.options);
  return (
    <article aria-label={title}>
      <TitleCard
        key={String(item.inWatchlist)}
        id={tmdbId}
        mediaType={mediaType}
        title={title}
        image={item.posterPath}
        showText={showText}
        isAddedToWatchlist={item.inWatchlist}
        mutateParent={onRefresh}
        requestable={false}
        posterActions={{
          quick: (
            <WatchedAction item={item} today={today} save={save} busy={busy} />
          ),
          primary: (
            <Button
              buttonType="primary"
              buttonSize="sm"
              aria-haspopup="dialog"
              disabled={busy}
              onKeyDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onOpen();
              }}
            >
              <EllipsisHorizontalIcon aria-hidden="true" />
              <span>{options}</span>
            </Button>
          ),
        }}
      >
        <Playback item={item} />
      </TitleCard>
    </article>
  );
}

export function TrackingDetails({
  item,
  today,
  busy,
  onUpdate,
  region,
  onClose,
  onWatchlistChange,
}: CardProps & {
  region: string;
  onClose: () => void;
  onWatchlistChange: (item: TrackingTitle) => void;
}) {
  const intl = useIntl();
  const ratingId = useId();
  const { mediaType, tmdbId, status, episodes } = item;
  const save: SaveState = (change) =>
    onUpdate({ mediaType, tmdbId, ...change });
  return (
    <Modal
      title={item.title}
      actionsClass="app-action-row"
      onOk={() => onWatchlistChange(item)}
      okText={intl.formatMessage(
        item.inWatchlist ? messages.remove : messages.add
      )}
      okButtonType={item.inWatchlist ? 'danger' : 'primary'}
      okDisabled={busy}
      onCancel={onClose}
      cancelText={intl.formatMessage(globalMessages.close)}
      trapFocus
    >
      <fieldset disabled={busy} className="card-stack">
        <div className="media-fact-row">
          <Badge badgeType={status === 'watched' ? 'success' : 'primary'}>
            {intl.formatMessage(messages[status])}
          </Badge>
          {episodes.length > 0 && (
            <span className="card-table-value">
              {intl.formatMessage(messages.watchedCount, {
                watched: episodes.filter((e) => e.watched).length,
                total: episodes.length,
              })}
            </span>
          )}
          {item.favourite && (
            <Badge badgeType="warning">
              {intl.formatMessage(messages.favourite)}
            </Badge>
          )}
          {item.rating && <Badge>{item.rating}/10</Badge>}
        </div>
        {episodes.length > 0 && (
          <Episodes item={item} today={today} save={save} />
        )}
        <Offers item={item} region={region} />
        <div>
          <label className="card-table-heading" htmlFor={ratingId}>
            {intl.formatMessage(messages.rating)}
          </label>
          <div className="app-action-row" data-action-placement="leading">
            <div>
              <select
                id={ratingId}
                name="rating"
                value={item.rating ?? 0}
                onChange={(event) =>
                  save({ rating: Number(event.target.value) || null })
                }
              >
                <option value={0}>
                  {intl.formatMessage(messages.unrated)}
                </option>
                {Array.from({ length: 10 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}/10
                  </option>
                ))}
              </select>
            </div>
            <Button
              buttonType={item.favourite ? 'warning' : 'default'}
              aria-pressed={item.favourite}
              onClick={() => save({ favourite: !item.favourite })}
            >
              <StarIcon aria-hidden="true" />
              {intl.formatMessage(messages.favourite)}
            </Button>
            {mediaType === 'movie' && status === 'watched' && (
              <Button
                onClick={() => save({ status: 'watched', rewatch: true })}
              >
                {intl.formatMessage(messages.rewatch)}
              </Button>
            )}
          </div>
        </div>
      </fieldset>
    </Modal>
  );
}
