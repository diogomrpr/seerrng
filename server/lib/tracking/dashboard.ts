import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { Blocklist } from '@server/entity/Blocklist';
import Media from '@server/entity/Media';
import {
  TrackingActivity,
  TrackingPlay,
  TrackingPreferences,
  TrackingState,
} from '@server/entity/Tracking';
import type { User } from '@server/entity/User';
import { Watchlist } from '@server/entity/Watchlist';
import type {
  TrackingDashboard,
  TrackingDetailsResponse,
  TrackingId,
  TrackingTitle,
  TrackingUpdate,
} from '@server/interfaces/api/tracking';
import {
  isMediaTypeEnabledForUser,
  mayAccessVideo,
} from '@server/lib/mediaAccess';
import { getSettings } from '@server/lib/settings';
import {
  getUserVideoMaturityPolicy,
  hasVideoMaturityLimit,
} from '@server/lib/videoMaturityPolicy';
import { mapWithConcurrency } from '@server/utils/concurrency';
import { isHttpNotFoundError } from '@server/utils/httpError';
import { In, LessThan } from 'typeorm';
import { fetchTitle, localDay, offers, type CatalogTitle } from './catalog';
import { previewTitles } from './preview';
import { readStates, recordObservations, titleKey } from './state';

export const trackingPreferences = async (userId: number) => {
  const prefs = await getRepository(TrackingPreferences).findOneBy({ userId });
  return {
    timeZone: prefs?.timeZone ?? 'Europe/Lisbon',
    plexIntervalHours: prefs?.plexIntervalHours ?? 0,
    plexLastSync: prefs?.plexLastSync?.toISOString(),
    plexError: prefs?.plexFailures ? 'sync_failed' : undefined,
  };
};

function regionFor(user: User) {
  return (
    user.settings?.streamingRegion ||
    getSettings().main.streamingRegion ||
    'PT'
  ).toUpperCase();
}

// Batch the local checks once per page. A blocklist entry can outlive
// its media placeholder, and older libraries can have just a blocked status.
export async function trackingAccess(userId: number, titles: TrackingId[]) {
  const where = {
    tmdbId: In(titles.map((title) => title.tmdbId)),
    mediaType: In([MediaType.MOVIE, MediaType.TV]),
  };
  const select = { tmdbId: true, mediaType: true };
  const [policy, blocklist, media] = await Promise.all([
    getUserVideoMaturityPolicy(userId),
    getRepository(Blocklist).find({ where, select, loadEagerRelations: false }),
    getRepository(Media).find({
      where: { ...where, status: MediaStatus.BLOCKLISTED },
      select,
      loadEagerRelations: false,
    }),
  ]);
  const blocked = new Set<string>();
  for (const { mediaType, tmdbId } of [...blocklist, ...media]) {
    if (mediaType === MediaType.MOVIE || mediaType === MediaType.TV)
      blocked.add(titleKey({ mediaType, tmdbId }));
  }
  return { policy, blocked };
}

export async function trackedTitles(user: User) {
  const [list, states] = await Promise.all([
    getRepository(Watchlist).find({
      where: {
        requestedBy: { id: user.id },
        mediaType: In([MediaType.MOVIE, MediaType.TV]),
      },
      select: { tmdbId: true, mediaType: true },
      order: { id: 'DESC' },
      loadEagerRelations: false,
    }),
    readStates(user.id),
  ]);
  const titles = new Map<
    string,
    TrackingId & { inWatchlist: boolean; states: TrackingState[] }
  >();
  for (const entry of list) {
    if (
      !entry.tmdbId ||
      (entry.mediaType !== MediaType.MOVIE && entry.mediaType !== MediaType.TV)
    )
      continue;
    const id = { mediaType: entry.mediaType, tmdbId: entry.tmdbId };
    titles.set(titleKey(id), { ...id, inWatchlist: true, states: [] });
  }
  for (const state of states) {
    const key = titleKey(state);
    const tracked = titles.get(key) ?? {
      mediaType: state.mediaType,
      tmdbId: state.tmdbId,
      inWatchlist: false,
      states: [],
    };
    tracked.states.push(state);
    titles.set(key, tracked);
  }
  return [...titles.values()].filter((item) =>
    isMediaTypeEnabledForUser(user, item.mediaType)
  );
}

