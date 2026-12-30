import TheMovieDb from '@server/api/themoviedb';
import { getRepository } from '@server/datasource';
import { StreamingConnection } from '@server/entity/StreamingConnection';
import {
  TrackingActivity,
  TrackingPlay,
  TrackingState,
} from '@server/entity/Tracking';
import { User } from '@server/entity/User';
import { recordObservations } from '@server/lib/tracking/state';
import { SyncInProgress } from '@server/lib/tracking/sync';
import { setupTestDb } from '@server/test/db';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  disconnect,
  exclusive,
  pull,
  schedule,
  status,
  syncStreamingAccounts,
} from './connections';
import { SourceError } from './source';
import { open, seal } from './vault';

// Keep the real scheduler lease, user checks, encrypted storage, matching and
// playback persistence. No browser process, provider account or network calls.
const fake = vi.hoisted(() => ({
  launchViewer: vi.fn(),
  readActivity: vi.fn(),
  capture: vi.fn(),

  browserOrigin: vi.fn(),
  stopDisplay: vi.fn(),
}));
vi.mock('./runtime', () => ({ launchViewer: fake.launchViewer }));
vi.mock('./api', () => ({
  readAccount: async (provider: string, saved: unknown) => ({
    events: await fake.readActivity(provider, saved),
    state: await fake.capture(),
  }),
}));
vi.mock('./display', () => ({
  browserOrigin: fake.browserOrigin,
  stopDisplay: fake.stopDisplay,
}));
setupTestDb();

const start = Date.parse('2026-03-08T10:00:00Z');
const minutes = (n: number) => new Date(start + n * 60000);
const archive = (text: string) => Buffer.from(text).toString('base64');
const pairing = {
  intervalHours: 6,
  profile: 'Test profile',
  state: archive('initial'),
};
const event = {
  observedAt: '2025-03-03T11:00:00Z',
  media: { mediaType: 'movie', title: 'Film', tmdbId: 45 },
};
const tmdb = TheMovieDb.prototype as unknown as {
  get(path: string): Promise<unknown>;
};
const repo = () => getRepository(StreamingConnection);
const user = (id = 1) => getRepository(User).findOneByOrFail({ id });
const row = () =>
  repo()
    .createQueryBuilder('link')
    .addSelect('link.vault')
    .where({ userId: 1, provider: 'prime' })
    .getOneOrFail();
let directory: string;
let owner: User;

beforeEach(async () => {
  directory = await realpath(
    await mkdtemp(join(tmpdir(), 'connection-fixtures-'))
  );
  vi.stubEnv('CONFIG_DIRECTORY', directory);
  vi.stubEnv('SEERR_STREAMING_KEY_FILE', undefined);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(start);
  owner = await user();
  fake.browserOrigin.mockReturnValue('https://test.invalid');
  fake.capture.mockResolvedValue(archive('refreshed'));
  fake.readActivity.mockResolvedValue([event]);
  vi.spyOn(tmdb, 'get').mockImplementation(async (path) => {
    if (path === '/movie/45')
      return { id: 45, title: 'Film', external_ids: {} };
    if (path === '/tv/99')
      return {
        id: 99,
        name: 'Show',
        external_ids: {},
        seasons: [{ season_number: 1, episode_count: 1 }],
      };
    if (path === '/tv/99/season/1')
      return {
        season_number: 1,
        episodes: [
          {
            episode_number: 1,
            season_number: 1,
            show_id: 99,
            air_date: '2022-10-25',
          },
        ],
      };
    throw new Error('Unexpected metadata request');
  });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  await rm(directory, { force: true, recursive: true });
});

it('verifies a fresh session before linking, returns counts only and reopens the renewed archive on replay', async () => {
  expect(await status(1, 'prime')).toEqual({ linked: false });
  await expect(pull(owner, 'prime')).rejects.toMatchObject({
    reason: 'signin',
  });
  fake.readActivity.mockResolvedValueOnce([
    event,
    { ...event, provider: 'hbo' },
    {
      provider: 'prime',
      sessionId: 'explicit-end',
      media: event.media,
      event: 'complete',
      observedAt: '2025-03-03T11:00:00Z',
    },
    { ...event, media: { ...event.media, title: 'Wrong film' } },
    { ...event, observedAt: 'invalid' },
  ]);
  const first = await pull(owner, 'prime', { pairing });
  expect(first).toEqual({
    linked: true,
    intervalHours: 6,
    lastSync: minutes(0),
    nextSync: minutes(360),
    imported: 1,
    skipped: 4,
    issue: null,
  });
  expect(await status(1, 'prime')).toEqual(first);
  expect(await status(2, 'prime')).toEqual({ linked: false });
  expect(fake.launchViewer).not.toHaveBeenCalled();
  expect(fake.readActivity).toHaveBeenCalledWith('prime', pairing);
  const saved = await row();
  expect(await open(1, 'prime', saved.vault)).toEqual({
    profile: pairing.profile,
    state: archive('refreshed'),
  });
  expect(await pull(owner, 'prime')).toMatchObject({ imported: 0, skipped: 1 });
  expect(fake.readActivity).toHaveBeenLastCalledWith('prime', {
    state: archive('refreshed'),
    profile: pairing.profile,
  });
  expect(fake.launchViewer).not.toHaveBeenCalled();
  expect(await getRepository(TrackingActivity).countBy({ userId: 1 })).toBe(1);
  expect(await getRepository(TrackingPlay).count()).toBe(0);
  expect(await getRepository(TrackingState).count()).toBe(0);
});

