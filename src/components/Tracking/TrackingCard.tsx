import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import Modal from '@app/components/Common/Modal';
import usePersius from '@app/components/Persius/usePersius';
import TitleCard from '@app/components/TitleCard';
import globalMessages from '@app/i18n/globalMessages';
import { getSafeHttpsHref } from '@app/utils/safeUrl';
import { EllipsisHorizontalIcon, StarIcon } from '@heroicons/react/24/outline';
import type {
  TrackingTitle,
  TrackingUpdate,
} from '@server/interfaces/api/tracking';
import Link from 'next/link';
import { useIntl } from 'react-intl';
import messages from './messages';
import Playback, { Episodes, WatchedAction, type SaveState } from './Playback';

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
  onOpen,
  onRefresh,
}: CardProps & {
  onOpen: () => void;
  onRefresh: () => void;
}) {
  const intl = useIntl();
  const persius = usePersius();
  const { mediaType, tmdbId, title } = item;
  const save: SaveState = (change) =>
    onUpdate({ mediaType, tmdbId, ...change });
  const options = intl.formatMessage(messages.options);
  return (
    <article
      aria-label={title}
      className="poster-layout card-stack"
      data-media-type={mediaType}
    >
      <TitleCard
        key={String(item.inWatchlist)}
        id={tmdbId}
        mediaType={mediaType}
        title={title}
        image={item.posterPath}
        isAddedToWatchlist={item.inWatchlist}
        mutateParent={onRefresh}
        requestable={false}
      />
      {!persius && (
        <h3
          className="card-title detail-summary-title"
          data-title-weight="regular"
        >
          <Link href={`/${mediaType}/${tmdbId}`} prefetch={false} title={title}>
            {title}
          </Link>
        </h3>
      )}
      <fieldset
        disabled={busy}
        className="app-action-row"
        data-action-placement="leading"
      >
        <WatchedAction item={item} today={today} save={save} />
        <Button
          buttonSize="sm"
          iconOnly
          title={options}
          aria-label={options}
          aria-haspopup="dialog"
          onClick={onOpen}
        >
          <EllipsisHorizontalIcon aria-hidden="true" />
        </Button>
      </fieldset>
      <Playback item={item} />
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
  const { mediaType, tmdbId, status, episodes } = item;
  const save: SaveState = (change) =>
    onUpdate({ mediaType, tmdbId, ...change });
  return (
    <Modal
      title={item.title}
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
        <div className="app-filter-row">
          <label className="card-table-heading">
            {intl.formatMessage(messages.rating)}
            <select
              name="rating"
              value={item.rating ?? 0}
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
          </label>
          <Button
            buttonType={item.favourite ? 'warning' : 'default'}
            aria-pressed={item.favourite}
            onClick={() => save({ favourite: !item.favourite })}
          >
            <StarIcon aria-hidden="true" />
            {intl.formatMessage(messages.favourite)}
          </Button>
          {mediaType === 'movie' && status === 'watched' && (
            <Button onClick={() => save({ status: 'watched', rewatch: true })}>
              {intl.formatMessage(messages.rewatch)}
            </Button>
          )}
        </div>
        <div className="app-action-row" data-action-placement="leading">
          <Button
            buttonType={item.inWatchlist ? 'danger' : 'primary'}
            onClick={() => onWatchlistChange(item)}
          >
            {intl.formatMessage(
              item.inWatchlist ? messages.remove : messages.add
            )}
          </Button>
        </div>
      </fieldset>
    </Modal>
  );
}