const activity = (state?: TrackingState) => state?.observedAt?.getTime() ?? 0;
const lastActivity = (states: TrackingState[]) =>
  states.reduce((last, state) => Math.max(last, activity(state)), 0);

export function projectTitle(
  catalog: CatalogTitle,
  states: TrackingState[],
  inWatchlist: boolean,
  today: string,
  subscriptions: number[]
): TrackingTitle {
  const { mediaType, tmdbId, title, posterPath } = catalog;
  const byCoordinate = new Map(
    states.map((state) => [`${state.season}:${state.episode}`, state])
  );
  const root = byCoordinate.get('0:0');
  let resumeTime = 0;
  let resumeEpisode: TrackingTitle['nextEpisode'];
  const episodes = catalog.episodes.map((entry) => {
    const row = byCoordinate.get(`${entry.season}:${entry.episode}`);
    if (!row) return entry;
    const episode = {
      ...entry,
      progressPercent: row.progressPercent ?? undefined,
      watched: row.status === 'watched',
      positionSeconds: row.positionSeconds,
      durationSeconds: row.durationSeconds,
    };
    if (
      row.status === 'watching' &&
      (row.positionSeconds > 0 || !!row.progressPercent) &&
      activity(row) > resumeTime
    ) {
      resumeEpisode = episode;
      resumeTime = activity(row);
    }
    return episode;
  });
  const nextEpisode = episodes.find(
    (e) => !e.watched && e.airDate && e.airDate <= today
  );
  let status = root?.status ?? 'planned';
  if (mediaType === 'tv') {
    const started = episodes.some(
      (e) => e.watched || e.positionSeconds > 0 || !!e.progressPercent
    );
    const completed =
      catalog.ended &&
      !catalog.incomplete &&
      episodes.length > 0 &&
      episodes.every((e) => e.watched);
    if (completed) status = 'watched';
    else if (
      started &&
      ((status === 'planned' && !root?.observedAt) ||
        lastActivity(states) > activity(root))
    )
      status = 'watching';
  }
  return {
    mediaType,
    tmdbId,
    title,
    posterPath,
    inWatchlist,
    episodes,
    nextEpisode,
    resumeEpisode,
    status,
    positionSeconds: root?.positionSeconds ?? 0,
    durationSeconds: root?.durationSeconds ?? 0,
    progressPercent: root?.progressPercent ?? undefined,
    favourite: root?.favourite ?? false,
    rating: root?.rating ?? undefined,
    continueWatching:
      status === 'watching' &&
      (mediaType === 'movie' || !!nextEpisode || !!resumeEpisode),
    ...offers(catalog.offers, subscriptions),
  };
}

async function recentPlays(
  userId: number,
  items: (TrackingId & { title: string })[]
) {
  const visible = new Map(items.map((item) => [titleKey(item), item.title]));
  const where = items.map(({ tmdbId, mediaType }) => ({
    userId,
    mediaType,
    tmdbId,
    undone: false,
  }));
  const [recent, plays] = where.length
    ? await getRepository(TrackingPlay).findAndCount({
        where,
        order: { occurredAt: 'DESC', id: 'DESC' },
        take: 50,
      })
    : ([[], 0] as const);
  const history = recent.map((play) => ({
    mediaType: play.mediaType,
    tmdbId: play.tmdbId,
    title: visible.get(titleKey(play))!,
    season: play.season || undefined,
    episode: play.episode || undefined,
    occurredAt: play.occurredAt.toISOString(),
    source: play.source,
  }));
  return { history, plays };
}

