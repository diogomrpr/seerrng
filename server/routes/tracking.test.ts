import TheMovieDb from '@server/api/themoviedb';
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
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { Watchlist } from '@server/entity/Watchlist';
import {
  retryMinutes,
  setPreferences,
  syncDueUsers,
} from '@server/lib/tracking/sync';
import { checkUser } from '@server/middleware/auth';
import csrfProtection from '@server/middleware/csrfProtection';
import { setupTestDb } from '@server/test/db';
import cookieParser from 'cookie-parser';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import session from 'express-session';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import clientApiKeys from './clientApiKeys';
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
app.use(
  session({
    secret: randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
  })
);
app.post('/playback-fixture', (req, res) => {
  req.session.userId = req.header('fixture-account') === '1' ? 1 : 2;
  req.session.credentialVersion = 0;
  res.sendStatus(204);
});
app.use('/api/v1', checkUser);
app.use('/api/v1/auth/client-tokens', clientApiKeys);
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

const eventUrl = root + '/events';
const importUrl = root + '/import';
const preview = 'X-Tracking-User-Id';
const datedFilm = { media: film, observedOn: '2024-06-02' };
const primeBatch = { provider: 'prime', records: [datedFilm] };
const imported = { recorded: 1, unchanged: 0, unmatched: 0, conflicts: 0 };
const unchanged = { ...imported, recorded: 0, unchanged: 1 };
const tokens = '/api/v1/auth/client-tokens';
const observation = {
  sessionId: 'session-one',
  provider: 'netflix',
  event: 'pause',
  observedAt: '2024-06-02T10:00:00Z',
  positionSeconds: 420,
  durationSeconds: 1200,
  media: { ...series, season: 1, episode: 1 },
};
const connect = async () => {
  const agent = request.agent(app);
  await agent.post('/playback-fixture').expect(204);
  const { body } = await agent
    .post(tokens)
    .send({ name: 'Playback', scopes: ['playback'] })
    .expect(201);
  return {
    agent,
    token: body.token as string,
    id: body.id as number,
    send: (event: object) =>
      request(app).post(eventUrl).set('X-API-Key', body.token).send(event),
  };
};

it('binds native imports to a verified browser session, its preview and the usual CSRF protection', async () => {
  const guarded = express();
  guarded.use(cookieParser());
  guarded.use(csrfProtection());
  guarded.get('/csrf-fixture', (req, res) =>
    res.json({ token: req.csrfToken() })
  );
  guarded.use(app);
  guarded.use(errorHandler);
  const browser = request.agent(guarded);
  const csrf = (await browser.get('/csrf-fixture')).body.token;
  await browser.post('/playback-fixture').set('X-XSRF-TOKEN', csrf).expect(204);
  await browser.post(importUrl).set(preview, '2').send(primeBatch).expect(403);
  const submit = () => browser.post(importUrl).set('X-XSRF-TOKEN', csrf);
  await submit().set(preview, '1').send(primeBatch).expect(403);
  await submit()
    .set(preview, '2')
    .set('X-API-User', '1')
    .send(primeBatch)
    .expect(403);
  await submit().send(primeBatch).expect(400);
  await request(app)
    .post(importUrl)
    .set(preview, '2')
    .send(primeBatch)
    .expect(401);
  await request(app)
    .post(importUrl)
    .set(preview, '2')
    .set('viewer', '2')
    .send(primeBatch)
    .expect(403);
  const { token } = await connect();
  await submit()
    .set(preview, '2')
    .set('X-API-Key', token)
    .send(primeBatch)
    .expect(401);
  expect(await getRepository(TrackingActivity).count()).toBe(0);
  const result = await submit()
    .set(preview, '2')
    .send(primeBatch)
    .expect(200, imported);
  expect(result.headers['cache-control']).toContain('no-store');
  expect((await get()).body.activity).toEqual([]);
  expect((await get('2')).body.activity).toMatchObject([
    { source: 'prime', title: 'Film' },
  ]);
});

