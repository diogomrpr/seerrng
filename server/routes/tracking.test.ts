import TheMovieDb from '@server/api/themoviedb';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { Blocklist } from '@server/entity/Blocklist';
import Media from '@server/entity/Media';
import {
  TrackingPlay,
  TrackingPreferences,
  TrackingState,
} from '@server/entity/Tracking';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { Watchlist } from '@server/entity/Watchlist';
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
const wholeSeason = { ...series, season: 1, status: 'watched' };
const aired = '2020-01-01';
let seasonRows: [number, string | null][];
const tmdb = TheMovieDb.prototype as unknown as {
  get(path: string): Promise<unknown>;
};
const get = (id = '1') => request(app).get(root).set('viewer', id);
const details = (mediaType: string, id = '1', tmdbId = 45) =>
  request(app).get(`${root}/${mediaType}/${tmdbId}`).set('viewer', id);
const add = (item: typeof series) =>
  request(app).post(watch).set('viewer', '1').send(item).expect(201);
const save = (patch: object, id = '1') =>
  request(app)
    .put(root + '/state')
    .set('viewer', id)
    .send(patch);

beforeEach(() => {
  pull.mockReset();
  seasonRows = [
    [1, aired],
    [2, aired],
    [3, '2099-12-27'],
  ];
  vi.spyOn(tmdb, 'get').mockImplementation(async (path) => {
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
        episodes: seasonRows.map(([episode_number, air_date]) => ({
          episode_number,
          name: 'Episode ' + episode_number,
          show_id: 45,
          season_number: 1,
          air_date,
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
  await save({ ...first, userId: 1 }, '2').expect(400);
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
  await save(wholeSeason).expect(400);
  await save({ ...first, episode: 2 }).expect(200, { changed: 1 });
  await request(app)
    .delete(watch + '/45?mediaType=tv')
    .set('viewer', '1')
    .expect(204);
  expect((await get()).body).toMatchObject({
    calendar: [],
    stats: { episodes: 2, plays: 2 },
  });
});

it('reads an unstarred title without side effects and records activity for only the signed-in viewer', async () => {
  await request(app)
    .get(root + '/tv/45')
    .expect(401);
  await details('music').expect(400);
  await details('movie', '1', 0).expect(400);
  await details('tv', '1', 1_000_000_001).expect(400);
  await details('tv').query({ userId: 2 }).expect(400);
  const fresh = await details('tv', '2').expect(200);
  expect(fresh.headers['cache-control']).toContain('no-store');
  expect(fresh.body).toMatchObject({
    item: {
      ...series,
      title: 'Series',
      status: 'planned',
      inWatchlist: false,
      nextEpisode: { episode: 1 },
    },
    today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    region: 'PT',
    timeZone: 'Europe/Lisbon',
    partial: false,
    history: [],
    plays: 0,
  });
  expect(await getRepository(TrackingState).count()).toBe(0);
  await save(first, '2').expect(200, { changed: 1 });
  await save(
    { ...film, status: 'watched', favourite: true, rating: 8 },
    '2'
  ).expect(200);
  expect(await getRepository(Watchlist).count()).toBe(0);
  const activity = await details('tv', '2').expect(200);
  expect(activity.body).toMatchObject({
    item: {
      inWatchlist: false,
      status: 'watching',
      nextEpisode: { episode: 2 },
      favourite: false,
    },
    history: [
      { ...series, title: 'Series', season: 1, episode: 1, source: 'manual' },
    ],
    plays: 1,
  });
  expect((await details('movie', '2')).body).toMatchObject({
    item: {
      ...film,
      inWatchlist: false,
      status: 'watched',
      favourite: true,
      rating: 8,
    },
    history: [{ ...film, title: 'Film' }],
    plays: 1,
  });
  await add(series);
  expect((await details('tv')).body).toMatchObject({
    item: { inWatchlist: true, nextEpisode: { episode: 1 } },
    plays: 0,
    history: [],
  });
  expect((await details('tv', '2')).body.item.inWatchlist).toBe(false);
  await save({ ...first, status: 'planned' }, '2').expect(200);
  expect((await details('tv', '2')).body).toMatchObject({
    plays: 0,
    history: [],
  });
});

it('counts all dated plays while returning only the latest 50 without internal event IDs', async () => {
  const rows = Array.from({ length: 52 }, (_, i) => ({
    userId: 2,
    mediaType: 'movie' as const,
    tmdbId: 45,
    season: 0,
    episode: 0,
    occurredAt: new Date(Date.UTC(2020, 0, 52 - i)),
    source: 'plex',
    eventId: 'private-provider-id-' + i,
    undone: i === 0,
  }));
  await getRepository(TrackingPlay).insert(rows);
  const result = await details('movie', '2').expect(200);
  expect(result.body.plays).toBe(51);
  expect(result.body.history).toHaveLength(50);
  expect(result.body.history[0]).toEqual({
    ...film,
    title: 'Film',
    occurredAt: rows[1].occurredAt.toISOString(),
    source: 'plex',
  });
  expect(result.body.history[49].occurredAt).toBe(
    rows[50].occurredAt.toISOString()
  );
  expect(result.text).not.toContain('private-provider-id');
});

it('projects only the requested title outside the dashboard limit using the viewer’s region and time zone', async () => {
  const user = await getRepository(User).findOneByOrFail({ id: 2 });
  await getRepository(UserSettings).save(
    new UserSettings({ user, streamingRegion: 'ES' })
  );
  await setPreferences(user.id, { timeZone: 'Europe/Madrid' });
  await getRepository(TrackingState).insert(
    Array.from({ length: 101 }, (_, index) => ({
      userId: user.id,
      mediaType: 'movie' as const,
      tmdbId: index === 0 ? 45 : 100 + index,
      season: 0,
      episode: 0,
      rating: index === 0 ? 9 : 4,
    }))
  );
  const response = await details('movie', '2').expect(200);
  expect(response.body).toMatchObject({
    region: 'ES',
    timeZone: 'Europe/Madrid',
    partial: false,
    item: { ...film, rating: 9, inWatchlist: false },
  });
  expect(tmdb.get).toHaveBeenCalledTimes(1);
});

it('requires a complete contiguous season with confirmed air dates before any bulk write', async () => {
  await save(wholeSeason).expect(400);
  seasonRows = [
    [1, aired],
    [2, null],
    [3, aired],
  ];
  await save(wholeSeason).expect(400);
  seasonRows = [
    [1, aired],
    [2, aired],
    [4, aired],
  ];
  expect((await details('tv')).body.partial).toBe(true);
  await save(wholeSeason).expect(400);
  expect(await getRepository(TrackingState).count()).toBe(0);
  seasonRows = [
    [1, aired],
    [2, aired],
    [3, aired],
  ];
  await save(wholeSeason).expect(200, { changed: 3 });
  expect((await details('tv')).body.plays).toBe(3);
});

it('denies both reads and first writes when categories or maturity rules exclude the title', async () => {
  const user = await getRepository(User).findOneByOrFail({ id: 2 });
  await getRepository(UserSettings).save(
    new UserSettings({
      user,
      enabledMediaCategories: { tv: false },
      movieMaturityRatingLimit: 'PG',
    })
  );
  await details('tv', '2').expect(404);
  await save(first, '2').expect(400);
  await details('movie', '2').expect(404);
  await save({ ...film, status: 'watched' }, '2').expect(400);
  expect(await getRepository(TrackingState).count()).toBe(0);
});

it('keeps blocked titles out of reads and writes while distinguishing the same TMDB ID in another category', async () => {
  await save(first, '2').expect(200);
  await getRepository(Blocklist).insert({
    tmdbId: 45,
    mediaType: MediaType.TV,
  });
  await details('tv', '2').expect(404);
  await save({ ...first, episode: 2 }, '2').expect(400);
  expect((await get('2')).body.items).toEqual([]);
  expect(
    (
      await request(app)
        .get(root + '/history')
        .set('viewer', '2')
    ).body.items
  ).toEqual([]);
  await details('movie', '2').expect(200);
  await getRepository(Media).insert({
    tmdbId: 45,
    mediaType: MediaType.MOVIE,
    status: MediaStatus.BLOCKLISTED,
  });
  await details('movie', '2').expect(404);
  await save({ ...film, status: 'watched' }, '2').expect(400);
  expect(await getRepository(TrackingPlay).count()).toBe(1);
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
    .spyOn(tmdb, 'get')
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
