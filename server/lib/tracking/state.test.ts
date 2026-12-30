import { getRepository } from '@server/datasource';
import { TrackingPlay } from '@server/entity/Tracking';
import { setupTestDb } from '@server/test/db';
import { expect, it } from 'vitest';
import { readStates, recordObservations, updateSchema } from './state';

setupTestDb();

const movie = {
  mediaType: 'movie',
  tmdbId: 20,
  source: 'manual',
  status: 'watched',
} as const;
it('keeps viewers separate and deduplicates completions and retried rewatches', async () => {
  await Promise.all([
    recordObservations(1, [movie]),
    recordObservations(1, [movie]),
  ]);
  const replay = {
    ...movie,
    rewatch: true,
    requestId: 'a654a18c-1d13-4328-824b-e4185d019676',
  };
  await recordObservations(1, [replay, replay]);
  expect(await readStates(2)).toEqual([]);
  const repo = getRepository(TrackingPlay);
  expect(await repo.countBy({ userId: 1, undone: false })).toBe(2);
  await recordObservations(1, [{ ...movie, status: 'planned' }]);
  expect(await repo.countBy({ userId: 1, undone: false })).toBe(1);
  expect(await recordObservations(1, [replay])).toBe(0);
});

it('preserves local progress and ratings against stale sync', async () => {
  const plex = {
    ...movie,
    source: 'plex',
    externalId: 'old',
    occurredAt: '2026-01-01T10:00:00Z',
  } as const;
  expect(await recordObservations(1, [plex, plex])).toBe(1);
  await recordObservations(1, [
    {
      ...movie,
      status: 'watching',
      positionSeconds: 235,
      durationSeconds: 4040,
    },
    { ...movie, status: undefined, rating: 9, favourite: true },
  ]);
  expect(
    await recordObservations(1, [plex, { ...plex, occurredAt: undefined }])
  ).toBe(0);
  expect(await readStates(1)).toMatchObject([
    {
      positionSeconds: 235,
      durationSeconds: 4040,
      rating: 9,
      favourite: true,
      status: 'watching',
    },
  ]);
});

it('rejects invalid coordinates, owner injection and bad positions', () => {
  const input = {
    mediaType: 'tv',
    tmdbId: 42,
    status: 'watching',
    season: 1,
    episode: 2,
    positionSeconds: 120,
    durationSeconds: 300,
  };
  expect(updateSchema.safeParse(input).success).toBe(true);
  for (const change of [
    { season: 0 },
    { season: undefined },
    { mediaType: 'movie' },
    { userId: 2 },
    { positionSeconds: 301 },
    { positionSeconds: -1 },
    { episode: undefined },
    { rating: 1 },
  ]) {
    expect(updateSchema.safeParse({ ...input, ...change }).success).toBe(false);
  }
});

it('records undated Plex flags without inventing timestamps or displacing a manual correction', async () => {
  const snapshot = { ...movie, source: 'plex', externalId: 'undated' } as const;
  expect(await recordObservations(1, [snapshot])).toBe(1);
  expect(await readStates(1)).toMatchObject([{ status: 'watched' }]);
  expect(await getRepository(TrackingPlay).count()).toBe(0);
  await recordObservations(1, [{ ...movie, status: 'planned' }]);
  expect(await recordObservations(1, [snapshot])).toBe(0);
  expect(await readStates(1)).toMatchObject([{ status: 'planned' }]);
});