it('syncs measured Prime progress and only records an explicit completion once', async () => {
  for (const progressPercent of [53, 62, 54]) {
    fake.readActivity.mockResolvedValueOnce([{ ...event, progressPercent }]);
    await pull(owner, 'prime', progressPercent === 53 ? { pairing } : {});
  }
  expect(
    await getRepository(TrackingState).findOneBy({ userId: 1 })
  ).toMatchObject({ source: 'prime', status: 'watching', progressPercent: 62 });
  expect(await getRepository(TrackingPlay).count()).toBe(0);
  fake.readActivity.mockResolvedValue([{ ...event, completed: true }]);
  expect(await pull(owner, 'prime')).toMatchObject({ imported: 1 });
  expect(await pull(owner, 'prime')).toMatchObject({ imported: 0 });
  expect(await getRepository(TrackingPlay).count()).toBe(1);
  expect(await getRepository(TrackingActivity).count()).toBe(1);
  expect(
    await getRepository(TrackingState).findOneBy({ userId: 1 })
  ).toMatchObject({ status: 'watched' });
});

it('links a verified empty account and accepts HBO episode flags without inventing timestamps or overriding edits', async () => {
  fake.readActivity.mockResolvedValueOnce([]);
  expect(await pull(owner, 'hbo', { pairing })).toMatchObject({
    linked: true,
    imported: 0,
  });
  const media = { mediaType: 'tv' as const, tmdbId: 99, season: 1, episode: 1 };
  fake.readActivity.mockResolvedValue([
    { media: { ...media, title: 'Show' }, completed: true },
    { media: event.media, completed: true },
    { media, completed: false },
  ]);
  expect(await pull(owner, 'hbo')).toMatchObject({ imported: 1, skipped: 2 });
  expect(await pull(owner, 'hbo')).toMatchObject({ imported: 0 });
  const states = getRepository(TrackingState);
  expect(await states.findOneBy({ userId: 1 })).toMatchObject({
    status: 'watched',
    source: 'hbo',
  });
  await recordObservations(1, [
    { ...media, source: 'manual', status: 'planned' },
  ]);
  await pull(owner, 'hbo');
  expect(await states.findOneBy({ userId: 1 })).toMatchObject({
    status: 'planned',
    source: 'manual',
  });
  expect(await getRepository(TrackingPlay).count()).toBe(0);
  expect(await getRepository(TrackingActivity).count()).toBe(0);
});

it('rejects a stale preview before launch and an expired session after reading, before writes', async () => {
  await expect(pull(await user(2), 'prime', { pairing })).rejects.toMatchObject(
    { reason: 'signin' }
  );
  await expect(
    pull(owner, 'prime', { pairing, valid: async () => false })
  ).rejects.toMatchObject({ reason: 'signin' });
  expect(fake.launchViewer).not.toHaveBeenCalled();
  const valid = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
  await expect(pull(owner, 'prime', { pairing, valid })).rejects.toMatchObject({
    reason: 'signin',
  });
  expect(fake.readActivity).toHaveBeenCalledTimes(1);
  expect(await repo().count()).toBe(0);
  expect(await getRepository(TrackingActivity).count()).toBe(0);
});

it('retains the original link and schedule if a replacement cannot verify its profile or complete a read', async () => {
  await pull(owner, 'prime', { pairing });
  const before = await row();
  const next = {
    ...pairing,
    intervalHours: 12,
    profile: 'Replacement',
    state: archive('alternate'),
  };
  fake.readActivity
    .mockRejectedValueOnce(new SourceError('profile'))
    .mockRejectedValueOnce(new SourceError('unavailable'));
  await expect(pull(owner, 'prime', { pairing: next })).rejects.toMatchObject({
    reason: 'profile',
  });
  await expect(pull(owner, 'prime', { pairing: next })).rejects.toMatchObject({
    reason: 'unavailable',
  });
  fake.capture.mockRejectedValueOnce(new Error('private capture error'));
  await expect(pull(owner, 'prime', { pairing: next })).rejects.toMatchObject({
    reason: 'unavailable',
  });
  expect(await row()).toEqual(before);
  expect(fake.readActivity).toHaveBeenCalledTimes(4);
});

it('keeps the previous encrypted connection on a metadata outage during replacement', async () => {
  await pull(owner, 'prime', { pairing });
  const before = await row();
  vi.mocked(tmdb.get).mockRejectedValueOnce(new Error('metadata outage'));
  const next = { ...pairing, profile: 'Replacement', intervalHours: 1 };
  await expect(pull(owner, 'prime', { pairing: next })).rejects.toMatchObject({
    reason: 'unavailable',
  });
  expect(await row()).toEqual(before);
});

