import dataSource from '@server/datasource';
import { TrackingActivity } from '@server/entity/Tracking';
import type { User } from '@server/entity/User';
import { isMediaTypeEnabledForUser } from '@server/lib/mediaAccess';
import { runUserSecurityMutation } from '@server/lib/userSecurityMutation';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { localDay, validDay, visibleTitle } from './catalog';
import { trackingAccess, trackingPreferences } from './dashboard';
import { recordObservations, titleKey, TrackingConflict } from './state';
import { resolveStreamingMedia, StreamingMatchError } from './streamingMatch';

const identifier = z.number().int().positive().max(1_000_000_000);
const coordinate = z.number().int().positive().max(10000);
const label = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine(
    (value) =>
      !value.includes('://') &&
      !Array.from(value).some((c) => c.charCodeAt(0) < 32)
  );
const provider = z.enum(['netflix', 'disney', 'prime', 'apple', 'hbo']);
export type StreamingProvider = z.infer<typeof provider>;
const media = z
  .object({
    mediaType: z.enum(['movie', 'tv']),
    tmdbId: identifier.optional(),
    tvdbId: identifier.optional(),
    title: label.optional(),
    year: z.number().int().min(1800).max(2200).optional(),
    season: coordinate.optional(),
    episode: coordinate.optional(),
    episodeTitle: label.optional(),
  })
  .strict()
  .refine(
    (m) =>
      !!(m.tmdbId || m.tvdbId || m.title) &&
      (m.mediaType === 'tv'
        ? !!m.season && !!(m.episode || m.episodeTitle)
        : !m.season && !m.episode && !m.episodeTitle)
  );
const base = {
  provider,
  sessionId: z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/),
  media,
};
const day = z
  .string()
  .length(10)
  .refine((value) => !!validDay(value));
const instant = z
  .string()
  .max(40)
  .datetime({ offset: true })
  .refine((value) => Date.parse(value) <= Date.now() + 60_000);
const activityFields = {
  observedOn: day,
  playedSeconds: z.number().int().min(1).max(604800).optional(),
};
const sameDay = (row: { observedAt?: string; observedOn: string }) =>
  !row.observedAt || row.observedAt.slice(0, 10) === row.observedOn;

// The signed-in viewer can import dated evidence only. Neither provider
// credentials nor raw exports, playback state or completion flags belong here.
export const activityImportSchema = z
  .object({
    provider: provider.extract(['prime', 'hbo']),
    records: z
      .array(
        z
          .object({
            ...activityFields,
            media,
            observedAt: instant
              .refine((value) => value.endsWith('Z'))
              .optional(),
          })
          .strict()
          .refine(sameDay)
      )
      .min(1)
      .max(10),
  })
  .strict();

export const playbackSchema = z.union([
  z
    .object({
      ...base,
      event: z.literal('activity'),
      ...activityFields,
      observedAt: instant.optional(),
    })
    .strict()
    .refine(sameDay),
  z
    .object({
      ...base,
      event: z.enum(['progress', 'pause', 'complete', 'resume']),
      observedAt: instant,
      progressPercent: z.number().int().min(1).max(99).optional(),
      positionSeconds: z.number().int().min(0).max(604800).optional(),
      durationSeconds: z.number().int().min(1).max(604800).optional(),
    })
    .strict()
    .refine(
      ({ event, positionSeconds: p, durationSeconds: d, progressPercent }) => {
        if (progressPercent !== undefined)
          return event === 'resume' && p === undefined && d === undefined;
        if (p === undefined && d === undefined) return event === 'complete';
        if (p === undefined || !d || p > d) return false;
        return event === 'complete' ? p >= d * 0.95 : p > 0;
      }
    ),
]);