it('rejects invalid batches in full, even when the first row is valid', async () => {
  const browser = request.agent(app);
  await browser.post('/playback-fixture').expect(204);
  const submit = (batch: object) =>
    browser.post(importUrl).set(preview, '2').send(batch);
  for (const body of [
    { ...primeBatch, userId: 2 },
    { ...primeBatch, provider: 'netflix' },
    { ...primeBatch, records: [] },
    { ...primeBatch, records: Array(11).fill(datedFilm) },
    ...[
      { event: 'complete' },
      { profile: 'Someone' },
      { positionSeconds: 42 },
      { playedSeconds: 604801 },
      { observedOn: '2024-02-31' },
      { observedAt: '2024-06-01T22:00:00Z' },
      { observedAt: '2024-06-02T10:00:00+01:00' },
      { media: { ...film, title: 'https://example.invalid/title' } },
      { media: series },
    ].map((fields) => ({
      ...primeBatch,
      records: [datedFilm, { ...datedFilm, ...fields }],
    })),
  ])
    await submit(body).expect(400);
  expect(await getRepository(TrackingActivity).count()).toBe(0);
});

it('merges with old Prime observations and preserves exact sessions and conflicting durations', async () => {
  const { agent, send } = await connect();
  const submit = (records: object[]) =>
    agent
      .post(importUrl)
      .set(preview, '2')
      .send({ provider: 'prime', records });
  const precise = {
    ...datedFilm,
    observedAt: '2024-06-02T09:32:00Z',
    playedSeconds: 1200,
  };
  const legacy = {
    provider: 'prime',
    event: 'activity',
    sessionId: 'old-reader',
  };
  await send({ ...legacy, ...datedFilm }).expect(201);
  await submit([datedFilm]).expect(200, unchanged);
  await submit([
    precise,
    precise,
    { ...precise, playedSeconds: 30 },
    { ...datedFilm, media: { ...film, title: 'Another film' } },
  ]).expect(200, { recorded: 1, unchanged: 1, unmatched: 1, conflicts: 1 });
  await send({ ...legacy, ...precise }).expect(200);
  await submit([datedFilm]).expect(200, unchanged);
  await submit([{ ...precise, observedAt: '2024-06-02T18:32:00Z' }]).expect(
    200,
    imported
  );
  expect((await get('2')).body).toMatchObject({
    history: [],
    items: [],
    stats: { plays: 0 },
    activity: [
      {
        source: 'prime',
        observedAt: '2024-06-02T18:32:00.000Z',
        playedSeconds: 1200,
      },
      {
        source: 'prime',
        observedAt: '2024-06-02T09:32:00.000Z',
        playedSeconds: 1200,
      },
    ],
  });
  expect(await getRepository(Watchlist).count()).toBe(0);
});

it('imports only accessible HBO Max episodes and safely resumes a partial batch after a metadata outage', async () => {
  const browser = request.agent(app);
  await browser.post('/playback-fixture').expect(204);
  const records = [
    datedFilm,
    {
      ...datedFilm,
      media: { ...series, season: 1, episodeTitle: 'Episode 2' },
    },
  ];
  const submit = () =>
    browser
      .post(importUrl)
      .set(preview, '2')
      .send({ provider: 'hbo', records });
  const original = vi.mocked(tmdb.get).getMockImplementation()!;
  vi.mocked(tmdb.get).mockImplementation(async (path) => {
    if (path === '/tv/45') throw new Error('private upstream diagnostics');
    return original(path);
  });
  const failed = await submit().expect(503);
  expect(failed.text).not.toContain('private upstream diagnostics');
  vi.mocked(tmdb.get).mockImplementation(original);
  await submit().expect(200, { ...imported, unchanged: 1 });
  await getRepository(Blocklist).insert({
    tmdbId: 45,
    mediaType: MediaType.MOVIE,
  });
  await submit().expect(200, { ...unchanged, unmatched: 1 });
  expect((await get('2')).body.activity).toMatchObject([
    { source: 'hbo', season: 1, episode: 2 },
  ]);
  expect((await get()).body.activity).toEqual([]);
  expect(await getRepository(TrackingPlay).count()).toBe(0);
  expect(await getRepository(TrackingState).count()).toBe(0);
});

it('returns Retry-After at the per-viewer batch limit', async () => {
  const browser = request.agent(app);
  await browser
    .post('/playback-fixture')
    .set('fixture-account', '1')
    .expect(204);
  const submit = () =>
    browser.post(importUrl).set(preview, '1').send(primeBatch);
  for (let i = 0; i < 30; i++)
    await submit().expect(200, i ? unchanged : imported);
  const response = await submit().expect(429);
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
});

