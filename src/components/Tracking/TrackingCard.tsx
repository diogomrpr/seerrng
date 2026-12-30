import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import CoverImage from '@app/components/Common/CoverImage';
import globalMessages from '@app/i18n/globalMessages';
import { getTmdbPosterImageUrl } from '@app/utils/imageCache';
import { getSafeHttpsHref } from '@app/utils/safeUrl';
import type {
  TrackingTitle,
  TrackingUpdate,
} from '@server/interfaces/api/tracking';
import Link from 'next/link';
import { useIntl } from 'react-intl';
import messages from './messages';
import Playback, { type SaveState } from './Playback';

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

interface CardProps {
  item: TrackingTitle;
  today: string;
  region: string;
  busy: boolean;
  onUpdate: (update: TrackingUpdate) => void;
  onWatchlistChange: (item: TrackingTitle) => void;
}

export default function TrackingCard({
  item,
  today,
  region,
  busy,
  onUpdate,
  onWatchlistChange,
}: CardProps) {
  const intl = useIntl();
  const { mediaType, tmdbId, title, status, episodes } = item;
  const save: SaveState = (change) =>
    onUpdate({ mediaType, tmdbId, ...change });
  const href = `/${mediaType}/${tmdbId}`;
  return (
    <article
      className="app-card-sub card-layout refreshed-inset-surface card-stack"
      aria-label={title}
    >
      <div className="media-choice-card">
        {item.posterPath && (
          <CoverImage
            type="tmdb"
            src={getTmdbPosterImageUrl(item.posterPath, 'w154')}
            alt=""
          />
        )}
        <div data-card-part="body">
          <h3 className="card-title catalog-item-title">
            <Link href={href} prefetch={false}>
              {title}
            </Link>
          </h3>
          <div className="media-fact-row">
            <Badge badgeType={status === 'watched' ? 'success' : 'primary'}>
              {intl.formatMessage(messages[status])}
            </Badge>
            {item.favourite && (
              <Badge badgeType="warning">
                {intl.formatMessage(messages.favourite)}
              </Badge>
            )}
            {item.rating && <Badge>{item.rating}/10</Badge>}
            {episodes.length > 0 && (
              <span className="card-table-value" data-wrap="true">
                {intl.formatMessage(messages.watchedCount, {
                  watched: episodes.filter((entry) => entry.watched).length,
                  total: episodes.length,
                })}
              </span>
            )}
          </div>
        </div>
      </div>
      <fieldset className="card-stack" disabled={busy}>
        <Playback item={item} today={today} save={save} />
        <Offers item={item} region={region} />
        <details className="card-stack">
          <summary className="card-subheading">
            {intl.formatMessage(messages.options)}
          </summary>
          <div className="app-action-row" data-action-placement="leading">
            <label className="card-table-heading">
              {intl.formatMessage(globalMessages.status)}
              <select
                value={status}
                onChange={(event) =>
                  save({
                    status: event.target.value as TrackingTitle['status'],
                  })
                }
              >
                {(
                  [
                    'planned',
                    'watching',
                    'paused',
                    'dropped',
                    'watched',
                  ] as const
                ).map((value) => (
                  <option
                    key={value}
                    value={value}
                    disabled={value === 'watched' && mediaType === 'tv'}
                  >
                    {intl.formatMessage(messages[value])}
                  </option>
                ))}
              </select>
            </label>
            <label className="card-table-heading">
              {intl.formatMessage(messages.rating)}
              <select
                value={item.rating ?? ''}
                onChange={(event) =>
                  save({ rating: Number(event.target.value) || null })
                }
              >
                <option value="">{intl.formatMessage(messages.unrated)}</option>
                {Array.from({ length: 10 }, (_, index) => (
                  <option key={index} value={index + 1}>
                    {index + 1}/10
                  </option>
                ))}
              </select>
            </label>
            <Button
              buttonType={item.favourite ? 'warning' : 'default'}
              aria-pressed={item.favourite}
              onClick={() => save({ favourite: !item.favourite })}
            >
              {intl.formatMessage(messages.favourite)}
            </Button>
            <Button
              buttonType={item.inWatchlist ? 'danger' : 'primary'}
              onClick={() => onWatchlistChange(item)}
            >
              {intl.formatMessage(
                item.inWatchlist ? messages.remove : messages.add
              )}
            </Button>
          </div>
        </details>
      </fieldset>
    </article>
  );
}
