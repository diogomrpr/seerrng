import { EventEmitter } from 'node:events';
import type { IncomingHttpHeaders } from 'node:http';
import type { RequestOptions } from 'node:https';
import { Readable } from 'node:stream';
import type { Cookie } from 'playwright-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  accountClient,
  encodeSession,
  inspectProfile,
  loginSession,
  readAccount,
} from './api';
import { SourceError } from './source';

const net = vi.hoisted(() => ({ request: vi.fn(), lookup: vi.fn() }));
vi.mock('node:https', () => ({
  request: net.request,
  default: { request: net.request },
}));
vi.mock('node:dns/promises', () => ({
  lookup: net.lookup,
  default: { lookup: net.lookup },
}));

const website = 'https://www.primevideo.com';
const catalogueSite = 'https://atv-ps-eu.primevideo.com';
const hbo = 'https://default.prd.api.hbomax.com';
const publicAddress = '1.1.1.1';
const profile = { id: 'fixture-viewer', name: 'Fixture' };
const profiles = { profiles: [{ ...profile, isSelected: true }] };
const cookie = (fields: Partial<Cookie> = {}): Cookie => ({
  name: 'session',
  value: 'synthetic',
  domain: 'www.primevideo.com',
  path: '/',
  secure: true,
  httpOnly: true,
  expires: -1,
  sameSite: 'Lax',
  ...fields,
});
const client = () => accountClient('prime', loginSession('prime', [cookie()]));
function response(
  body: unknown = {},
  headers: IncomingHttpHeaders = {},
  statusCode = 200
) {
  const buffers = Array.isArray(body)
    ? body
    : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))];
  return Object.assign(Readable.from(buffers), {
    statusCode,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}
const queued: (ReturnType<typeof response> | Error)[] = [];
const calls: RequestOptions[] = [];
const rotated = 'session=renewed; Secure; HttpOnly; Path=/';
const headers = (index: number) =>
  calls[index].headers as Record<string, string>;
beforeEach(() => {
  queued.length = 0;
  calls.length = 0;
  net.lookup.mockResolvedValue({ address: publicAddress, family: 4 });
  net.request.mockImplementation(
    (opts: RequestOptions, reply: (msg: Readable) => void) => {
      calls.push(opts);
      const req = new EventEmitter();
      return Object.assign(req, {
        end() {
          const entry = queued.shift() ?? response();
          if (entry instanceof Error) req.emit('error', entry);
          else reply(entry);
        },
      });
    }
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it('limits browser cookies to this service and respects domain, path, expiry and partition boundaries', async () => {
  const jar = loginSession('prime', [
    cookie(),
    cookie({ name: 'shared', domain: '.primevideo.com' }),
    cookie({ name: 'subpath', path: '/region/eu' }),
    cookie({ name: 'other', domain: '.hbomax.com' }),
    cookie({ name: 'parentOnly', domain: 'primevideo.com' }),
    cookie({ name: 'empty', value: '' }),
    cookie({ name: 'expired', expires: 123456 }),
    cookie({ name: 'epoch', expires: 0 }),
    cookie({ name: 'partitioned', partitionKey: 'https://example.invalid' }),
  ]);
  expect(jar.getCookieStringSync(catalogueSite)).toBe('shared=synthetic');
  expect(jar.getCookieStringSync(website).split('; ').sort()).toEqual([
    'session=synthetic',
    'shared=synthetic',
  ]);
  expect(jar.getCookieStringSync(website + '/region/eu/api')).toContain(
    'subpath=synthetic'
  );
  expect(jar.getCookieStringSync(hbo)).toBe('');
  await expect(
    inspectProfile('prime', [cookie({ domain: '.hbomax.com' })])
  ).rejects.toMatchObject({ reason: 'signin' });
  await expect(
    inspectProfile('prime', [cookie({ expires: 123456 })])
  ).rejects.toMatchObject({ reason: 'signin' });
  expect(net.lookup).not.toHaveBeenCalled();
  expect(calls).toHaveLength(0);
});

it('pins the public DNS result for TLS while retaining only the approved host and request headers', async () => {
  queued.push(
    response([Buffer.from('{"co'), Buffer.from('unt":2}')], {
      'content-type': 'application/vnd.fixture+json; charset=UTF-8',
    })
  );
  await expect(
    client().get(website + '/page?x=1#part', {
      Host: 'other.invalid',
      Cookie: 'foreign=ignore',
      Authorization: 'ignore',
      'x-disco-params': 'realm=bolt',
      'X-Api-Key': 'ignore',
      'User-Agent': 'ignore',
      Accept: 'text/html',
    })
  ).resolves.toEqual({ count: 2 });
  expect(net.lookup).toHaveBeenCalledWith('www.primevideo.com', { family: 4 });
  expect(calls[0]).toMatchObject({
    hostname: publicAddress,
    servername: 'www.primevideo.com',
    agent: false,
    port: 443,
    method: 'GET',
    path: '/page?x=1',
  });
  expect(calls[0].rejectUnauthorized).not.toBe(false);
  expect(calls[0].signal).toBeInstanceOf(AbortSignal);
  expect(headers(0)).toEqual({
    Host: 'www.primevideo.com',
    Accept: 'application/json',
    'Accept-Encoding': 'identity',
    Cookie: 'session=synthetic',
  });
});

it('rejects unauthorized origins and ports before DNS, including cross-provider calls', async () => {
  const api = client();
  for (const url of [
    'not a URL',
    'http://www.primevideo.com/',
    'https://www.primevideo.com:8443/',
    'https://other.invalid/',
    'https://www.primevideo.com.example.invalid/',
    'https://user@www.primevideo.com/',
    'https://127.0.0.1/',
    hbo,
  ])
    await expect(api.get(url)).rejects.toMatchObject({ reason: 'unavailable' });
  await expect(
    accountClient('hbo', loginSession('hbo', [])).get(website)
  ).rejects.toMatchObject({ reason: 'unavailable' });
  expect(net.lookup).not.toHaveBeenCalled();
  expect(calls).toHaveLength(0);
});

it('never sends a request to loopback, LAN or link-local resolutions, even after a public answer', async () => {
  const api = client();
  await api.get(website);
  for (const address of [
    '127.0.0.1',
    '10.0.1.10',
    '192.168.10.8',
    '172.16.0.1',
    '169.254.1.1',
    '0.0.0.0',
  ]) {
    net.lookup.mockResolvedValueOnce({ address, family: 4 });
    await expect(api.get(website)).rejects.toMatchObject({
      reason: 'unavailable',
    });
  }
  expect(calls).toHaveLength(1);
});

it('refuses redirects and unauthorized or failed responses without accepting cookies or following Location', async () => {
  const jar = loginSession('prime', [cookie()]);
  const api = accountClient('prime', jar);
  const statuses = [301, 302, 307, 308, 401, 403, 429, 500];
  for (const status of statuses) {
    const reply = response(
      { ok: true },
      { location: 'https://example.invalid', 'set-cookie': [rotated] },
      status
    );
    queued.push(reply);
    await expect(api.get(website)).rejects.toMatchObject({
      reason: status === 401 || status === 403 ? 'signin' : 'unavailable',
    });
    expect(reply.destroyed).toBe(true);
    expect(jar.getCookieStringSync(website)).toBe('session=synthetic');
  }
  expect(calls).toHaveLength(statuses.length);
});

it('rejects non-JSON, broken JSON and oversized streams and rotates cookies only after an accepted body', async () => {
  const jar = loginSession('prime', [cookie()]);
  const api = accountClient('prime', jar);
  const set = { 'set-cookie': [rotated] };
  const limit = 8 * 1024 * 1024;
  for (const reply of [
    response({}, { ...set, 'content-type': 'text/html' }),
    response({}, { ...set, 'content-type': 'text/notjson' }),
    response('fixture: malformed JSON', set),
    response([Buffer.alloc(limit - 1, 32), Buffer.from('{}')], set),
  ]) {
    queued.push(reply);
    await expect(api.get(website)).rejects.toMatchObject({
      reason: 'unavailable',
    });
    expect(reply.destroyed).toBe(true);
    expect(jar.getCookieStringSync(website)).toBe('session=synthetic');
  }
  queued.push(response([Buffer.alloc(limit - 2, 32), Buffer.from('{}')], set));
  await expect(api.get(website)).resolves.toEqual({});
  expect(jar.getCookieStringSync(website)).toBe('session=renewed');
});

it('maps DNS and request errors to generic codes without returning private HTTP information', async () => {
  const failure = new Error('private fixture request');
  net.lookup.mockRejectedValueOnce(failure);
  queued.push(failure);
  const api = client();
  for (let n = 0; n < 2; n++) {
    await expect(api.get(website + '/private-fixture')).rejects.toMatchObject({
      reason: 'unavailable',
      message: 'unavailable',
    });
  }
  expect(calls).toHaveLength(1);
});

it('enforces total request count and elapsed time independently per API client', async () => {
  const api = client();
  for (let i = 0; i < 200; i++) await api.get(website);
  await expect(api.get(website)).rejects.toMatchObject({
    reason: 'unavailable',
  });
  const later = client();
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 181000);
  await expect(later.get(website)).rejects.toMatchObject({
    reason: 'unavailable',
  });
  expect(calls).toHaveLength(200);
  expect(net.lookup).toHaveBeenCalledTimes(200);
});

it('counts DNS resolution against the per-request deadline and never starts a late TLS request', async () => {
  vi.useFakeTimers();
  const api = client();
  net.lookup.mockImplementationOnce(() => new Promise(() => {}));
  const timeout = expect(api.get(website)).rejects.toMatchObject({
    reason: 'unavailable',
  });
  await vi.advanceTimersByTimeAsync(15001);
  await timeout;
  net.lookup.mockImplementationOnce(async () => {
    vi.setSystemTime(Date.now() + 16000);
    return { address: publicAddress, family: 4 };
  });
  await expect(api.get(website)).rejects.toMatchObject({
    reason: 'unavailable',
  });
  expect(calls).toHaveLength(0);
});

it('verifies profiles through their provider and only permits the exact HBO realm header', async () => {
  queued.push(response(profiles));
  expect(await inspectProfile('prime', [cookie()])).toEqual(profile);
  expect(headers(0).Cookie).toBe('session=synthetic');
  const hboCookie = cookie({ domain: '.hbomax.com' });
  queued.push(
    response({
      data: { attributes: { anonymous: false, selectedProfileId: profile.id } },
    }),
    response({
      data: [{ id: profile.id, attributes: { profileName: profile.name } }],
    })
  );
  expect(await inspectProfile('hbo', [hboCookie])).toEqual(profile);
  expect(headers(1)).toMatchObject({
    Cookie: 'session=synthetic',
    'x-disco-params': 'realm=bolt',
  });
  await accountClient('hbo', loginSession('hbo', [hboCookie])).get(hbo, {
    'x-disco-params': 'realm=unknown',
  });
  expect(headers(3)['x-disco-params']).toBeUndefined();
});

it('saves ordinary Set-Cookie renewal for the next sync and rejects a different provider or active viewer', async () => {
  const jar = loginSession('prime', [cookie()]);
  const saved = {
    profile: profile.name,
    state: encodeSession('prime', jar, profile.id),
  };
  const widget = {
    widgetType: 'watch-history',
    content: {
      content: {
        titles: [
          {
            titles: [
              {
                gti: 'movie',
                title: { text: 'Film' },
                time: Date.parse('2025-03-08T10:00:00Z'),
              },
            ],
          },
        ],
      },
    },
  };
  queued.push(
    response(profiles, {
      'set-cookie': [rotated, 'other=x; Domain=example.invalid; Path=/'],
    }),
    response({ widgets: [widget] }),
    response(profiles),
    response({ enrichments: {} }),
    response(profiles)
  );
  const result = await readAccount('prime', saved);
  expect(result.events).toEqual([
    {
      media: { mediaType: 'movie', title: 'Film' },
      observedAt: '2025-03-08T10:00:00.000Z',
    },
  ]);
  expect(headers(0).Cookie).toBe('session=synthetic');
  expect(headers(1).Cookie).toBe('session=renewed');
  expect(jar.getCookieStringSync(website)).toBe('session=synthetic');
  await expect(readAccount('hbo', saved)).rejects.toMatchObject({
    reason: 'signin',
  });
  queued.push(
    response({ profiles: [{ ...profile, id: 'another', isSelected: true }] })
  );
  await expect(
    readAccount('prime', { profile: saved.profile, state: result.state })
  ).rejects.toMatchObject({ reason: 'profile' });
  expect(headers(5).Cookie).toBe('session=renewed');
  expect(() => encodeSession('prime', jar, profile.id, ['unexpected'])).toThrow(
    SourceError
  );
});

it('handles expired and malformed saved sessions before contacting the service', async () => {
  const expired = loginSession('prime', [cookie({ expires: 1234 })]);
  for (const state of [
    encodeSession('prime', expired, profile.id),
    Buffer.from('fixture: private malformed session').toString('base64'),
  ]) {
    await expect(
      readAccount('prime', { profile: profile.name, state })
    ).rejects.toMatchObject({ reason: 'signin', message: 'signin' });
  }
  expect(net.lookup).not.toHaveBeenCalled();
  expect(calls).toHaveLength(0);
});

it('honours cookie revocation without restoring a stale session on the next sync', async () => {
  const jar = loginSession('prime', [cookie()]);
  queued.push(
    response({}, { 'set-cookie': ['session=; Path=/; Max-Age=0; Secure'] })
  );
  await accountClient('prime', jar).get(website);
  expect(jar.getCookieStringSync(website)).toBe('');
  const saved = {
    profile: profile.name,
    state: encodeSession('prime', jar, profile.id),
  };
  await expect(readAccount('prime', saved)).rejects.toMatchObject({
    reason: 'signin',
  });
  expect(calls).toHaveLength(1);
});
