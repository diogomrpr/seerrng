import TheMovieDb from '@server/api/themoviedb';
import { getRepository } from '@server/datasource';
import { TrackingPreferences } from '@server/entity/Tracking';
import { User } from '@server/entity/User';
import {
  retryMinutes,
  setPreferences,
  syncDueUsers,
} from '@server/lib/tracking/sync';
import { setupTestDb } from '@server/test/db';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import tracking from './tracking';
import watchlist from './watchlist';

const pull = vi.hoisted(() => vi.fn());
vi.mock('@server/lib/tracking/plex', () => ({ pullPlex: pull }));
setupTestDb();

const app = express();
app.use(express.json());
app.use(
  OpenApiValidator.middleware({
    apiSpec: path.join(process.cwd(), 'seerr-api.yml'),
    validateRequests: true,
    validateSecurity: false,
  })
);
app.use(async (req, _res, next) => {
  const id = Number(req.header('viewer'));
  if (id) req.user = await getRepository(User).findOneByOrFail({ id });
  next();
});
app.use('/api/v1/tracking', tracking);
app.use('/api/v1/watchlist', watchlist);
const errorHandler: express.ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  res.status(err.status ?? 500).json({ message: err.message });
};
app.use(errorHandler);

const root = '/api/v1/tracking';
const watch = '/api/v1/watchlist';
const series = { mediaType: 'tv', tmdbId: 45 };
const film = { mediaType: 'movie', tmdbId: 45 };
const first = { ...series, season: 1, episode: 1, status: 'watched' };
const get = (id = '1') => request(app).get(root).set('viewer', id);
const add = (item: typeof series) =>
  request(app).post(watch).set('viewer', '1').send(item).expect(201);
const save = (patch: object, id = '1') =>
  request(app)
    .put(root + '/state')
    .set('viewer', id)
    .send(patch);

beforeEach(() => {
  pull.mockReset();
  vi.spyOn(
    TheMovieDb.prototype as unknown as { get(path: string): Promise<unknown> },
    'get'
  ).mockImplementation(async (path) => {
    if (path === '/movie/45')
      return { id: 45, title: 'Film', external_ids: {} };
    if (path === '/tv/45')
      return {
        id: 45,
        name: 'Series',
        external_ids: {},
        status: 'Returning Series',
        number_of_seasons: 1,
        number_of_episodes: 3,
        seasons: [{ id: 101, season_number: 1, episode_count: 3 }],
      };
    if (path === '/tv/45/season/1')
      return {
        id: 101,
        season_number: 1,
        episodes: [1, 2, 3].map((episode_number) => ({
          episode_number,
          name: 'Episode ' + episode_number,
          show_id: 45,
          season_number: 1,
          air_date: episode_number === 3 ? '2099-12-27' : '2020-01-01',
        })),
      };
    throw new Error('Unexpected metadata request');
  });
});
afterEach(() => vi.restoreAllMocks());

it('requires a viewer, rejects cross-user writes, and retains history when a star is removed', async () => {
  await request(app).get(root).expect(401);
  await add(series);
  await add(film);
  await save(first, '2').expect(400);
  await save({ ...first, userId: 2 }).expect(400);
  await save({ ...first, episode: 3 }).expect(400);
  await save(first).expect(200, { changed: 1 });
  await save(first).expect(200, { changed: 0 });
  await save({
    ...film,
    status: 'watching',
    positionSeconds: 71,
    durationSeconds: 1500,
  }).expect(200);
  const mine = await get().expect(200);
  expect(mine.headers['cache-control']).toContain('no-store');
  expect(mine.body).toMatchObject({
    region: 'PT',
    timeZone: 'Europe/Lisbon',
    stats: { episodes: 1, plays: 1, movies: 0 },
    partial: false,
    calendar: [{ date: '2099-12-27', episode: 3 }],
  });
  expect(mine.body.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        mediaType: 'movie',
        positionSeconds: 71,
        continueWatching: true,
      }),
      expect.objectContaining({
        mediaType: 'tv',
        nextEpisode: expect.objectContaining({ episode: 2 }),
        continueWatching: true,
      }),
    ])
  );
  expect((await get('2')).body).toMatchObject({
    items: [],
    history: [],
    calendar: [],
  });
  await save({ ...series, season: 1, status: 'watched' }).expect(200, {
    changed: 1,
  });
  await request(app)
    .delete(watch + '/45?mediaType=tv')
    .set('viewer', '1')
    .expect(204);
  expect((await get()).body).toMatchObject({
    calendar: [],
    stats: { episodes: 2, plays: 2 },
  });
});