// Opening a detail page must not create tracking state or require a watchlist
// entry. Authorize the title before reading the viewer's personal records.
export async function trackingDetails(
  user: User,
  id: TrackingId
): Promise<TrackingDetailsResponse | undefined> {
  const region = regionFor(user);
  const { policy, blocked } = await trackingAccess(user.id, [id]);
  if (blocked.has(titleKey(id))) return;
  const catalog = await fetchTitle(user, id, region, { policy });
  if (!catalog) return;
  const { mediaType, tmdbId } = id;
  const [prefs, states, inWatchlist, recent] = await Promise.all([
    trackingPreferences(user.id),
    getRepository(TrackingState).findBy({ userId: user.id, tmdbId, mediaType }),
    getRepository(Watchlist).exists({
      where: {
        requestedBy: { id: user.id },
        tmdbId,
        mediaType: mediaType === 'movie' ? MediaType.MOVIE : MediaType.TV,
      },
      loadEagerRelations: false,
    }),
    recentPlays(user.id, [catalog]),
  ]);
  const today = localDay(prefs.timeZone);
  return {
    item: projectTitle(
      catalog,
      states,
      inWatchlist,
      today,
      user.settings?.streamingSubscriptionProviderIds ?? []
    ),
    today,
    timeZone: prefs.timeZone,
    region,
    partial: catalog.incomplete,
    ...recent,
  };
}

// Resolve dated activity separately without starring the title or enrolling
// it in Plex polling. The dashboard sorts by viewing day, exports by cursor.
export async function streamingActivity(
  user: User,
  before?: number,
  recent = false
) {
  const limit = recent ? 50 : 100;
  const rows = await getRepository(TrackingActivity).find({
    where: { userId: user.id, ...(before ? { id: LessThan(before) } : {}) },
    order: recent
      ? { observedOn: 'DESC', observedAt: 'DESC', id: 'DESC' }
      : { id: 'DESC' },
    take: limit + 1,
  });
  const page = rows.slice(0, limit);
  if (!page.length) return { items: [], next: null, partial: false };
  let partial = false;
  const { policy, blocked } = await trackingAccess(user.id, page);
  const titles = [...new Map(page.map((row) => [titleKey(row), row])).values()];
  const visible = new Map<string, string>();
  await mapWithConcurrency(titles, 4, async (id) => {
    if (blocked.has(titleKey(id))) return;
    try {
      const meta = await fetchTitle(user, id, regionFor(user), {
        policy,
        includeEpisodes: false,
      });
      if (meta) visible.set(titleKey(id), meta.title);
    } catch (error) {
      // An export must not advance past an indeterminate page. On the
      // dashboard hide the title and use the existing incomplete-data notice.
      if (!isHttpNotFoundError(error)) {
        if (!recent) throw error;
        partial = true;
      }
    }
  });
  return {
    partial,
    items: page.flatMap((row) => {
      const title = visible.get(titleKey(row));
      return title
        ? [
            {
              id: row.id,
              mediaType: row.mediaType,
              tmdbId: row.tmdbId,
              title,
              season: row.season || undefined,
              episode: row.episode || undefined,
              source: row.source,
              observedOn: row.observedOn,
              observedAt: row.observedAt || undefined,
              playedSeconds: row.playedSeconds ?? undefined,
            },
          ]
        : [];
    }),
    next: !recent && rows.length > limit ? page[page.length - 1].id : null,
  };
}

