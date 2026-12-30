import PlexAPI, { type PlexMetadata } from '@server/api/plexapi';
import { MediaType } from '@server/constants/media';
import { MetadataProviderType } from '@server/constants/metadata';
import { MediaServerType } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import type { User } from '@server/entity/User';
import type { TrackingId } from '@server/interfaces/api/tracking';
import { getConfigurationAuthorityKey } from '@server/lib/configurationAdmission';
import { isMediaCategoryEnabled } from '@server/lib/mediaCategories';
import {
  matchesPlexIdentity,
  resolvePlexServerToken,
} from '@server/lib/mediaServerAvailability';
import {
  assertMediaServerUserAuthorityCurrent,
  captureMediaServerUserAuthority,
} from '@server/lib/mediaServerUserAuthority';
import { getPlaybackMediaRootId } from '@server/lib/playbackMediaRoot';
import { getSettings, type PlexSettings } from '@server/lib/settings';
import { hasHttpStatus } from '@server/utils/httpError';

export interface PlexEvent extends TrackingId {
  season?: number;
  episode?: number;
  status: 'watched' | 'watching';
  positionSeconds?: number;
  durationSeconds?: number;
  occurredAt?: string;
  externalId: string;
}

const validKey = (key?: string): key is string =>
  !!key && /^[1-9]\d{0,19}$/.test(key);

const observation = (
  title: TrackingId,
  item: PlexMetadata
): PlexEvent | undefined => {
  const tv = title.mediaType === 'tv';
  if (
    tv &&
    (item.type !== 'episode' ||
      !validKey(item.ratingKey) ||
      !Number.isSafeInteger(item.parentIndex) ||
      !item.parentIndex ||
      item.parentIndex < 1 ||
      item.parentIndex > 10_000 ||
      !Number.isSafeInteger(item.index) ||
      item.index < 1 ||
      item.index > 10_000)
  )
    return;

  // Plex reports offsets and durations in milliseconds, lastViewedAt in seconds.
  const positionSeconds = Math.floor((item.viewOffset ?? 0) / 1000);
  const durationSeconds = Math.ceil(
    (item.duration || item.Media?.[0]?.duration || 0) / 1000
  );
  const hasProgress =
    positionSeconds > 0 &&
    positionSeconds < durationSeconds &&
    durationSeconds <= 604_800;
  const watched = item.viewCount > 0;
  if (!watched && !hasProgress) return;

  // A snapshot is one observation, even if Plex reports multiple older plays.
  // Never synthesize missing watch dates or treat a cleared offset as an undo.
  const time =
    item.lastViewedAt && item.lastViewedAt <= Date.now() / 1000
      ? item.lastViewedAt
      : undefined;
  const coordinate = tv
    ? { season: item.parentIndex, episode: item.index }
    : {};
  const identity = [
    title.mediaType,
    title.tmdbId,
    coordinate.season,
    coordinate.episode,
  ];
  return {
    ...title,
    ...coordinate,
    ...(time ? { occurredAt: new Date(time * 1000).toISOString() } : {}),
    ...(watched
      ? { status: 'watched' }
      : { status: 'watching', positionSeconds, durationSeconds }),
    externalId: [
      'plex',
      ...identity,
      time ?? 0,
      watched ? 'watched' : 'watching',
      watched ? (time ? 0 : item.viewCount) : positionSeconds,
    ].join(':'),
  };
};