it.each(['signin', 'profile'] as const)(
  'suspends automatic work on %s and permits an explicit reconnect',
  async (reason) => {
    await pull(owner, 'prime', { pairing });
    const previous = await row();
    fake.readActivity.mockRejectedValueOnce(new SourceError(reason));
    vi.setSystemTime(minutes(360));
    await syncStreamingAccounts();
    expect(await row()).toMatchObject({
      issue: reason,
      nextSync: null,
      lastSync: minutes(0),
      failures: 1,
      vault: previous.vault,
    });
    await schedule(1, 'prime', 12);
    vi.setSystemTime(minutes(1440));
    await syncStreamingAccounts();
    expect(fake.readActivity).toHaveBeenCalledTimes(2);
    fake.capture.mockResolvedValueOnce(archive('reconnected'));
    const result = await pull(owner, 'prime', { pairing });
    expect(result).toMatchObject({
      issue: null,
      intervalHours: 6,
      nextSync: minutes(1800),
      lastSync: minutes(1440),
    });
    const renewed = await row();
    expect(renewed.failures).toBe(0);
    expect((await open(1, 'prime', renewed.vault)).state).toBe(
      archive('reconnected')
    );
  }
);

it('honours disabled schedules, rechecks due time under a lease, backs off on transient errors and resets on recovery', async () => {
  await expect(schedule(1, 'prime', 6)).rejects.toMatchObject({
    reason: 'signin',
  });
  await pull(owner, 'prime', { pairing });
  const saved = await row();
  await schedule(1, 'prime', 0);
  expect((await row()).nextSync).toBeNull();
  await syncStreamingAccounts();
  await schedule(1, 'prime', 1);
  expect((await row()).vault).toBe(saved.vault);
  await pull(owner, 'prime', { scheduled: true });
  vi.setSystemTime(minutes(60));
  fake.browserOrigin.mockReturnValueOnce(null);
  await syncStreamingAccounts();
  await exclusive(1, 'prime', async () => {
    await expect(
      exclusive(1, 'prime', async () => true)
    ).rejects.toBeInstanceOf(SyncInProgress);
    await syncStreamingAccounts();
  });
  expect(fake.readActivity).toHaveBeenCalledTimes(1);
  fake.readActivity
    .mockRejectedValueOnce(new Error('private session error'))
    .mockRejectedValueOnce(new SourceError('unavailable'));
  await syncStreamingAccounts();
  expect(await row()).toMatchObject({
    issue: 'unavailable',
    failures: 1,
    nextSync: minutes(65),
    vault: saved.vault,
  });
  vi.setSystemTime(minutes(65));
  await syncStreamingAccounts();
  expect(await row()).toMatchObject({
    failures: 2,
    nextSync: minutes(75),
    lastSync: minutes(0),
  });
  vi.setSystemTime(minutes(75));
  await syncStreamingAccounts();
  expect(await row()).toMatchObject({
    issue: null,
    failures: 0,
    nextSync: minutes(135),
    lastSync: minutes(75),
    imported: 0,
    skipped: 1,
  });
});

it('refuses scheduled work after password or permission changes without opening a browser', async () => {
  await pull(owner, 'prime', { pairing });
  await getRepository(User).update(1, { passwordChangedAt: minutes(2) });
  vi.setSystemTime(minutes(360));
  await syncStreamingAccounts();
  expect(await row()).toMatchObject({ issue: 'signin', nextSync: null });
  await expect(pull(owner, 'prime', { pairing })).rejects.toMatchObject({
    reason: 'signin',
  });
  await repo().update(
    { userId: 1, provider: 'prime' },
    {
      nextSync: minutes(360),
      issue: null,
      vault: await seal(1, 'prime', pairing),
    }
  );
  await getRepository(User).update(1, { permissions: 0 });
  await syncStreamingAccounts();
  expect(await row()).toMatchObject({ issue: 'signin', nextSync: null });
  expect(fake.readActivity).toHaveBeenCalledTimes(1);
});

it('disconnects only the selected account and service, retains history and cancels its pending display', async () => {
  await pull(owner, 'prime', { pairing });
  for (const [userId, provider] of [
    [1, 'hbo'],
    [2, 'prime'],
  ] as const) {
    await repo().insert({
      userId,
      provider,
      vault: await seal(userId, provider, pairing),
    });
  }
  expect(await disconnect(1, 'prime')).toEqual({ linked: false });
  expect(fake.stopDisplay).toHaveBeenCalledWith(1, 'prime');
  expect(await status(1, 'prime')).toEqual({ linked: false });
  expect(await status(1, 'hbo')).toMatchObject({ linked: true });
  expect(await status(2, 'prime')).toMatchObject({ linked: true });
  expect(await getRepository(TrackingActivity).countBy({ userId: 1 })).toBe(1);
});
