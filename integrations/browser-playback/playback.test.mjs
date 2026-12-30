import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  deliver,
  hosts,
  identity,
  playback,
  validateMapping,
  validKey,
} from './bridge.mjs';

const origin = 'https://seerr.example.test:15061';
const enabled = Object.keys(hosts);
const config = { origin, enabled, mappings: {} };
const key = 'sngc_' + 'z'.repeat(43);
const token = async () => key;
const extensionId = 'fixture';
const senderFor = (url) => ({
  url,
  origin: new URL(url).origin,
  tab: { id: 5 },
  id: extensionId,
  frameId: 0,
});
const movie = { mediaType: 'movie', title: 'A Sunlit Harbor', year: 2024 };
const episode = {
  mediaType: 'tv',
  title: 'The Last Train',
  season: 2,
  episode: 3,
};

async function fixture(
  path,
  { title = '', session = '', json = [], pair = 'fixture-pair' } = {}
) {
  const handlers = {};
  const reports = [];
  let now = 0;
  class Video {
    duration = 1800;
    currentTime = 0;
    playbackRate = 1;
    getBoundingClientRect() {
      return { width: 600 };
    }
  }
  const video = new Video();
  await runInNewContext(
    await readFile(new URL('observe.js', import.meta.url), 'utf8'),
    {
      document: {
        visibilityState: 'visible',
        title,
        addEventListener: (name, fn) => {
          handlers[name] = fn;
        },
        querySelectorAll: () =>
          json.map((data) => ({ textContent: JSON.stringify(data) })),
      },
      location: new URL(path + '?private=not-exported#ignored'),
      navigator: { mediaSession: { metadata: { title: session } } },
      HTMLVideoElement: Video,
      crypto,
      performance: { now: () => now },
      chrome: {
        runtime: {
          sendMessage: async (msg) => {
            if (msg.type === 'enabled') return pair;
            reports.push(structuredClone(msg));
          },
        },
      },
    }
  );
  const send = (type, position, elapsed = 0, flags = {}) => {
    video.currentTime = position;
    now += elapsed * 1000;
    handlers[type]?.({ target: video, type, isTrusted: true, ...flags });
  };
  return { reports, send, video, handlers };
}

for (const [provider, suffix, meta, expected] of [
  [
    'netflix',
    '/watch/123',
    { title: 'A Sunlit Harbor (2024) - Netflix' },
    movie,
  ],
  [
    'disney',
    '/play/123',
    {
      json: [
        {
          '@type': 'TVEpisode',
          partOfSeries: { name: episode.title },
          partOfSeason: { seasonNumber: 2 },
          episodeNumber: 3,
        },
      ],
    },
    episode,
  ],
  ['prime', '/detail/123', { session: 'The Last Train S02E03' }, episode],
  [
    'apple',
    '/pt/movie/123',
    {
      json: [
        {
          '@graph': [
            {
              '@type': 'Movie',
              name: movie.title,
              datePublished: '2024-01-03',
            },
          ],
        },
      ],
    },
    movie,
  ],
]) {
  test(
    provider + ' synthetic playback preserves identity, pauses and replays',
    async () => {
      const path = 'https://' + hosts[provider] + suffix;
      const { reports, send, video } = await fixture(path, meta);
      send('playing', 0);
      send('timeupdate', 2, 2);
      assert.equal(reports.length, 0);
      send('timeupdate', 12, 10);
      send('timeupdate', 18, 6);
      send('pause', 19, 1);
      send('playing', 19);
      send('timeupdate', 52, 33);
      video.ended = true;
      send('pause', 1800, 1748);
      send('ended', 1800);
      video.ended = false;
      send('playing', 0);
      send('timeupdate', 12, 12);
      const events = reports.map((r) =>
        playback(r, senderFor(path), config, extensionId)
      );
      assert.deepEqual(
        events.map((e) => e.event),
        ['progress', 'pause', 'progress', 'complete', 'progress']
      );
      assert.equal(events[0].provider, provider);
      assert.deepEqual(events[0].media, expected);
      assert.equal(events[0].durationSeconds, 1800);
      assert.equal(events[0].positionSeconds, 12);
      assert.equal(events[0].sessionId, events[3].sessionId);
      assert.notEqual(events[3].sessionId, events[4].sessionId);
      assert.doesNotMatch(JSON.stringify(events), /https|private|fixture-pair/);
    }
  );
}

const path = 'https://www.netflix.com/watch/456';
const sender = senderFor(path);
const payload = {
  sessionId: crypto.randomUUID(),
  path,
  media: movie,
  event: 'progress',
  observedAt: new Date().toISOString(),
  durationSeconds: 600,
  positionSeconds: 127,
};

