import type { User } from '@server/entity/User';
import type { TrackingId } from '@server/interfaces/api/tracking';
import { isMediaTypeEnabledForUser } from '@server/lib/mediaAccess';
import { getSettings } from '@server/lib/settings';
import type { PlexEvent } from './plex';
import { titleKey } from './state';

// Explicit loopback preview only. Never mix fixtures with a configured server.
export function previewTitles(user: User) {
  if (
    process.env.SEERR_TRACKING_PREVIEW !== '1' ||
    process.env.HOST !== '127.0.0.1' ||
    user.id !== 1 ||
    getSettings().plex.machineId ||
    user.plexId
  )
    return [];
  const examples: (TrackingId & { title: string })[] = [
    { mediaType: 'tv', tmdbId: 107113, title: 'Only Murders in the Building' },
    { mediaType: 'movie', tmdbId: 157336, title: 'Interstellar' },
    { mediaType: 'tv', tmdbId: 130853, title: 'Bad Monkey' },
    { mediaType: 'tv', tmdbId: 1396, title: 'Breaking Bad' },
    { mediaType: 'movie', tmdbId: 27205, title: 'Inception' },
  ];
  return examples.filter((item) =>
    isMediaTypeEnabledForUser(user, item.mediaType)
  );
}

export function previewPull(titles: TrackingId[]) {
  const keys = new Set(titles.map(titleKey));
  const events: PlexEvent[] = [
    {
      mediaType: 'tv',
      tmdbId: 107113,
      season: 1,
      episode: 1,
      status: 'watched',
      externalId: 'sample-first',
    },
    {
      mediaType: 'tv',
      tmdbId: 107113,
      season: 1,
      episode: 2,
      status: 'watching',
      positionSeconds: 622,
      durationSeconds: 2100,
      externalId: 'sample-second',
    },
    {
      mediaType: 'movie',
      tmdbId: 157336,
      status: 'watching',
      positionSeconds: 2560,
      durationSeconds: 10140,
      externalId: 'sample-movie',
    },
    {
      mediaType: 'tv',
      tmdbId: 130853,
      season: 1,
      episode: 1,
      status: 'watched',
      externalId: 'sample-monkey',
    },
  ];
  const matched = events.filter((event) => keys.has(titleKey(event)));
  return {
    events: matched,
    skipped: keys.size - new Set(matched.map(titleKey)).size,
  };
}
