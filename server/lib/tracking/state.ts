import dataSource, { getRepository } from '@server/datasource';
import { TrackingPlay, TrackingState } from '@server/entity/Tracking';
import type {
  TrackingId,
  TrackingUpdate,
} from '@server/interfaces/api/tracking';
import { runUserSecurityMutation } from '@server/lib/userSecurityMutation';
import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { z } from 'zod';

const coordinate = z.number().int().min(1).max(10000);
const seconds = z.number().int().min(0).max(604800);
export const updateSchema = z
  .object({
    mediaType: z.enum(['movie', 'tv']),
    tmdbId: z.number().int().positive().max(1_000_000_000),
    season: coordinate.optional(),
    episode: coordinate.optional(),
    status: z
      .enum(['watching', 'watched', 'planned', 'paused', 'dropped'])
      .optional(),
    positionSeconds: seconds.optional(),
    durationSeconds: seconds.optional(),
    favourite: z.boolean().optional(),
    rating: z.number().int().min(1).max(10).nullable().optional(),
    rewatch: z.boolean().optional(),
    requestId: z.string().uuid().optional(),
    occurredAt: z
      .string()
      .datetime({ offset: true })
      .refine((value) => Date.parse(value) <= Date.now())
      .optional(),
  })
  .strict()
  .refine((value) => {
    const {
      status,
      season,
      episode,
      mediaType,
      positionSeconds: position,
      durationSeconds: duration,
    } = value;
    if ((season && mediaType !== 'tv') || (episode && !season)) return false;
    if (season && (value.favourite !== undefined || value.rating !== undefined))
      return false;
    if (value.rewatch && (status !== 'watched' || !value.requestId))
      return false;
    if (value.occurredAt && status !== 'watched') return false;
    if (position !== undefined || duration !== undefined) {
      if (
        !duration ||
        position === undefined ||
        position > duration ||
        (mediaType === 'tv' && !episode)
      )
        return false;
      if (status !== 'watching' && status !== 'paused') return false;
    }
    if (mediaType === 'tv' && !season && status === 'watched') return false;
    if (season && !episode && status !== 'watched' && status !== 'planned')
      return false;
    return (
      !!status || value.favourite !== undefined || value.rating !== undefined
    );
  });

export const titleKey = (item: TrackingId) =>
  `${item.mediaType}:${item.tmdbId}`;

export interface Observation extends TrackingUpdate {
  source: 'manual' | 'plex' | 'fixture';
  externalId?: string;
}

export class TrackingConflict extends Error {}

// The caller has already checked title visibility and episode identity. Hold the
// viewer lock only for local writes, never during a remote metadata request.
async function apply(
  manager: EntityManager,
  userId: number,
  event: Observation
): Promise<boolean> {
  const { mediaType, tmdbId, source, status } = event;
  const key = {
    userId,
    mediaType,
    tmdbId,
    season: event.season ?? 0,
    episode: event.episode ?? 0,
  };
  const states = manager.getRepository(TrackingState);
  const plays = manager.getRepository(TrackingPlay);
  const state = (await states.findOneBy(key)) ?? states.create(key);
  const observedAt = event.occurredAt ? new Date(event.occurredAt) : new Date();
  const external = source !== 'manual';
  const eventId =
    event.externalId ??
    (event.requestId
      ? [event.requestId, key.season, key.episode].join(':')
      : randomUUID());
  if (external && state.observedAt) {
    if (state.observationId === eventId) return false;
    // Undated snapshots can update a provider's own resume point but may
    // never undo a manual edit or a completed play.
    if (
      !event.occurredAt &&
      (state.source !== source || state.status === 'watched')
    )
      return false;
    if (
      event.occurredAt &&
      (observedAt < state.observedAt ||
        (observedAt.getTime() === state.observedAt.getTime() &&
          (state.source !== source || state.status === 'watched')))
    )
      return false;
    if (status === 'watching' && state.status === 'watched') return false;
  }

  if (status === 'watched' && (external || event.requestId)) {
    const previous = await plays.findOneBy({ userId, source, eventId });
    if (previous) {
      if (previous.tmdbId !== tmdbId || previous.mediaType !== mediaType)
        throw new TrackingConflict();
      return false;
    }
  }

  if (event.rating !== undefined) state.rating = event.rating;
  if (event.favourite !== undefined) state.favourite = event.favourite;
  if (status) {
    if (status === 'watched') {
      if (state.status === 'watched' && !event.rewatch) {
        if (event.rating === undefined && event.favourite === undefined)
          return false;
        await states.save(state);
        return true;
      }
      // A watch flag without lastViewedAt is evidence of current state,
      // not a play at the time we happened to poll Plex.
      if (source !== 'plex' || event.occurredAt) {
        await plays.insert({
          ...key,
          source,
          eventId,
          occurredAt: observedAt,
          undone: false,
        });
      }
    } else if (
      status === 'planned' &&
      state.status === 'watched' &&
      state.observationId &&
      state.source
    ) {
      // Correct an accidental tap without deleting any earlier rewatch dates.
      await plays.update(
        { ...key, source: state.source, eventId: state.observationId },
        { undone: true }
      );
    }
    state.status = status;
    state.source = source;
    state.observationId = eventId;
    state.observedAt = external ? observedAt : new Date();
    if (status === 'planned' || status === 'watched' || status === 'dropped') {
      state.positionSeconds = 0;
      state.durationSeconds = 0;
    } else if (event.positionSeconds !== undefined) {
      state.positionSeconds = event.positionSeconds;
      state.durationSeconds = event.durationSeconds ?? 0;
    }
  }
  await states.save(state);
  return true;
}

export const recordObservations = (userId: number, events: Observation[]) =>
  runUserSecurityMutation(userId, () =>
    dataSource.transaction(async (manager) => {
      let imported = 0;
      for (const event of events) {
        if (await apply(manager, userId, event)) imported++;
      }
      return imported;
    })
  );

export const readStates = (userId: number) =>
  getRepository(TrackingState).find({
    where: { userId },
    order: { id: 'DESC' },
  });