test('disconnected browser installs no handlers and synthetic events, short clips and seeks are ignored', async () => {
  assert.deepEqual((await fixture(path, { pair: null })).handlers, {});
  const { reports, send, video } = await fixture(path);
  send('playing', 0, 0, { isTrusted: false });
  send('timeupdate', 10, 10);
  video.duration = 60;
  send('playing', 0);
  send('timeupdate', 20, 20);
  video.duration = 600;
  send('playing', 0);
  send('timeupdate', 570, 1);
  assert.equal(reports.length, 0);
});
test('ambiguous data requires a deliberate per-path ID mapping', async () => {
  const { reports, send } = await fixture(path, {
    title: 'A Sunlit Harbor (2024)',
    session: 'Second Movie (2026)',
  });
  send('playing', 0);
  send('timeupdate', 15, 15);
  assert.equal(playback(reports[0], sender, config, extensionId), undefined);
  const target = { mediaType: 'tv', tvdbId: 123, season: 1, episode: 4 };
  const mappings = { [path]: validateMapping(path, target, enabled) };
  assert.deepEqual(
    playback(reports[0], sender, { ...config, mappings }, extensionId).media,
    target
  );
  assert.throws(() => validateMapping(path + '?id=private', target, enabled));
  assert.throws(() => validateMapping(path, target, ['prime']));
  assert.throws(() =>
    validateMapping(path, { mediaType: 'tv', tmdbId: 1 }, enabled)
  );
  assert.throws(() => validateMapping(path, movie, enabled));
});
test('worker rejects invalid media, times, extension or frame identity, foreign senders and altered paths', () => {
  for (const change of [
    { origin: 'https://evil.invalid' },
    { frameId: 1 },
    { id: 'other' },
    { url: path + '9' },
    { tab: { id: 5, incognito: true } },
    { documentLifecycle: 'prerender' },
    { url: 'http://www.netflix.com/watch/456' },
    { url: 'https://www.netflix.com.invalid/watch/456' },
  ]) {
    assert.equal(
      playback(payload, { ...sender, ...change }, config, extensionId),
      undefined
    );
  }
  for (const change of [
    { media: { mediaType: 'tv', title: 'TV' } },
    { event: 'complete' },
    { sessionId: 'bad' },
    { positionSeconds: 601 },
    { positionSeconds: 3.3 },
    { durationSeconds: Infinity },
    { observedAt: '2019-01-01' },
    { observedAt: 'invalid' },
    { event: 'delete' },
  ]) {
    assert.equal(
      playback({ ...payload, ...change }, sender, config, extensionId),
      undefined
    );
  }
  assert.equal(identity({ mediaType: 'movie', title: 'name only' }), undefined);
  const full = playback(
    {
      ...payload,
      apiKey: 'unsafe',
      userId: 1,
      provider: 'apple',
      media: { ...movie, unknown: 1 },
    },
    sender,
    config,
    extensionId
  );
  assert.deepEqual(full.media, movie);
  assert.equal(full.provider, 'netflix');
  assert.equal('userId' in full, false);
  assert.equal('apiKey' in full, false);
});

test('retry transient failures with identical body and credential isolated to the dedicated event endpoint', async () => {
  const messages = [];
  const event = playback(payload, sender, config, extensionId);
  const response = await deliver(
    origin,
    event,
    token,
    async (url, init) => {
      assert.equal(url, origin + '/api/v1/tracking/events');
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.headers['X-Api-Key'], key);
      messages.push(init.body);
      if (messages.length === 1) throw Error();
      return new Response(null, { status: messages.length === 2 ? 503 : 201 });
    },
    async () => {}
  );
  assert.equal(response, 'sent');
  assert.equal(messages.length, 3);
  assert.equal(new Set(messages).size, 1);
});
test('permanent errors stop, Retry-After is respected, no cross-account retries or owner keys', async () => {
  for (const status of [200, 400, 401, 403, 409, 422, 429]) {
    let count = 0;
    const result = await deliver(origin, {}, token, async () => {
      count++;
      return new Response(null, { status, headers: { 'Retry-After': '60' } });
    });
    assert.equal(count, 1);
    assert.equal(result, status === 200 ? 'sent' : String(status));
  }
  let reads = 0;
  assert.equal(
    await deliver(
      origin,
      {},
      async () => (++reads === 1 ? key : undefined),
      async () => new Response(null, { status: 500 }),
      async () => {}
    ),
    'off'
  );
  assert.equal(validKey('administrator-secret'), false);
  assert.equal(
    await deliver(
      origin,
      {},
      async () => undefined,
      () => assert.fail()
    ),
    'off'
  );
});