it('limits playback to a revocable, write-only client for the token owner', async () => {
  const { agent, token, id, send } = await connect();
  await agent
    .post(tokens)
    .send({ name: 'Both', scopes: ['playback', 'discover'] })
    .expect(400);
  const other = await agent.post(tokens).send({ name: 'Reader' }).expect(201);
  await request(app).post(eventUrl).send(observation).expect(401);
  await agent.post(eventUrl).send(observation).expect(403);
  await request(app)
    .post(eventUrl)
    .set('X-API-Key', other.body.token)
    .send(observation)
    .expect(401);
  for (const path of [
    root,
    root + '/activity',
    root + '/history',
    '/api/v1/auth/me',
  ])
    await request(app).get(path).set('X-API-Key', token).expect(401);
  await request(app)
    .put(root + '/state')
    .set('X-API-Key', token)
    .send(first)
    .expect(401);
  await send({ ...observation, userId: 1 }).expect(400);
  await send(observation).set('X-API-User', '1').expect(400);
  await send(observation).expect(201);
  await agent.delete(tokens + '/' + id).expect(204);
  await send(observation).expect(401);
  expect((await get()).body.items).toEqual([]);
  expect((await get('2')).body.items[0].resumeEpisode.positionSeconds).toBe(
    420
  );
});

it('carries a paused stream into resume, completes it once and preserves distinct plays', async () => {
  const { send } = await connect();
  const completed = {
    ...observation,
    event: 'complete',
    positionSeconds: 1199,
    observedAt: '2024-06-02T11:00:00Z',
  };
  await send(observation).expect(201);
  await send(observation).expect(200);
  expect((await get('2')).body).toMatchObject({
    history: [],
    items: [{ continueWatching: true, resumeEpisode: { episode: 1 } }],
  });
  await send({
    ...observation,
    positionSeconds: 1200,
    event: 'progress',
    observedAt: '2024-06-02T10:55:00Z',
  }).expect(201);
  expect((await get('2')).body.history).toEqual([]);
  const attempts = await Promise.all([send(completed), send(completed)]);
  expect(attempts.map((r) => r.status).sort()).toEqual([200, 201]);
  await send({ ...completed, observedAt: '2024-06-02T11:01:00Z' }).expect(200);
  await send({ ...completed, sessionId: 'same-time' }).expect(200);
  await send({ ...observation, observedAt: '2024-06-04T11:00:00Z' }).expect(
    200
  );
  await send({
    ...completed,
    observedAt: '2024-06-01T10:00:00Z',
    sessionId: 'older',
  }).expect(201);
  await send({
    ...completed,
    observedAt: '2024-07-01T10:00:00Z',
    sessionId: 'rewatch',
  }).expect(201);
  expect((await get('2')).body).toMatchObject({
    stats: { episodes: 1, plays: 3 },
    items: [{ nextEpisode: { episode: 2 } }],
    history: [
      { source: 'netflix', occurredAt: '2024-07-01T10:00:00.000Z' },
      { source: 'netflix' },
      { source: 'netflix' },
    ],
  });
  await save({ ...first, status: 'planned' }, '2').expect(200);
  await send({ ...completed, sessionId: 'delayed' }).expect(200);
  expect((await get('2')).body.stats.plays).toBe(2);
});

it('never promotes dated profile activity into a watched item, watchlist or position', async () => {
  const { send } = await connect();
  const row = {
    provider: 'prime',
    sessionId: 'day-one',
    event: 'activity',
    observedOn: '2024-06-01',
    media: film,
  };
  await send(row).expect(201);
  await send({ ...row, sessionId: 'retried' }).expect(200);
  await send({ ...row, observedOn: '2024-06-02' }).expect(201);
  await send({ ...row, observedOn: '2024-02-31' }).expect(400);
  await send({ ...row, positionSeconds: 10 }).expect(400);
  expect((await get('2')).body).toMatchObject({
    stats: { plays: 0 },
    items: [],
    history: [],
    activity: [
      { title: 'Film', observedOn: '2024-06-02', source: 'prime' },
      { observedOn: '2024-06-01' },
    ],
  });
  expect((await get()).body.activity).toEqual([]);
  const read = () =>
    request(app)
      .get(root + '/activity')
      .set('viewer', '2');
  const result = await read().expect(200);
  expect(result.body.items).toHaveLength(2);
  expect(
    (await read().query({ before: result.body.items[0].id })).body.items
  ).toHaveLength(1);
  await getRepository(Blocklist).insert({
    tmdbId: 45,
    mediaType: MediaType.MOVIE,
  });
  expect((await read()).body.items).toEqual([]);
  await send(row).expect(422);
  expect((await get('2')).body.activity).toEqual([]);
});