it('limits preferences to the signed-in viewer and rejects invalid zones', async () => {
  const put = (settings: object) =>
    request(app)
      .put(root + '/settings')
      .set('viewer', '1')
      .send(settings);
  await put({ timeZone: 'unknown/zone' }).expect(400);
  await put({ plexIntervalHours: 3 }).expect(400);
  await put({ timeZone: 'America/New_York', plexIntervalHours: 6 }).expect(204);
  expect((await get()).body).toMatchObject({
    timeZone: 'America/New_York',
    plexIntervalHours: 6,
  });
  expect((await get('2')).body).toMatchObject({
    timeZone: 'Europe/Lisbon',
    plexIntervalHours: 0,
  });
});

it('reconciles one viewer on demand, ignores unknown titles and never returns raw Plex errors', async () => {
  await add(series);
  pull.mockResolvedValue({
    events: [
      { ...first, externalId: 'a', occurredAt: '2025-01-03T19:11:00Z' },
      { ...film, status: 'watched', externalId: 'not-tracked' },
    ],
    skipped: 0,
  });
  const sync = () =>
    request(app)
      .post(root + '/plex')
      .set('viewer', '1');
  await sync().expect(200, { imported: 1, skipped: 1, fixture: false });
  await sync().expect(200, { imported: 0, skipped: 2, fixture: false });
  expect((await get()).body.history).toMatchObject([
    { episode: 1, source: 'plex' },
  ]);
  pull.mockRejectedValue(new Error('secret-in-provider-error'));
  const failure = await sync().expect(502);
  expect(failure.text).not.toContain('secret-in-provider-error');
  expect((await get()).body.plexError).toBe('sync_failed');
});

it('only polls opted-in viewers, backs off failures and resets on success', async () => {
  await syncDueUsers();
  expect(pull).not.toHaveBeenCalled();
  await setPreferences(1, { plexIntervalHours: 1 });
  pull.mockRejectedValueOnce(new Error('unavailable'));
  await syncDueUsers();
  await syncDueUsers();
  expect(pull).toHaveBeenCalledTimes(1);
  const repo = getRepository(TrackingPreferences);
  expect((await repo.findOneByOrFail({ userId: 1 })).plexFailures).toBe(1);
  expect([1, 2, 3, 30].map(retryMinutes)).toEqual([5, 10, 20, 360]);
  await repo.update({ userId: 1 }, { plexNextSync: new Date(0) });
  pull.mockResolvedValue({ events: [], skipped: 0 });
  await syncDueUsers();
  expect((await repo.findOneByOrFail({ userId: 1 })).plexFailures).toBe(0);
  expect(pull).toHaveBeenCalledTimes(2);
});

it('exports only the signed-in viewer’s history without a metadata dependency', async () => {
  await add(series);
  const occurredAt = '2025-03-26T14:00:00.000Z';
  await save({ ...first, occurredAt }).expect(200);
  await save({ ...first, rewatch: true }).expect(400);
  vi.restoreAllMocks();
  const unavailable = vi
    .spyOn(
      TheMovieDb.prototype as unknown as {
        get(path: string): Promise<unknown>;
      },
      'get'
    )
    .mockRejectedValue(new Error('offline'));
  const viewerHistory = (id: string) =>
    request(app)
      .get(root + '/history')
      .set('viewer', id);
  const result = await viewerHistory('1').expect(200);
  expect(result.body).toMatchObject({
    items: [{ ...series, season: 1, episode: 1, occurredAt, source: 'manual' }],
    next: null,
  });
  expect((await viewerHistory('2')).body.items).toEqual([]);
  expect(
    (await viewerHistory('1').query({ before: result.body.items[0].id })).body
      .items
  ).toEqual([]);
  expect(unavailable).not.toHaveBeenCalled();
});
