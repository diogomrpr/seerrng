import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { TrackingPreferences } from '@server/entity/Tracking';
import { User } from '@server/entity/User';
import type { TrackingId } from '@server/interfaces/api/tracking';
import scheduledJobLeaseManager from '@server/job/jobLease';
import { mayAccessVideo } from '@server/lib/mediaAccess';
import { runUserSecurityMutation } from '@server/lib/userSecurityMutation';
import { mapWithConcurrency } from '@server/utils/concurrency';
import { LessThanOrEqual, MoreThan } from 'typeorm';
import { z } from 'zod';
import { trackedTitles } from './dashboard';
import { pullPlex } from './plex';
import { previewPull, previewTitles } from './preview';
import { recordObservations, titleKey, type Observation } from './state';

interface SnapshotProvider {
  source: 'plex' | 'fixture';
  pull: (
    user: User,
    titles: TrackingId[]
  ) => Promise<{
    events: (Omit<Observation, 'source'> & { externalId: string })[];
    skipped: number;
  }>;
}

const plex: SnapshotProvider = { source: 'plex', pull: pullPlex };
const sample: SnapshotProvider = {
  source: 'fixture',
  pull: async (_, titles) => previewPull(titles),
};

export const settingsSchema = z
  .object({
    timeZone: z
      .string()
      .min(1)
      .max(64)
      .refine((zone) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: zone }).format();
          return true;
        } catch {
          return false;
        }
      })
      .optional(),
    plexIntervalHours: z
      .number()
      .int()
      .refine((n) => [0, 1, 6, 12, 24].includes(n))
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

async function savePreferences(
  userId: number,
  change: (row: TrackingPreferences) => void
) {
  return runUserSecurityMutation(userId, async () => {
    const repo = getRepository(TrackingPreferences);
    const row =
      (await repo.findOneBy({ userId })) ??
      repo.create({ userId, plexIntervalHours: 0, plexFailures: 0 });
    change(row);
    await repo.save(row);
  });
}

export const setPreferences = (
  userId: number,
  values: z.infer<typeof settingsSchema>
) =>
  savePreferences(userId, (row) => {
    if (values.timeZone) row.timeZone = values.timeZone;
    if (values.plexIntervalHours !== undefined) {
      row.plexIntervalHours = values.plexIntervalHours;
      row.plexNextSync = row.plexIntervalHours ? new Date() : null;
    }
  });

export class SyncInProgress extends Error {}
export class SyncFailed extends Error {}

export function retryMinutes(failures: number) {
  return Math.min(360, 5 * 2 ** Math.min(7, Math.max(0, failures - 1)));
}

async function pull(user: User, provider: SnapshotProvider) {
  const tracked = await trackedTitles(user);
  const candidates = tracked.map(({ mediaType, tmdbId }) => ({
    mediaType,
    tmdbId,
  }));
  const visible = await mapWithConcurrency(candidates, 4, (item) =>
    mayAccessVideo(
      user,
      item.mediaType === 'movie' ? MediaType.MOVIE : MediaType.TV,
      item.tmdbId
    )
  );
  const titles = candidates.filter((_, index) => visible[index]);
  const keys = new Set(titles.map(titleKey));
  const { events, skipped } = await provider.pull(user, titles);
  const rows = events
    .filter((event) => keys.has(titleKey(event)))
    .map((event) => ({ ...event, source: provider.source }));
  const imported = rows.length ? await recordObservations(user.id, rows) : 0;
  return {
    imported,
    skipped: skipped + events.length - imported,
    fixture: provider.source === 'fixture',
  };
}

export async function syncPlex(user: User, scheduled = false) {
  const provider = previewTitles(user).length ? sample : plex;
  const result = await scheduledJobLeaseManager.run(
    `tracking:plex:${user.id}`,
    async () => {
      if (scheduled) {
        const current = await getRepository(TrackingPreferences).findOneBy({
          userId: user.id,
        });
        if (
          !current?.plexIntervalHours ||
          !current.plexNextSync ||
          current.plexNextSync > new Date() ||
          provider === sample
        )
          return;
      }
      try {
        const response = await pull(user, provider);
        await savePreferences(user.id, (row) => {
          row.plexFailures = 0;
          row.plexLastSync = new Date();
          row.plexNextSync = row.plexIntervalHours
            ? new Date(Date.now() + row.plexIntervalHours * 3600000)
            : null;
        });
        return response;
      } catch {
        await savePreferences(user.id, (row) => {
          row.plexFailures++;
          row.plexNextSync = row.plexIntervalHours
            ? new Date(Date.now() + retryMinutes(row.plexFailures) * 60000)
            : null;
        });
        throw new SyncFailed();
      }
    }
  );
  if (!result.acquired) throw new SyncInProgress();
  return result.value;
}

export async function syncDueUsers() {
  const due = await getRepository(TrackingPreferences).find({
    where: {
      plexIntervalHours: MoreThan(0),
      plexNextSync: LessThanOrEqual(new Date()),
    },
    order: { plexNextSync: 'ASC' },
    take: 25,
  });
  for (const row of due) {
    const user = await getRepository(User).findOneBy({ id: row.userId });
    if (!user) continue;
    try {
      await syncPlex(user, true);
    } catch (error) {
      if (!(error instanceof SyncFailed || error instanceof SyncInProgress))
        throw error;
    }
  }
}