it('accepts a measured shelf position without rewinding progress or replacing an edit', async () => {
  const { send } = await connect();
  const snapshot = {
    ...observation,
    event: 'resume',
    media: film,
    provider: 'apple',
  };
  await send(snapshot).expect(201);
  await send({
    ...snapshot,
    positionSeconds: 35,
    observedAt: '2024-06-03T11:00:00Z',
  }).expect(200);
  await send({
    ...snapshot,
    provider: 'disney',
    observedAt: '2024-06-04T11:00:00Z',
  }).expect(200);
  expect((await get('2')).body.items[0]).toMatchObject({
    positionSeconds: 420,
    continueWatching: true,
  });
  await save({ ...film, status: 'dropped' }, '2').expect(200);
  await send({
    ...snapshot,
    positionSeconds: 900,
    observedAt: new Date().toISOString(),
  }).expect(200);
  expect((await get('2')).body.items[0].status).toBe('dropped');
});

it('rejects uncertain matches, future episodes, invalid completion evidence and inaccessible titles', async () => {
  const { send } = await connect();
  for (const invalid of [
    { event: 'complete' },
    { observedAt: '2099-01-01T00:00:00Z' },
    { durationSeconds: 0 },
    { positionSeconds: 1400 },
    { media: { ...series, episode: 1 } },
    { media: { ...film, episode: 1 } },
    { media: { ...film, title: 'https://example.test/' } },
    { provider: 'other' },
    { sessionId: 'not a key' },
  ])
    await send({ ...observation, ...invalid }).expect(400);
  await send({
    ...observation,
    media: { ...observation.media, episode: 3 },
  }).expect(422);
  await send({
    ...observation,
    media: { ...observation.media, episodeTitle: 'Wrong' },
  }).expect(422);
  await send({ ...observation, media: { ...film, tmdbId: 999 } }).expect(503);
  await getRepository(Blocklist).insert({
    tmdbId: 45,
    mediaType: MediaType.TV,
  });
  await send(observation).expect(422);
  expect(await getRepository(TrackingState).count()).toBe(0);
});

it('resolves a unique episode name, carries percentage without inventing time, and upgrades to measured seconds', async () => {
  const { send } = await connect();
  const shelf = {
    provider: 'disney',
    event: 'resume',
    media: { ...series, season: 1, episodeTitle: 'Episode 2' },
    sessionId: 'shelf',
    progressPercent: 53,
    observedAt: observation.observedAt,
  };
  await send({ ...shelf, event: 'progress' }).expect(400);
  await send({ ...shelf, progressPercent: 100 }).expect(400);
  await send({ ...shelf, positionSeconds: 2, durationSeconds: 3 }).expect(400);
  await send(shelf).expect(201);
  expect((await get('2')).body).toMatchObject({
    history: [],
    items: [
      {
        continueWatching: true,
        resumeEpisode: {
          episode: 2,
          progressPercent: 53,
          positionSeconds: 0,
          durationSeconds: 0,
        },
      },
    ],
  });
  await send({
    ...observation,
    provider: 'disney',
    media: shelf.media,
    observedAt: '2024-06-02T10:01:00Z',
  }).expect(201);
  const updated = (await get('2')).body.items[0].resumeEpisode;
  expect(updated.positionSeconds).toBe(420);
  expect(updated.progressPercent).toBeUndefined();
  await send({
    ...shelf,
    progressPercent: 80,
    observedAt: '2024-06-02T10:02:00Z',
  }).expect(200);
});