export async function ingestPlayback(
  user: User,
  input: z.infer<typeof playbackSchema>,
  options?: { reportDurationConflict: boolean }
) {
  if (!isMediaTypeEnabledForUser(user, input.media.mediaType))
    throw new StreamingMatchError();
  const { details, airDate, ...id } = await resolveStreamingMedia(
    user,
    input.media
  );
  const [{ policy, blocked }, { timeZone }] = await Promise.all([
    trackingAccess(user.id, [id]),
    trackingPreferences(user.id),
  ]);
  if (
    blocked.has(titleKey(id)) ||
    !(await visibleTitle(user, id, details, policy))
  )
    throw new StreamingMatchError();
  const day = input.observedAt
    ? localDay(timeZone, new Date(input.observedAt))
    : input.event === 'activity'
      ? input.observedOn
      : undefined;
  const aired = validDay(airDate);
  if (
    !day ||
    day > localDay(timeZone) ||
    (id.mediaType === 'tv' && (!aired || aired > day))
  )
    throw new StreamingMatchError();

  const source = input.provider;
  if (input.event === 'activity') {
    // A profile activity row may be a partial play. Never invent a completion,
    // a watch time or a resume position when only a calendar date is known.
    const observedAt = input.observedAt
      ? new Date(input.observedAt).toISOString()
      : '';
    return runUserSecurityMutation(user.id, () =>
      dataSource.transaction(async (manager) => {
        const item = {
          ...id,
          userId: user.id,
          source,
          season: id.season ?? 0,
          episode: id.episode ?? 0,
        };
        const row = { ...item, observedOn: day };
        const repo = manager.getRepository(TrackingActivity);
        const existing = await repo.findOneBy(
          observedAt ? { ...item, observedAt } : row
        );
        if (existing) {
          if (
            options?.reportDurationConflict &&
            observedAt &&
            existing.playedSeconds !== null &&
            input.playedSeconds !== undefined &&
            existing.playedSeconds !== input.playedSeconds
          )
            throw new TrackingConflict();
          if (
            existing.observedAt !== observedAt ||
            existing.playedSeconds !== null ||
            !input.playedSeconds
          )
            return 0;
          await repo.update(existing.id, {
            playedSeconds: input.playedSeconds,
          });
          return 1;
        }
        // A more precise export replaces the day-only placeholder. Multiple
        // sessions on the same day stay separate when their start times differ.
        if (observedAt) await repo.delete({ ...row, observedAt: '' });
        await repo.insert({
          ...row,
          observedAt,
          playedSeconds: input.playedSeconds ?? null,
        });
        return 1;
      })
    );
  }

  const complete = input.event === 'complete';
  const occurredAt = new Date(
    Math.min(Date.now(), Date.parse(input.observedAt))
  ).toISOString();
  const externalId = createHash('sha256')
    .update(
      JSON.stringify([
        source,
        input.sessionId,
        titleKey(id),
        id.season,
        id.episode,
        complete ? 'complete' : input.observedAt,
      ])
    )
    .digest('hex');
  // A paused player should still offer resume. "Paused" in our library is
  // an explicit choice to put a series on hold.
  return recordObservations(user.id, [
    {
      ...id,
      source,
      occurredAt,
      externalId,
      status: complete ? 'watched' : 'watching',
      progressPercent: input.progressPercent,
      positionSeconds: input.positionSeconds,
      durationSeconds: input.durationSeconds,
      rewatch: complete,
      snapshot: input.event === 'resume',
    },
  ]);
}

export async function importActivity(
  user: User,
  input: z.infer<typeof activityImportSchema>
) {
  const counts = { recorded: 0, unchanged: 0, unmatched: 0, conflicts: 0 };
  // Keep the same identity as the file reader. Persistence deduplicates on
  // the resolved title and time even when two exports use different labels.
  for (const record of input.records) {
    const sessionId = createHash('sha256')
      .update(
        JSON.stringify([
          input.provider,
          record.media,
          record.observedAt ?? record.observedOn,
        ])
      )
      .digest('hex');
    try {
      const changed = await ingestPlayback(
        user,
        { ...record, provider: input.provider, event: 'activity', sessionId },
        { reportDurationConflict: true }
      );
      if (changed) counts.recorded++;
      else counts.unchanged++;
    } catch (error) {
      if (error instanceof StreamingMatchError) counts.unmatched++;
      else if (error instanceof TrackingConflict) counts.conflicts++;
      // Keep transient failures retryable. Earlier rows can safely be replayed.
      else throw error;
    }
  }
  return counts;
}
