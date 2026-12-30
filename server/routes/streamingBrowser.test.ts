import { getRepository } from '@server/datasource';
import { StreamingConnection } from '@server/entity/StreamingConnection';
import { User } from '@server/entity/User';
import { getSettings } from '@server/lib/settings';
import { pairing, stopDisplay } from '@server/lib/tracking/browser/display';
import * as hbo from '@server/lib/tracking/browser/hbo';
import { checkUser } from '@server/middleware/auth';
import csrfProtection from '@server/middleware/csrfProtection';
import { setupTestDb } from '@server/test/db';
import cookieParser from 'cookie-parser';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import session from 'express-session';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import clientApiKeys from './clientApiKeys';
import tracking from './tracking';

const runtime = vi.hoisted(() => ({
  runtimeInstalled: vi.fn(() => true),
  launchViewer: vi.fn(),
  close: vi.fn(),
  capture: vi.fn(),
}));
vi.mock('@server/lib/tracking/browser/runtime', () => runtime);
setupTestDb();

const host = 'movies.example.test:8443';
const origin = 'https://' + host;
const base = '/api/v1/tracking/browser/';
const viewer = 'X-Tracking-User-Id';
const csrf = 'X-XSRF-TOKEN';
const secure = { Host: host, 'X-Forwarded-Proto': 'https' };

const app = express();
// Supertest connects over loopback. Simulate only the trusted HTTPS proxy.
app.set('trust proxy', 'loopback');
app.use(cookieParser());
app.use(express.json());
app.use(
  session({
    secret: randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
  })
);
app.post('/browser-fixture/:user', (req, res) => {
  req.session.userId = Number(req.params.user);
  req.session.credentialVersion = 0;
  res.sendStatus(204);
});
let globalCsrf = false;
const protect = csrfProtection();
app.use((req, res, next) => (globalCsrf ? protect(req, res, next) : next()));
app.use(
  OpenApiValidator.middleware({
    apiSpec: path.join(process.cwd(), 'seerr-api.yml'),
    validateRequests: true,
    validateSecurity: false,
  })
);
app.use('/api/v1', checkUser);
app.use('/api/v1/auth/client-tokens', clientApiKeys);
app.use('/api/v1/tracking', tracking);
const errors: express.ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  res.status(error.status ?? 500).json({ message: error.message });
};
app.use(errors);

beforeEach(() => {
  const savedApiKey = getSettings().main.apiKey;
  getSettings().main.apiKey = randomBytes(32).toString('hex');
  vi.stubEnv('SEERR_STREAMING_ORIGIN', origin);
  globalCsrf = false;
  runtime.runtimeInstalled.mockReturnValue(true);
  runtime.launchViewer.mockResolvedValue({
    display: 'synthetic-display',
    close: runtime.close,
    capture: runtime.capture,
    page: { once: vi.fn() },
  });
  return () => {
    getSettings().main.apiKey = savedApiKey;
  };
});

