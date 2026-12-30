import PlexAPI, { sanitizePlexMetadata } from '@server/api/plexapi';
import PlexTvAPI from '@server/api/plextv';
import { MediaType } from '@server/constants/media';
import { MetadataProviderType } from '@server/constants/metadata';
import { MediaServerType } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { User } from '@server/entity/User';
import { clearPlexServerTokensForTests } from '@server/lib/mediaServerAvailability';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, it, mock } from 'node:test';
import { pullPlex } from './plex';

setupTestDb();

const movie = { mediaType: MediaType.MOVIE, tmdbId: 42 } as const;
const series = { mediaType: MediaType.TV, tmdbId: 42 } as const;
const date = 1_715_000_123;
const metadata = (fields: Record<string, unknown> = {}) => {
  const item = sanitizePlexMetadata({
    type: 'movie',
    ratingKey: '10',
    librarySectionID: 1,
    Guid: [{ id: 'tmdb://42' }],
    viewCount: 2,
    lastViewedAt: date,
    ...fields,
  });
  assert.ok(item);
  return item;
};
const show = () =>
  metadata({
    type: 'show',
    ratingKey: '20',
    librarySectionID: '2',
    Guid: [{ id: 'tvdb://199' }],
  });
const episode = (index: number, fields: Record<string, unknown> = {}) =>
  metadata({
    type: 'episode',
    librarySectionID: 2,
    ratingKey: String(100 + index),
    grandparentRatingKey: '20',
    parentIndex: 2,
    index,
    ...fields,
  });

let viewer: User;
let restore: () => void;
beforeEach(async () => {
  const settings = getSettings();
  const original = settings.plex;
  const type = settings.main.mediaServerType;
  restore = () => {
    settings.plex = original;
    settings.main.mediaServerType = type;
  };
  settings.main.mediaServerType = MediaServerType.PLEX;
  settings.plex = {
    name: 'Test',
    machineId: 'fixture',
    ip: 'plex.invalid',
    port: 32400,
    libraries: [
      { id: '1', name: 'Movies', enabled: true, type: 'movie' },
      {
        id: '2',
        name: 'TV',
        enabled: true,
        type: 'show',
        episodeOrderProvider: MetadataProviderType.TMDB,
      },
    ],
  };
  viewer = await getRepository(User).findOneByOrFail({ id: 2 });
  await getRepository(User).update(viewer.id, {
    plexToken: 'viewer-account-token',
  });
  await getRepository(Media).save([
    new Media({ ...movie, ratingKey: '10', ratingKey4k: '10' }),
    new Media({ ...series, ratingKey: '20', tvdbId: 199 }),
  ]);
  mock.method(
    PlexTvAPI.prototype,
    'getServerAccessToken',
    async () => 'shared-server-token'
  );
  mock.method(PlexAPI.prototype, 'getStatus', async () => ({
    MediaContainer: { machineIdentifier: 'fixture' },
  }));
  mock.method(PlexAPI.prototype, 'getMetadata', async (key: string) =>
    key === '20' ? show() : metadata()
  );
  mock.method(PlexAPI.prototype, 'getAllLeavesMetadata', async () => [
    episode(1),
  ]);
});

afterEach(() => {
  mock.restoreAll();
  clearPlexServerTokensForTests();
  restore();
});

it('uses the viewer server token, deduplicates titles and quality roots, and emits the last known watch only', async () => {
  const lookup = mock.method(
    PlexAPI.prototype,
    'getMetadata',
    async function (this: PlexAPI, key: string) {
      const client = Reflect.get(this, 'axios');
      assert.equal(
        client.defaults.headers['X-Plex-Token'],
        'shared-server-token'
      );
      assert.equal(key, '10');
      return metadata();
    }
  );
  const result = await pullPlex(viewer, [movie, movie]);
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(result.skipped, 0);
  assert.equal(result.events.length, 1);
  const { externalId, ...watch } = result.events[0];
  assert.deepEqual(watch, {
    ...movie,
    status: 'watched',
    occurredAt: new Date(date * 1000).toISOString(),
  });
  assert.ok(externalId.length <= 180 && !externalId.includes('token'));
  assert.deepEqual(await pullPlex(viewer, [movie]), result);
});

