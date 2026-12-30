import Badge from '@app/components/Common/Badge';
import CachedImage from '@app/components/Common/CachedImage';
import LiveTvButton from '@app/components/LiveTv/LiveTvButton';
import messages from '@app/components/Tracking/messages';
import {
  liveTvAiringsKey,
  useLiveTvStatus,
  type LiveTvAiring,
} from '@app/hooks/useLiveTv';
import useSettings from '@app/hooks/useSettings';
import { Permission, useUser } from '@app/hooks/useUser';
import { planning } from '@app/utils/planningMessages';
import { getSafeHttpsHref } from '@app/utils/safeUrl';
import { getViewerAvailabilityPresentation } from '@app/utils/viewerAvailabilityPresentation';
import { MediaStatus } from '@server/constants/media';
import type {
  TrackingDetailsResponse,
  TrackingTitle,
} from '@server/interfaces/api/tracking';
import type { WatchProviders } from '@server/models/common';
import type { MovieDetails } from '@server/models/Movie';
import type { TvDetails } from '@server/models/Tv';
import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

type Offer = TrackingTitle['providers'][number] & {
  id?: number;
  logoPath?: string;
};

function regionalOffers(listing?: WatchProviders, item?: TrackingTitle) {
  const offers = new Map<string, Offer>();
  for (const [kind, providers] of [
    ['subscription', listing?.flatrate],
    ['buy', listing?.buy],
  ] as const) {
    for (const provider of providers ?? []) {
      offers.set(`${kind}:${provider.name}`, {
        ...provider,
        kind,
        subscribed: false,
      });
    }
  }
  // Only an exact match in the same region and purchase category may
  // associate a provider's logo and local device ID with an account offer.
  if (item?.availabilityKnown) {
    for (const offer of item.providers) {
      const key = `${offer.kind}:${offer.name}`;
      offers.set(key, { ...offers.get(key), ...offer });
    }
  }
  return [...offers.values()];
}