it('upgrades a day-only history row with precise export data and preserves same-day sessions', async () => {
  const { send } = await connect();
  const day = {
    provider: 'netflix',
    sessionId: 'history',
    event: 'activity',
    observedOn: '2024-06-02',
    media: film,
  };
  const precise = {
    ...day,
    observedAt: '2024-06-02T10:03:00Z',
    playedSeconds: 390,
  };
  await send(day).expect(201);
  await send(precise).expect(201);
  await send(precise).expect(200);
  await send({ ...precise, observedAt: '2024-06-02T15:00:00Z' }).expect(201);
  await send(day).expect(200);
  await send({ ...precise, observedOn: '2024-06-05' }).expect(400);
  const dashboard = (await get('2')).body;
  expect(dashboard.activity).toMatchObject([
    { observedAt: '2024-06-02T15:00:00.000Z', playedSeconds: 390 },
    { observedAt: '2024-06-02T10:03:00.000Z', playedSeconds: 390 },
  ]);
  expect(dashboard.stats.plays).toBe(0);
});

it('retains a single absolute session after timezone changes and avoids gaps on an outage', async () => {
  const { send } = await connect();
  const entry = {
    provider: 'prime',
    sessionId: 'late',
    event: 'activity',
    media: film,
    observedOn: '2024-06-02',
    observedAt: '2024-06-02T23:30:00Z',
  };
  await send(entry).expect(201);
  await setPreferences(2, { timeZone: 'UTC' });
  await send(entry).expect(200);
  expect((await get('2')).body.activity).toHaveLength(1);
  vi.mocked(tmdb.get).mockRejectedValue(new Error('metadata outage'));
  await request(app)
    .get(root + '/activity')
    .set('viewer', '2')
    .expect(503);
  expect((await get('2')).body).toMatchObject({ partial: true, activity: [] });
});

it('delivers a filtered CSV to the authenticated tracking route and resumes from a private checkpoint', async () => {
  const { token } = await connect();
  const { readFileActivity } =
    await import('../../integrations/streaming-history/fileActivity.mjs');
  const { runOnce, readConfig } =
    await import('../../integrations/streaming-history/runner.mjs');
  const dir = await mkdtemp(path.join(tmpdir(), 'streaming-e2e-'));
  try {
    await mkdir(path.join(dir, 'exports'), { mode: 0o700 });
    const config = path.join(dir, 'config.json');
    await writeFile(
      config,
      JSON.stringify({
        exportDir: 'exports',
        stateDir: 'state',
        tokenFile: 'key',
        provider: 'netflix',
        exportProfile: 'Alice',
        seerrngUrl: 'https://seerrng.example.test',
        mappings: { 'Series S1E2': { ...series, season: 1, episode: 2 } },
      }),
      { mode: 0o600 }
    );
    await writeFile(path.join(dir, 'key'), token, { mode: 0o600 });
    await writeFile(
      path.join(dir, 'exports', 'ViewingActivity.csv'),
      [
        'Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country',
        'Alice,2024-06-02 12:15:00,00:12:07,,Series: Season 1: Episode 2,,TV,00:18:00,,PT',
        'Other,2024-06-02 12:17:00,00:01:50,,Series: Season 1: Episode 2,,TV,00:01:50,,PT',
      ].join('\n'),
      { mode: 0o600 }
    );
    const cfg = await readConfig(config);
    let deliveries = 0;
    const run = (mode: string) =>
      runOnce(cfg, mode, {
        readFileActivity,
        request: async (
          url: string,
          init: { headers: Record<string, string>; body: string }
        ) => {
          deliveries++;
          const response = await request(app)
            .post(new URL(url).pathname)
            .set(init.headers)
            .send(JSON.parse(init.body));
          return new Response(response.text, {
            status: response.status,
            headers: { 'Content-Type': response.headers['content-type'] },
          });
        },
      });
    await run('connect');
    await run('dry-run');
    expect(deliveries).toBe(0);
    expect(await run('once')).toMatchObject({ recorded: 1 });
    expect(await run('once')).toMatchObject({ recorded: 0, skipped: 1 });
    expect(deliveries).toBe(1);
    expect((await get('2')).body).toMatchObject({
      history: [],
      items: [],
      activity: [
        {
          title: 'Series',
          season: 1,
          episode: 2,
          source: 'netflix',
          observedAt: '2024-06-02T12:15:00.000Z',
          playedSeconds: 727,
        },
      ],
    });
    expect((await get()).body.activity).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