afterEach(async () => {
  await stopDisplay();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

function cookie(response: request.Response, name: string) {
  const values = response.headers['set-cookie'] as unknown as string[];
  const value = values.find((c) => c.startsWith(name + '='));
  expect(value).toBeDefined();
  return value!.split(';')[0];
}

async function login(user = 1) {
  const response = await request(app)
    .post('/browser-fixture/' + user)
    .expect(204);
  const sid = cookie(response, 'connect.sid');
  const headers = { ...secure, Cookie: sid, [viewer]: String(user) };
  return {
    sid,
    get: (provider = 'prime') =>
      request(app)
        .get(base + provider)
        .set(headers),
    post: (provider = 'prime') =>
      request(app)
        .post(base + provider)
        .set(headers)
        .set('Origin', origin),
  };
}

async function loggedInAdmin(user = 1) {
  const session = await login(user);
  const response = await session.get().expect(200);
  expect(response.body.csrf).toEqual(expect.any(String));
  const cookies = session.sid + '; ' + cookie(response, '_csrf');
  return {
    ...session,
    cookies,
    token: response.body.csrf as string,
    submit: (provider = 'prime') =>
      session
        .post(provider)
        .set('Cookie', cookies)
        .set(csrf, response.body.csrf),
  };
}

it('requires a current browser session and matching account header, rejecting service keys and scoped tokens', async () => {
  await request(app)
    .get(base + 'prime')
    .set(secure)
    .set(viewer, '1')
    .expect(401);
  const admin = await loggedInAdmin();
  await admin.get().unset(viewer).expect(400);
  await admin.get().set(viewer, '2').expect(403);
  await admin.submit().set(viewer, '2').send({ action: 'start' }).expect(403);
  const serviceKey = getSettings().main.apiKey;
  await request(app)
    .get(base + 'prime')
    .set(secure)
    .set(viewer, '1')
    .set('X-API-Key', serviceKey)
    .expect(403);
  await admin
    .submit()
    .set('X-API-Key', serviceKey)
    .send({ action: 'start' })
    .expect(403);
  await admin
    .submit()
    .set('X-API-User', '1')
    .send({ action: 'start' })
    .expect(403);
  const { body } = await request(app)
    .post('/api/v1/auth/client-tokens')
    .set('Cookie', admin.sid)
    .send({ name: 'Playback', scopes: ['playback'] })
    .expect(201);
  await admin
    .submit()
    .set('X-API-Key', body.token)
    .send({ action: 'start' })
    .expect(401);
  expect(runtime.launchViewer).not.toHaveBeenCalled();
});

it('restricts the browser to the configured HTTPS host and same-origin writes', async () => {
  const admin = await loggedInAdmin();
  await admin.get().unset('X-Forwarded-Proto').expect(200, { enabled: false });
  await admin
    .get()
    .set('Host', 'other.example.test')
    .expect(200, { enabled: false });
  await admin
    .submit()
    .unset('X-Forwarded-Proto')
    .send({ action: 'start' })
    .expect(403);
  await admin
    .submit()
    .set('Host', 'other.example.test')
    .send({ action: 'start' })
    .expect(403);
  await admin.submit().unset('Origin').send({ action: 'start' }).expect(403);
  await admin
    .submit()
    .set('Origin', 'https://other.example.test')
    .send({ action: 'start' })
    .expect(403);
  runtime.runtimeInstalled.mockReturnValue(false);
  expect((await admin.get().expect(200)).body).toMatchObject({
    enabled: true,
    canAuthenticate: false,
  });
  await admin
    .submit()
    .send({ action: 'start' })
    .expect(422, { issue: 'unavailable' });
  runtime.runtimeInstalled.mockReturnValue(true);
  vi.stubEnv('SEERR_STREAMING_ORIGIN', 'http://' + host);
  await admin.get().expect(200, { enabled: false });
  await admin.submit().send({ action: 'start' }).expect(403);
  expect(runtime.launchViewer).not.toHaveBeenCalled();
});

it('keeps status and controls unavailable to non-administrators', async () => {
  const member = await login(2);
  await member.get().expect(200, { enabled: false });
  await member.post().send({ action: 'start' }).expect(403);
  expect(runtime.launchViewer).not.toHaveBeenCalled();
});

it.each([false, true])(
  'requires the CSRF cookie and matching token with global protection %s',
  async (enabled) => {
    globalCsrf = enabled;
    const admin = await loggedInAdmin();
    await admin
      .post()
      .set('Cookie', admin.cookies)
      .send({ action: 'disconnect' })
      .expect(403);
    await admin
      .post()
      .set(csrf, admin.token)
      .send({ action: 'disconnect' })
      .expect(403);
    await admin
      .submit()
      .set(csrf, 'invalid')
      .send({ action: 'disconnect' })
      .expect(403);
    await admin
      .submit()
      .send({ action: 'disconnect' })
      .expect(200, { linked: false });
  }
);

it('rejects unknown providers, arbitrary inputs and invalid command combinations', async () => {
  const admin = await loggedInAdmin();
  await admin.get('other').expect(400);
  await admin.submit('netflix').send({ action: 'start' }).expect(400);
  for (const body of [
    { action: 'invalid' },
    { action: 'start', extra: true },
    { action: 'cancel', id: 'invalid' },
    { action: 'schedule', intervalHours: 2 },
    { action: 'save', id: 'a'.repeat(32), intervalHours: 6 },
    { action: 'start', intervalHours: 6 },
  ])
    await admin.submit().send(body).expect(400);
  expect(runtime.launchViewer).not.toHaveBeenCalled();
});

it('reports disconnected state, refuses schedule and sync, and never starts a browser', async () => {
  const admin = await loggedInAdmin();
  const response = await admin.get('hbo').expect(200);
  expect(response.headers['cache-control']).toContain('no-store');
  expect(response.body).toEqual({
    enabled: true,
    canAuthenticate: true,
    linked: false,
    csrf: expect.any(String),
  });
  await admin
    .submit('hbo')
    .send({ action: 'schedule', intervalHours: 6 })
    .expect(422, { issue: 'signin' });
  await admin
    .submit('hbo')
    .send({ action: 'sync' })
    .expect(422, { issue: 'signin' });
  expect(runtime.launchViewer).not.toHaveBeenCalled();
});

it('returns only connection summaries and isolates disconnect by provider and user', async () => {
  const admin = await loggedInAdmin();
  const repo = getRepository(StreamingConnection);
  await repo.insert([
    { userId: 1, provider: 'prime', vault: 'example-opaque-state' },
    { userId: 1, provider: 'hbo', vault: 'example-opaque-state' },
    { userId: 2, provider: 'prime', vault: 'example-opaque-state' },
  ]);
  const response = await admin.get().expect(200);
  expect(response.body).toEqual({
    enabled: true,
    canAuthenticate: true,
    linked: true,
    csrf: expect.any(String),
    intervalHours: 0,
    issue: null,
    lastSync: null,
    nextSync: null,
    imported: 0,
    skipped: 0,
  });
  const scheduled = await admin
    .submit()
    .send({ action: 'schedule', intervalHours: 12 })
    .expect(200);
  expect(scheduled.body).toMatchObject({
    linked: true,
    intervalHours: 12,
    nextSync: expect.any(String),
  });
  expect(scheduled.body).not.toHaveProperty('vault');
  await admin
    .submit()
    .send({ action: 'disconnect' })
    .expect(200, { linked: false });
  expect(await repo.count()).toBe(2);
  expect(await repo.findOneBy({ userId: 1, provider: 'prime' })).toBeNull();
  expect(runtime.launchViewer).not.toHaveBeenCalled();
});

it('closes the display without issuing a ticket if admin access is revoked during launch', async () => {
  const admin = await loggedInAdmin();
  runtime.launchViewer.mockImplementationOnce(async () => {
    await getRepository(User).update(1, { permissions: 32 });
    return { display: 'synthetic-display', close: runtime.close };
  });
  await admin
    .submit()
    .send({ action: 'start' })
    .expect(422, { issue: 'unavailable' });
  expect(runtime.close).toHaveBeenCalledOnce();
  await admin.get().expect(200, { enabled: false });
});

it('binds a temporary pairing to the initiating browser, user and provider, and cancels it once', async () => {
  const owner = await loggedInAdmin();
  const otherSession = await loggedInAdmin();
  const opened = await owner.submit().send({ action: 'start' }).expect(200);
  expect(opened.headers['cache-control']).toContain('no-store');
  expect(opened.body).toEqual({
    id: expect.stringMatching(/^[a-f0-9]{32}$/),
    ticket: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  const { id } = opened.body;
  const cancel = { action: 'cancel', id };
  await owner
    .submit('hbo')
    .send({ action: 'start' })
    .expect(409, { issue: 'busy' });
  await otherSession.submit().send(cancel).expect(422, { issue: 'signin' });
  await owner.submit('hbo').send(cancel).expect(422, { issue: 'signin' });
  await owner
    .submit()
    .send({ action: 'profile', id })
    .expect(422, { issue: 'signin' });
  await owner
    .submit()
    .send({ action: 'save', id, profile: 'Example', intervalHours: 6 })
    .expect(422, { issue: 'signin' });
  expect(runtime.capture).not.toHaveBeenCalled();
  expect(runtime.close).not.toHaveBeenCalled();
  await owner.submit().send(cancel).expect(204);
  await owner.submit().send(cancel).expect(422, { issue: 'signin' });
  expect(runtime.close).toHaveBeenCalledOnce();
  expect(runtime.launchViewer).toHaveBeenCalledExactlyOnceWith('prime');
  expect(await getRepository(StreamingConnection).count()).toBe(0);
});

it('requires a verified profile, saves only an encrypted link and syncs HBO titles later without Chromium', async () => {
  const directory = await realpath(
    await mkdtemp(path.join(tmpdir(), 'streaming-pair-'))
  );
  vi.stubEnv('CONFIG_DIRECTORY', directory);
  vi.stubEnv('SEERR_STREAMING_KEY_FILE', undefined);
  try {
    // Use a separate fixture admin so earlier rejection tests cannot exhaust
    // this viewer's request budget. Keep the production limiter in the path.
    const { permissions } = await getRepository(User).findOneByOrFail({
      id: 1,
    });
    await getRepository(User).update(2, { permissions });
    const owner = await loggedInAdmin(2);
    const send = (data: unknown) => owner.submit('hbo').send(data as object);
    const {
      body: { id },
    } = await send({ action: 'start' }).expect(200);
    const pair = pairing(
      {
        user: { id: 2 },
        headers: { cookie: owner.cookies },
      } as express.Request,
      'hbo',
      id
    );
    pair.socket = {
      readyState: 1,
      terminate: vi.fn(),
    } as unknown as typeof pair.socket;
    const viewer = { id: 'synthetic-id', name: 'Ana' };
    const series = ['First Show', 'Second Show'];
    const save = {
      action: 'save',
      profile: viewer.name,
      id,
      intervalHours: 6,
      series,
    };
    runtime.capture.mockResolvedValue([
      {
        name: 'session',
        value: 'synthetic-session',
        domain: '.hbomax.com',
        path: '/',
        httpOnly: true,
        secure: true,
        expires: -1,
        sameSite: 'Lax',
      },
    ]);
    const profile = vi.spyOn(hbo, 'hboProfile').mockResolvedValue(viewer);
    const fetch = vi.spyOn(hbo, 'hboActivity').mockResolvedValue([]);
    await send(save).expect(422, { issue: 'profile' });
    expect(runtime.capture).not.toHaveBeenCalled();
    await send({ action: 'profile', id }).expect(200, { profile: viewer.name });
    expect(profile).toHaveBeenCalledOnce();
    await send({ ...save, profile: 'Other' }).expect(422, { issue: 'profile' });
    const response = await send(save).expect(200);
    expect(response.body).toMatchObject({
      linked: true,
      intervalHours: 6,
      issue: null,
    });
    expect(runtime.close).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(expect.anything(), viewer, series);
    const connection = await getRepository(StreamingConnection)
      .createQueryBuilder('s')
      .addSelect('s.vault')
      .where({ userId: 2, provider: 'hbo' })
      .getOneOrFail();
    expect([response.text, connection.vault].join(' ')).not.toMatch(
      /synthetic-|First Show|Second Show|Ana/
    );
    runtime.runtimeInstalled.mockReturnValue(false);
    const status = await owner.get('hbo').expect(200);
    expect(status.body).toMatchObject({ linked: true, canAuthenticate: false });
    await send({ action: 'sync' }).expect(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith(expect.anything(), viewer, series);
    expect(runtime.launchViewer).toHaveBeenCalledOnce();
    await send({ action: 'disconnect' }).expect(200, { linked: false });
  } finally {
    vi.restoreAllMocks();
    await rm(directory, { force: true, recursive: true });
  }
});