export default function AccessOptions({
  data,
  mediaType,
  titles,
  factLabel,
  tracking,
}: {
  data: MovieDetails | TvDetails;
  mediaType: 'movie' | 'tv';
  titles: string[];
  factLabel?: string;
  tracking?: TrackingDetailsResponse;
}) {
  const intl = useIntl();
  const { user, hasPermission } = useUser();
  const { currentSettings } = useSettings();
  const { data: status } = useLiveTvStatus();
  const { data: guide } = useSWR<{ airings: LiveTvAiring[] }>(
    status?.configured ? liveTvAiringsKey(titles) : null,
    { refreshInterval: 60000 }
  );
  const snapshot =
    tracking?.item.mediaType === mediaType && tracking.item.tmdbId === data.id
      ? tracking
      : undefined;
  const region = (
    user?.settings?.streamingRegion ||
    currentSettings.streamingRegion ||
    snapshot?.region ||
    'PT'
  ).toUpperCase();
  const item =
    snapshot?.region.toUpperCase() === region ? snapshot.item : undefined;
  const listing = data.watchProviders?.find(
    (entry) => entry.iso_3166_1.toUpperCase() === region
  );
  const key = JSON.stringify(['providers', user?.id, region]);
  const [saved, update] = useState<{ key: string; ids: number[] }>({
    key: '',
    ids: [],
  });
  const [error, fail] = useState(false);
  useEffect(() => {
    if (!user?.id) return;
    try {
      const ids = JSON.parse(localStorage.getItem(key) || '[]');
      update({
        key,
        ids: Array.isArray(ids) ? ids.filter(Number.isSafeInteger) : [],
      });
    } catch {
      fail(true);
    }
  }, [key, user?.id]);
  const selected = saved.key === key ? saved.ids : [];
  function toggle(id: number) {
    const ids = selected.includes(id)
      ? selected.filter((item) => item !== id)
      : [...selected, id];
    update({ key, ids });
    try {
      localStorage.setItem(key, JSON.stringify(ids));
      fail(false);
    } catch {
      fail(true);
    }
  }
  const movie = mediaType === 'movie';
  const canView = hasPermission(
    [
      Permission.REQUEST,
      movie ? Permission.REQUEST_MOVIE : Permission.REQUEST_TV,
    ],
    { type: 'or' }
  );
  const fourK =
    (movie
      ? currentSettings.movie4kEnabled
      : currentSettings.series4kEnabled) &&
    hasPermission(
      [
        Permission.REQUEST_4K,
        movie ? Permission.REQUEST_4K_MOVIE : Permission.REQUEST_4K_TV,
      ],
      { type: 'or' }
    );
  const copies = [false, true].filter((hi) => {
    if (!canView || (hi && !fourK)) return false;
    const state = hi ? data.mediaInfo?.status4k : data.mediaInfo?.status;
    return (
      (state === MediaStatus.AVAILABLE ||
        state === MediaStatus.PARTIALLY_AVAILABLE) &&
      !getViewerAvailabilityPresentation(
        state,
        currentSettings.otherUsersAvailability,
        data.mediaInfo?.viewerRequestCoverage?.[hi ? 'fourK' : 'standard']
      ).hidePlayback
    );
  });
  const offers = regionalOffers(listing, item);
  const onDevice = (offer: Offer) =>
    offer.id !== undefined && selected.includes(offer.id);
  const providers = offers
    .filter((offer) => offer.kind === 'subscription')
    .sort((a, b) => Number(onDevice(b)) - Number(onDevice(a)));
  const transactions = offers.filter((offer) => offer.kind !== 'subscription');
  const next = guide?.airings
    .filter((a) => Date.parse(a.stop) > Date.now())
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
  if (!user || (!copies.length && !offers.length && !next && !item))
    return null;

  const href = getSafeHttpsHref(
    item?.link ??
      listing?.link ??
      (listing
        ? `https://www.themoviedb.org/${mediaType}/${data.id}/watch?locale=${encodeURIComponent(region)}`
        : undefined)
  );
  const link =
    href && /^https:\/\/(www\.)?themoviedb\.org\//i.test(href)
      ? href
      : undefined;
  const deviceLabel = 'Select services you have on this device.';
  const subscription = ({ id, name, subscribed, logoPath }: Offer) => (
    <label key={name} className="media-fact-row" title={name}>
      {id !== undefined && (
        <input
          type="checkbox"
          aria-label={`${deviceLabel} ${name}`}
          title={deviceLabel}
          checked={selected.includes(id)}
          onChange={() => toggle(id)}
        />
      )}
      <span className="card-table-value" data-wrap="true">
        {(subscribed || !factLabel || !logoPath) && (
          <Badge badgeType={subscribed ? 'success' : 'light'}>
            {intl.formatMessage(
              subscribed ? messages.included : messages.subscription
            )}
          </Badge>
        )}{' '}
        {(!factLabel || !logoPath) && name}
      </span>
      {factLabel && logoPath && (
        <span className="upstream-streaming-provider" title={name}>
          <CachedImage
            type="tmdb"
            src={`https://image.tmdb.org/t/p/w45/${logoPath}`}
            alt={name}
            width={32}
            height={32}
          />
        </span>
      )}
    </label>
  );
  const purchases = (
    <div className="media-fact-row">
      {transactions.map(({ name, kind }) => (
        <span
          key={`${kind}:${name}`}
          className="card-table-value"
          data-wrap="true"
        >
          <Badge badgeType="light">{intl.formatMessage(messages[kind])}</Badge>{' '}
          {name}
        </span>
      ))}
    </div>
  );
  const content = (
    <>
      {copies.length > 0 && (
        <p>
          {intl.formatMessage(planning.library)}
          {copies.map((hi) => (hi ? '4K' : 'Standard')).join(', ')}.{' '}
          {movie
            ? intl.formatMessage(planning.usePlay)
            : intl.formatMessage(planning.chooseSeason)}
        </p>
      )}
      {providers.length > 0 && (
        <>
          {!factLabel && providers.some(({ id }) => id !== undefined) && (
            <p>
              {deviceLabel} Check the title and language in the service before
              relying on it.
            </p>
          )}
          {factLabel ? (
            providers.map(subscription)
          ) : (
            <div className="app-action-row">{providers.map(subscription)}</div>
          )}
          {error && <p role="alert">These choices could not be saved.</p>}
        </>
      )}
      {transactions.length > 0 &&
        (providers.length ? (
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
            {purchases}
          </details>
        ) : (
          purchases
        ))}
      {offers.length ? (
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
      ) : (
        item && (
          <p className="card-table-value" data-wrap="true">
            {intl.formatMessage(messages.unknown, { region })}
          </p>
        )
      )}
      {next && (
        <>
          <p>
            Guide match · {next.channelName} ·{' '}
            {new Date(next.start).toLocaleString()}. Check the programme before
            recording.
          </p>
          <LiveTvButton
            mediaType={mediaType}
            titles={titles}
            tmdbId={data.id}
          />
        </>
      )}
    </>
  );
  if (factLabel)
    return (
      <div className="upstream-media-fact">
        <dt>{factLabel}</dt>
        <dd>{content}</dd>
      </div>
    );
  return (
    <details className="app-card-main card-layout">
      <summary>
        Ways to watch ·{' '}
        {copies.length
          ? intl.formatMessage(planning.inLibrary)
          : providers.some((p) => p.subscribed || onDevice(p))
            ? intl.formatMessage(planning.listed)
            : next
              ? intl.formatMessage(planning.airing)
              : intl.formatMessage(planning.checkStreaming)}
      </summary>
      {content}
    </details>
  );
}