it('reads TMDB and TVDB matched titles independently and validates episode coordinates and progress', async () => {
  mock.method(PlexAPI.prototype, 'getAllLeavesMetadata', async () => [
    episode(1),
    episode(2, {
      viewCount: 0,
      viewOffset: 123_999,
      duration: 3600_000,
      lastViewedAt: undefined,
    }),
    episode(3, { viewCount: 0, viewOffset: 0 }),
    episode(4, { parentIndex: undefined }),
    episode(5, { grandparentRatingKey: '999' }),
    episode(6, { librarySectionID: 3 }),
    episode(7, { viewCount: 0, viewOffset: 60_000, duration: 20_000 }),
    episode(0),
  ]);
  const result = await pullPlex(viewer, [
    series,
    movie,
    { ...movie, tmdbId: 999 },
  ]);
  assert.equal(result.skipped, 1);
  assert.deepEqual(
    result.events.map(({ externalId, ...event }) => {
      assert.ok(externalId);
      return event;
    }),
    [
      {
        ...movie,
        status: 'watched',
        occurredAt: new Date(date * 1000).toISOString(),
      },
      {
        ...series,
        season: 2,
        episode: 1,
        status: 'watched',
        occurredAt: new Date(date * 1000).toISOString(),
      },
      {
        ...series,
        season: 2,
        episode: 2,
        status: 'watching',
        positionSeconds: 123,
        durationSeconds: 3600,
      },
    ]
  );
});

it('merges editions by most recent evidence and tolerates a denied edition', async () => {
  await getRepository(Media).update(movie, { ratingKey4k: '11' });
  const lookup = mock.method(
    PlexAPI.prototype,
    'getMetadata',
    async (key: string) =>
      key === '10'
        ? metadata()
        : metadata({
            ratingKey: key,
            lastViewedAt: date + 20,
            viewCount: 0,
            viewOffset: 120_500,
            Media: [{ duration: 10_000_000 }],
          })
  );
  const result = await pullPlex(viewer, [movie]);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].positionSeconds, 120);
  assert.equal(result.events[0].durationSeconds, 10_000);
  lookup.mock.mockImplementationOnce(async () => {
    throw { response: { status: 403 } };
  });
  assert.deepEqual(await pullPlex(viewer, [movie]), result);
});

it('skips contradictory metadata and unconfirmed episode ordering', async () => {
  getSettings().plex.libraries[1].episodeOrderProvider =
    MetadataProviderType.TVDB;
  mock.method(PlexAPI.prototype, 'getMetadata', async (key: string) =>
    key === '10' ? metadata({ Guid: [{ id: 'tmdb://666' }] }) : show()
  );
  assert.deepEqual(await pullPlex(viewer, [movie, series]), {
    events: [],
    skipped: 2,
  });
});

it('refuses to fall back to the owner or the caller-supplied token', async () => {
  await getRepository(User).update(viewer.id, { plexToken: null });
  viewer.plexToken = 'stale-credential';
  await assert.rejects(pullPlex(viewer, [movie]), /Link a Plex account/);
});

it('checks server identity even for an empty list', async () => {
  mock.method(PlexAPI.prototype, 'getStatus', async () => ({
    MediaContainer: { machineIdentifier: 'other' },
  }));
  await assert.rejects(pullPlex(viewer, []), /could not be verified/);
});

it('rejects transient failures without exposing provider credentials', async () => {
  mock.method(PlexAPI.prototype, 'getMetadata', async () => {
    throw new Error('token in upstream failure');
  });
  await assert.rejects(pullPlex(viewer, [movie]), {
    message: 'Plex playback metadata could not be read.',
  });
});

it('drops observations if credentials rotate during a pull', async () => {
  mock.method(PlexAPI.prototype, 'getMetadata', async () => {
    await getRepository(User).update(viewer.id, { plexToken: 'rotated' });
    return metadata();
  });
  await assert.rejects(pullPlex(viewer, [movie]), /authority changed/);
});