const readTitle = async (
  plex: PlexAPI,
  settings: PlexSettings,
  media: Media
): Promise<PlexEvent[] | undefined> => {
  if (
    (media.mediaType !== MediaType.MOVIE && media.mediaType !== MediaType.TV) ||
    !isMediaCategoryEnabled(media.mediaType)
  )
    return;
  const title: TrackingId = {
    mediaType: media.mediaType,
    tmdbId: media.tmdbId,
  };
  const expectedType = media.mediaType === MediaType.TV ? 'show' : 'movie';
  const keys = new Set(
    [false, true]
      .map((is4k) => getPlaybackMediaRootId(media, MediaServerType.PLEX, is4k))
      .filter(validKey)
  );
  const events = new Map<string, PlexEvent>();
  let visible = false;
  for (const key of keys) {
    try {
      const root = await plex.getMetadata(key);
      const library = settings.libraries.find(
        (entry) =>
          entry.id === root.librarySectionID &&
          entry.enabled &&
          entry.type === expectedType
      );
      if (
        root.ratingKey !== key ||
        root.type !== expectedType ||
        !library ||
        !matchesPlexIdentity(media, root) ||
        (expectedType === 'show' &&
          library.episodeOrderProvider !== MetadataProviderType.TMDB)
      )
        continue;

      const items =
        expectedType === 'show' ? await plex.getAllLeavesMetadata(key) : [root];
      visible = true;
      for (const item of items) {
        if (
          (item.grandparentRatingKey && item.grandparentRatingKey !== key) ||
          (item.librarySectionID && item.librarySectionID !== library.id)
        )
          continue;
        const event = observation(title, item);
        if (!event) continue;
        // Standard and 4K can share a watch or contain different snapshots.
        const coordinate = [event.season, event.episode].join(':');
        const prior = events.get(coordinate);
        if (
          !prior ||
          (event.occurredAt ?? '') > (prior.occurredAt ?? '') ||
          (event.occurredAt === prior.occurredAt &&
            (event.status === 'watched' ||
              (prior.status === 'watching' &&
                (event.positionSeconds ?? 0) > (prior.positionSeconds ?? 0))))
        )
          events.set(coordinate, event);
      }
    } catch (error) {
      // A shared account can see one edition without access to the other.
      if (hasHttpStatus(error, 403) || hasHttpStatus(error, 404)) continue;
      throw error;
    }
  }
  return visible ? [...events.values()] : undefined;
};

/** Read only the caller's scanned watchlist/tracked titles with their own token. */
export async function pullPlex(
  user: User,
  titles: TrackingId[]
): Promise<{ events: PlexEvent[]; skipped: number }> {
  const settings = getSettings();
  const server = structuredClone(settings.plex);
  const configKey = getConfigurationAuthorityKey('plex', settings);
  if (
    settings.main.mediaServerType !== MediaServerType.PLEX ||
    !server.ip ||
    !server.machineId
  )
    throw new Error('Configure Plex before syncing playback.');
  const authority = await captureMediaServerUserAuthority(user.id, 'plex');
  if (!authority.plexToken)
    throw new Error('Link a Plex account before syncing playback.');
  const assertCurrent = async () => {
    await assertMediaServerUserAuthorityCurrent(authority);
    if (getConfigurationAuthorityKey('plex') !== configKey)
      throw new Error('Plex configuration changed during sync.');
  };
  const plex = new PlexAPI({
    plexToken: await resolvePlexServerToken(
      authority.plexToken,
      server.machineId
    ),
    plexSettings: server,
    timeout: 10_000,
  });
  await assertCurrent();
  const status = await plex.getStatus().catch(() => undefined);
  if (status?.MediaContainer.machineIdentifier !== server.machineId)
    throw new Error('The configured Plex server could not be verified.');

  const unique = [
    ...new Map(
      titles.map((title) => [[title.mediaType, title.tmdbId].join(':'), title])
    ).values(),
  ];
  const events: PlexEvent[] = [];
  let skipped = unique.length;
  for (let start = 0; start < unique.length; start += 100) {
    const media = await getRepository(Media).find({
      where: unique.slice(start, start + 100).map(({ mediaType, tmdbId }) => ({
        mediaType: mediaType === 'movie' ? MediaType.MOVIE : MediaType.TV,
        tmdbId,
      })),
      select: {
        mediaType: true,
        tmdbId: true,
        tvdbId: true,
        imdbId: true,
        ratingKey: true,
        ratingKey4k: true,
      },
      loadEagerRelations: false,
      order: { id: 'ASC' },
    });
    for (let index = 0; index < media.length; index += 4) {
      await assertCurrent();
      const results = await Promise.all(
        media
          .slice(index, index + 4)
          .map((item) => readTitle(plex, server, item))
      ).catch(() => {
        // A provider error may carry the request headers, including the token.
        throw new Error('Plex playback metadata could not be read.');
      });
      for (const result of results) {
        if (!result) continue;
        skipped--;
        events.push(...result);
      }
    }
  }
  await assertCurrent();
  return { events, skipped };
}