export async function dashboard(user: User): Promise<TrackingDashboard> {
  const prefs = await trackingPreferences(user.id);
  const today = localDay(prefs.timeZone);
  const region = regionFor(user);
  const subscriptions = user.settings?.streamingSubscriptionProviderIds ?? [];
  const titles = await trackedTitles(user);
  titles.sort((a, b) => lastActivity(b.states) - lastActivity(a.states));
  let partial = titles.length > 100;
  const calendar: TrackingDashboard['calendar'] = [];
  const page = titles.slice(0, 100);
  const { policy, blocked } = await trackingAccess(user.id, page);
  const rows = await mapWithConcurrency(page, 4, async (item) => {
    try {
      if (blocked.has(titleKey(item))) return;
      const meta = await fetchTitle(user, item, region, { policy });
      if (!meta) return;
      if (meta.incomplete) partial = true;
      const title = projectTitle(
        meta,
        item.states,
        item.inWatchlist,
        today,
        subscriptions
      );
      if (item.inWatchlist && title.status !== 'dropped') {
        calendar.push(...meta.releases.filter((date) => date.date >= today));
      }
      return title;
    } catch {
      partial = true;
      return;
    }
  });
  const items = rows.filter((item): item is TrackingTitle => !!item);
  calendar.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.title.localeCompare(b.title) ||
      (a.episode ?? 0) - (b.episode ?? 0)
  );
  const [{ history, plays }, { items: activity, partial: activityPartial }] =
    await Promise.all([
      recentPlays(user.id, items),
      streamingActivity(user, undefined, true),
    ]);
  const stats = {
    movies: items.filter(
      (i) => i.mediaType === 'movie' && i.status === 'watched'
    ).length,
    episodes: items.reduce(
      (count, i) => count + i.episodes.filter((e) => e.watched).length,
      0
    ),
    plays,
  };
  return {
    ...prefs,
    items,
    history,
    activity,
    calendar,
    stats,
    partial: partial || activityPartial,
    region,
    today,
    fixtures: previewTitles(user),
  };
}

export class TrackingInputError extends Error {}

export async function updateTracking(user: User, update: TrackingUpdate) {
  const { policy, blocked } = await trackingAccess(user.id, [update]);
  if (blocked.has(titleKey(update))) throw new TrackingInputError();
  const catalog = await fetchTitle(user, update, regionFor(user), {
    onlySeason: update.season,
    includeEpisodes: !!update.season,
    policy,
  });
  if (!catalog) throw new TrackingInputError();
  if (!update.season)
    return recordObservations(user.id, [{ ...update, source: 'manual' }]);
  const today = localDay((await trackingPreferences(user.id)).timeZone);
  const selected = catalog.episodes.filter(
    (e) =>
      e.season === update.season &&
      (!update.episode || update.episode === e.episode) &&
      e.airDate &&
      e.airDate <= today
  );
  if (!selected.length || (!update.episode && catalog.incomplete))
    throw new TrackingInputError();
  // Never turn a full-season completion into a partial write for aired rows.
  if (
    !update.episode &&
    update.status === 'watched' &&
    (selected.length !== catalog.episodes.length ||
      selected.some((row, i) => row.episode !== i + 1))
  )
    throw new TrackingInputError();
  return recordObservations(
    user.id,
    selected.map(({ episode }) => ({ ...update, episode, source: 'manual' }))
  );
}

// Read the ledger independently of the catalog and its dashboard limits. An
// unrestricted viewer can still export play data during a metadata outage.
// Protected accounts need the same fresh maturity evidence as other routes.
export async function playHistory(user: User, before?: number) {
  const pageSize = 100;
  const rows = await getRepository(TrackingPlay).find({
    where: {
      userId: user.id,
      undone: false,
      ...(before ? { id: LessThan(before) } : {}),
    },
    order: { id: 'DESC' },
    take: pageSize + 1,
  });
  const page = rows.slice(0, pageSize);
  const { policy, blocked } = await trackingAccess(user.id, page);
  const visible = await mapWithConcurrency(page, 4, async (row) => {
    if (blocked.has(titleKey(row))) return false;
    const type = row.mediaType === 'movie' ? MediaType.MOVIE : MediaType.TV;
    if (!hasVideoMaturityLimit(policy, type))
      return mayAccessVideo(user, type, row.tmdbId);
    try {
      return !!(await fetchTitle(user, row, regionFor(user), {
        includeEpisodes: false,
        policy,
      }));
    } catch {
      return false;
    }
  });
  return {
    items: page.flatMap((row, index) =>
      visible[index]
        ? [
            {
              id: row.id,
              mediaType: row.mediaType,
              tmdbId: row.tmdbId,
              season: row.season || undefined,
              episode: row.episode || undefined,
              occurredAt: row.occurredAt.toISOString(),
              source: row.source,
            },
          ]
        : []
    ),
    next: rows.length > pageSize ? page[page.length - 1].id : null,
  };
}
