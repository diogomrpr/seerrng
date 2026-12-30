import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import PageErrorMessage from '@app/components/Common/PageErrorMessage';
import ThreeItemScroll from '@app/components/Common/ThreeItemScroll';
import useUpstreamTheme from '@app/hooks/useUpstreamTheme';
import { getSafeHttpsHref } from '@app/utils/safeUrl';
import { ArrowPathIcon, HeartIcon } from '@heroicons/react/24/outline';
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

export default function TitleTracking({
  tracking,
}: {
  tracking: TitleTracker;
}) {
  const intl = useIntl();
  const upstream = useUpstreamTheme();
  const ratingId = useId();
  const heading = useId();
  const { active, data, busy, error, retry, save, disabled } = tracking;
  if (!active || (!data && !error)) return null;
  const item = data?.item;
  const episodes = item?.episodes ?? [];
  const watched = episodes.filter((episode) => episode.watched).length;
  const showStatus = item && (item.status !== 'planned' || item.inWatchlist);
  return (
    <section
      className="card-stack card-spacing-before"
      aria-labelledby={heading}
      aria-busy={busy}
      data-testid="title-tracking"
    >
      <div
        className={
          upstream
            ? 'card-stack'
            : 'app-card-inset refreshed-inset-surface card-stack'
        }
      >
        <h2
          id={heading}
          className={upstream ? undefined : 'media-inset-heading'}
        >
          {intl.formatMessage(messages.title)}
        </h2>
        {(error || data?.partial) && (
          <PageErrorMessage
            title={intl.formatMessage(
              error ? messages.loadError : messages.partial
            )}
            severity={error ? 'error' : 'warning'}
            retry={{
              onClick: retry,
              tooltip: intl.formatMessage(messages.retry),
              busy,
            }}
          />
        )}
        {data && item && (
          <fieldset className="card-list" disabled={disabled}>
            {(showStatus || episodes.length > 0 || data.history.length > 0) && (
              <div className="media-fact-row">
                {showStatus && (
                  <Badge
                    badgeType={
                      item.status === 'watched' ? 'success' : 'primary'
                    }
                  >
                    {intl.formatMessage(messages[item.status])}
                  </Badge>
                )}
                {episodes.length > 0 && (
                  <span className="card-table-value">
                    {intl.formatMessage(messages.watchedCount, {
                      watched,
                      total: episodes.length,
                    })}
                  </span>
                )}
                <TitleHistory data={data} />
              </div>
            )}
            {(item.nextEpisode ||
              item.resumeEpisode ||
              item.positionSeconds > 0) && <Playback item={item} />}
            <div className="app-action-row" data-action-placement="leading">
              <WatchedAction
                item={item}
                today={data.today}
                save={save}
                busy={disabled}
                inline
              />
              {item.mediaType === 'movie' && item.status === 'watched' && (
                <Button
                  buttonSize="sm"
                  onClick={() => save({ status: 'watched', rewatch: true })}
                >
                  <ArrowPathIcon aria-hidden="true" />
                  {intl.formatMessage(messages.rewatch)}
                </Button>
              )}
              <Button
                buttonSize="sm"
                buttonType={item.favourite ? 'warning' : 'default'}
                aria-pressed={item.favourite}
                onClick={() => save({ favourite: !item.favourite })}
              >
                <HeartIcon aria-hidden="true" />
                {intl.formatMessage(messages.favourite)}
              </Button>
              <div className="media-fact-row">
                <label className="card-table-heading" htmlFor={ratingId}>
                  {intl.formatMessage(messages.rating)}
                </label>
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
              </div>
            </div>
            <Offers item={item} region={data.region} />
          </fieldset>
        )}
      </div>
      {!upstream && data && item && episodes.length > 0 && (
        <fieldset className="card-list" disabled={disabled}>
          <Episodes
            key={item.tmdbId}
            partial={data.partial}
            item={item}
            today={data.today}
            save={save}
          />
        </fieldset>
      )}
    </section>
  );
}
