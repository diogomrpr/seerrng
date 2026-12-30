import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { diagnostic, nextDelay, readConfig, runOnce } from './runner.mjs';

const origin = 'https://seerrng.example.invalid';
const urls = {
  netflix: 'https://video.example.invalid/account/activity',
  apple: 'https://example.invalid/home',
};
const options = {
  provider: 'netflix',
  tokenFile: 'secret',
  seerrngUrl: origin,
  stateDir: 'viewer',
  profileSelector: '.active',
  expectedProfile: 'Fixture Viewer',
};
const activity = {
  provider: 'netflix',
  event: 'activity',
  sessionId: 'fixture:1',
  observedOn: '2025-02-03',
  media: { mediaType: 'movie', title: 'Fixture movie', year: 2023 },
};
const resume = {
  provider: 'apple',
  event: 'resume',
  sessionId: 'fixture:2',
  observedAt: '2025-02-03T19:00:00Z',
  media: { mediaType: 'tv', title: 'Series', season: 2, episode: 8 },
  positionSeconds: 375,
  durationSeconds: 1800,
};
const token = () => 'sngc_' + randomBytes(32).toString('base64url');

async function fixtures(t, overrides = {}) {
  const root = await mkdtemp(join(import.meta.dirname, '.test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'config.json');
  const secret = join(root, 'secret');
  const key = token();
  await writeFile(secret, key, { mode: 0o600 });
  const change = async (updates) => {
    await writeFile(
      file,
      JSON.stringify({ ...options, ...overrides, ...updates }),
      { mode: 0o600 }
    );
    return readConfig(file);
  };
  const cfg = await change({});
  const checkpoint = join(root, 'viewer', 'checkpoint.json');
  const f = {
    root,
    file,
    change,
    cfg,
    key,
    secret,
    viewer: options.expectedProfile,
    count: 1,
    visible: true,
    requests: [],
    entries: [activity],
    status: [],
    navigations: [],
    prompts: 0,
    opened: 0,
    closed: 0,
    checks: 0,
    activityReads: 0,
    state: async () => JSON.parse(await readFile(checkpoint, 'utf8')),
    checkpoint,
  };
  const page = {
    goto: async (url) => {
      f.navigations.push(url);
      f.url = f.redirect ?? url;
      return { ok: () => true, status: () => 200 };
    },
    url: () => f.url,
    setDefaultTimeout: (ms) => assert.ok(ms > 0 && ms <= 30000),
    locator: (selector) => {
      assert.equal(selector, 'css=.active');
      return {
        waitFor: async () => {},
        isVisible: async () => f.visible,
        count: async () => f.count,
        innerText: async () => {
          f.checks++;
          return f.viewer;
        },
      };
    },
  };
  const mock = {
    urls,
    prompt: async () => {
      f.prompts++;
    },
    browser: {
      launchPersistentContext: async (dir, opts) => {
        if (f.launchError) throw f.launchError;
        assert.equal(dir, join(root, 'viewer', 'chromium'));
        assert.equal(opts.headless, false);
        assert.equal(opts.chromiumSandbox, true);
        assert.equal(opts.acceptDownloads, false);
        assert.equal(opts.ignoreHTTPSErrors, false);
        f.opened++;
        return {
          pages: () => [page],
          close: async () => {
            f.closed++;
          },
        };
      },
    },
    readActivity: async (_, provider, config) => {
      f.activityReads++;
      assert.equal(provider, cfg.provider);
      assert.equal(config.tokenFile, undefined);
      assert.equal(config.expectedProfile, undefined);
      f.onRead?.();
      return f.entries;
    },
    readFileActivity: async (text, provider, config) => {
      f.fileRead = { text, provider, config };
      f.onRead?.();
      return f.entries;
    },
    request: async (url, params) => {
      f.requests.push({ url, params, payload: JSON.parse(params.body) });
      const status = f.status.shift() ?? 201;
      if (status instanceof Error) throw status;
      if (status instanceof Response) return status;
      return Response.json(
        { status },
        { status, headers: { 'retry-after': '90' } }
      );
    },
  };
  f.run = (mode) => runOnce(f.cfg, mode, mock);
  return f;
}

test('rejects unsafe settings, arbitrary providers, custom URLs, and readable secret files', async (t) => {
  const f = await fixtures(t);
  for (const invalid of [
    { provider: 'plex' },
    { profileSelector: '' },
    { expectedProfile: ' ' },
    { profileSelector: '.a >> input' },
    { seerrngUrl: 'http://local.invalid' },
    { seerrngUrl: 'https://user:pass@seerr.invalid' },
    { seerrngUrl: origin + '/path' },
    { intervalMinutes: 1 },
    { providerUrl: 'https://external.invalid' },
    { token: f.key },
  ])
    await assert.rejects(f.change(invalid));
  await chmod(f.file, 0o644);
  await assert.rejects(readConfig(f.file), /private/);
  await chmod(f.secret, 0o644);
  await assert.rejects(f.run('connect'), /private/);
  await chmod(f.secret, 0o600);
  await writeFile(f.secret, 'administrator-key');
  await assert.rejects(f.run('connect'), /scoped/);
  assert.equal(f.requests.length, 0);
});

test('connection is interactive and dry runs require no API key or transmission', async (t) => {
  const f = await fixtures(t, { tokenFile: undefined });
  assert.deepEqual(await f.run('connect'), { connected: true, paired: false });
  assert.equal(f.activityReads, 0);
  const before = await f.state();
  assert.deepEqual(await f.run('dry-run'), { observed: 1, eligible: 1 });
  assert.deepEqual(await f.state(), before);
  await assert.rejects(f.run('once'), /tokenFile/);
  assert.equal(f.prompts, 1);
  assert.equal(f.requests.length, 0);
  assert.equal(f.opened, f.closed);
  assert.equal(f.checks, 3);
  assert.deepEqual(new Set(f.navigations), new Set([urls.netflix]));
});

test('refuses a different, hidden, duplicated or missing active profile and redirects before reading', async (t) => {
  const f = await fixtures(t);
  await f.run('connect');
  for (const bad of [
    { viewer: 'Fixture Viewer 2' },
    { visible: false },
    { count: 2 },
    { count: 0 },
    {
      redirect:
        'https://video.example.invalid.attacker.invalid/account/activity',
    },
    { redirect: 'https://video.example.invalid/login' },
  ]) {
    Object.assign(
      f,
      {
        viewer: options.expectedProfile,
        visible: true,
        count: 1,
        redirect: undefined,
      },
      bad
    );
    await assert.rejects(f.run('once'), /active profile/);
  }
  assert.equal(f.activityReads, 0);
  assert.equal(f.requests.length, 0);
  assert.equal(f.opened, f.closed);
});

test('discards the entire batch if the profile or origin changes during a read', async (t) => {
  const f = await fixtures(t);
  await f.run('connect');
  const before = await f.state();
  f.onRead = () => {
    f.viewer = 'Another profile';
  };
  await assert.rejects(f.run('once'), /active profile/);
  f.viewer = options.expectedProfile;
  f.onRead = () => {
    f.url = 'https://example.invalid/login';
  };
  await assert.rejects(f.run('once'), /active profile/);
  f.onRead = () => {
    f.url = 'https://video.example.invalid/settings/viewingactivity/different';
  };
  await assert.rejects(f.run('once'), /Profile path/);
  assert.equal(f.requests.length, 0);
  assert.deepEqual(await f.state(), before);
});

test('allows an equivalent localized route and an episode name with an explicit season', async (t) => {
  const f = await fixtures(t);
  await f.run('connect');
  f.redirect = 'https://video.example.invalid/pt-PT/account/activity/';
  const media = {
    mediaType: 'tv',
    title: 'Series',
    season: 2,
    episodeTitle: 'Pilot',
  };
  f.entries = [
    { ...activity, media },
    { ...activity, media: { ...media, season: undefined } },
  ];
  const result = await f.run('once');
  assert.equal(result.recorded, 1);
  assert.equal(result.skipped, 1);
  assert.deepEqual(f.requests[0].payload.media, media);
});

test('binds state directory to viewer, provider, server, and sender key', async (t) => {
  const f = await fixtures(t);
  await f.run('connect');
  for (const changed of [
    { provider: 'apple' },
    { expectedProfile: 'Other' },
    { seerrngUrl: 'https://other.invalid' },
  ]) {
    f.cfg = await f.change(changed);
    await assert.rejects(f.run('connect'), /fresh stateDir/);
  }
  f.cfg = await f.change({});
  await writeFile(f.secret, token());
  await assert.rejects(f.run('once'), /Pair/);
  assert.equal(f.requests.length, 0);
  await f.run('connect');
  await f.run('once');
  assert.equal(f.requests.length, 1);
});

test('transmits only validated account evidence, never personal fields, URLs or guesses', async (t) => {
  const f = await fixtures(t);
  await f.run('connect');
  f.entries = [
    activity,
    activity,
    { ...activity, url: 'https://video.example.invalid/title' },
    { ...activity, provider: 'apple' },
    { ...activity, event: 'complete' },
    { ...activity, observedOn: '2025-02-30' },
    {
      ...activity,
      media: { ...activity.media, title: options.expectedProfile },
    },
    {
      ...activity,
      media: { ...activity.media, title: 'https://example.invalid/path' },
    },
    {
      ...activity,
      media: { ...activity.media, title: 'someone@example.invalid' },
    },
    {
      ...activity,
      media: { ...activity.media, poster: 'https://example.invalid/image' },
    },
    { ...activity, media: { mediaType: 'tv', title: 'Series', season: 3 } },
    { ...activity, sessionId: 'https://provider.invalid/' },
  ];
  const result = await f.run('once');
  assert.equal(result.recorded, 1);
  assert.equal(result.skipped, f.entries.length - 1);
  const [{ url, params, payload }] = f.requests;
  assert.equal(url, origin + '/api/v1/tracking/events');
  assert.equal(params.method, 'POST');
  assert.equal(params.redirect, 'error');
  assert.ok(params.signal instanceof AbortSignal);
  assert.ok(params.headers['X-Api-Key'] === f.key);
  assert.equal(params.headers.Cookie, undefined);
  assert.deepEqual(payload, activity);
  await f.run('once');
  assert.equal(f.requests.length, 1);
  const saved = await readFile(f.checkpoint, 'utf8');
  for (const privateText of [
    f.key,
    options.expectedProfile,
    activity.media.title,
  ])
    assert.ok(!saved.includes(privateText));
  assert.equal((await stat(f.checkpoint)).mode & 0o777, 0o600);
});

test('unchanged shelf observations deduplicate while forward progress and backward seeks survive', async (t) => {
  const f = await fixtures(t, { provider: 'apple' });
  await f.run('connect');
  for (const [index, offset] of [375, 375, 398, 375, 0, 1801].entries()) {
    f.entries = [
      {
        ...resume,
        positionSeconds: offset,
        observedAt: new Date(
          Date.parse(resume.observedAt) + index * 1000
        ).toISOString(),
      },
    ];
    await f.run('once');
  }
  assert.deepEqual(
    f.requests.map((r) => r.payload.positionSeconds),
    [375, 398, 375]
  );
});

test('shelf percentages are exclusive, validated, and deduplicated against the last snapshot', async (t) => {
  const f = await fixtures(t, { provider: 'apple' });
  await f.run('connect');
  const shelf = {
    ...resume,
    media: {
      mediaType: 'tv',
      title: 'Series',
      season: 1,
      episodeTitle: 'Pilot',
    },
    positionSeconds: undefined,
    durationSeconds: undefined,
  };
  for (const [i, progressPercent] of [1, 1, 99, 1, 100, 0, 1.5].entries()) {
    f.entries = [
      {
        ...shelf,
        progressPercent,
        observedAt: new Date(
          Date.parse(resume.observedAt) + i * 1000
        ).toISOString(),
      },
      { ...resume, progressPercent },
      { ...shelf, durationSeconds: 1000 },
      { ...shelf, positionSeconds: 10 },
      shelf,
    ];
    await f.run('once');
  }
  assert.deepEqual(
    f.requests.map((r) => r.payload.progressPercent),
    [1, 99, 1]
  );
  assert.ok(
    f.requests.every(
      (r) =>
        !('durationSeconds' in r.payload) && !('positionSeconds' in r.payload)
    )
  );
});

test('survives lost responses, 429 and 5xx without advancing past the pending event', async (t) => {
  const f = await fixtures(t);
  await f.run('connect');
  f.status = [new Error(f.key), 429, 503, 200, 201];
  const newer = { ...activity, sessionId: 'newer', observedOn: '2025-05-01' };
  f.entries = [newer, activity];
  await assert.rejects(
    f.run('once'),
    (e) => !diagnostic(e).includes(f.key) && nextDelay(e, 0, () => 1) === 60000
  );
  assert.deepEqual((await f.state()).pending, activity);
  f.entries = [newer];
  await assert.rejects(
    f.run('once'),
    (e) => nextDelay(e, 0, () => 1) === 90000
  );
  await assert.rejects(
    f.run('once'),
    (e) => nextDelay(e, 20, () => 1) === 900000
  );
  assert.equal((await f.state()).known.length, 0);
  const result = await f.run('once');
  assert.equal(result.unchanged, 1);
  assert.equal(result.recorded, 1);
  assert.equal((await f.state()).pending, undefined);
  assert.deepEqual(
    f.requests.map((r) => r.payload),
    [activity, activity, activity, activity, newer]
  );
});

test('authorization failures and HTML login pages stop without dropping or reassigning an event', async (t) => {
  const f = await fixtures(t);
  await f.run('connect');
  f.status = [401, 403, new Response('no session')];
  for (let i = 0; i < 3; i++)
    await assert.rejects(f.run('once'), (e) => nextDelay(e, 0) === undefined);
  assert.deepEqual((await f.state()).pending, activity);
  await writeFile(f.secret, token());
  await assert.rejects(f.run('connect'), /Pending/);
  assert.equal(f.requests.length, 3);
});

test('reports conflicts and unmatched rows by count and caps work per cycle', async (t) => {
  const f = await fixtures(t);
  await f.run('connect');
  f.status = [409, 422];
  f.entries = Array.from({ length: 51 }, (_, i) => ({
    ...activity,
    sessionId: 'row' + i,
    media: { ...activity.media, tmdbId: i + 1 },
  }));
  const first = await f.run('once');
  assert.equal(first.conflicts, 1);
  assert.equal(first.unmatched, 1);
  assert.equal(first.recorded, 48);
  assert.equal(first.deferred, 1);
  const next = await f.run('once');
  assert.equal(next.recorded, 1);
  assert.equal(f.requests.length, 51);
});

test('browser startup failures retry and empty reads explicitly report no evidence', async (t) => {
  const f = await fixtures(t);
  await f.run('connect');
  f.launchError = new Error(f.csv);
  await assert.rejects(f.run('once'), (e) => nextDelay(e, 1) > 0);
  f.launchError = undefined;
  f.entries = [];
  assert.equal((await f.run('dry-run')).status, 'no-evidence');
  assert.equal((await f.run('once')).status, 'no-evidence');
  assert.equal(f.requests.length, 0);
});

test('redacts provider errors, retries timeouts and rejects file-only metadata in browser mode', async (t) => {
  const f = await fixtures(t);
  await f.run('connect');
  f.onRead = () => {
    throw Object.assign(new Error(f.key), { name: 'TimeoutError' });
  };
  await assert.rejects(
    f.run('once'),
    (e) => !diagnostic(e).includes(f.key) && nextDelay(e, 1) > 0
  );
  f.onRead = undefined;
  f.entries = [
    { ...activity, playedSeconds: 60 },
    { ...activity, observedAt: resume.observedAt },
    {
      provider: 'netflix',
      media: activity.media,
      event: 'complete',
      sessionId: 'a',
      observedAt: resume.observedAt,
    },
  ];
  assert.equal((await f.run('once')).skipped, 3);
  assert.equal(f.requests.length, 0);
  assert.equal(f.opened, f.closed);
});

async function exportFixture(t, overrides = {}) {
  const f = await fixtures(t, {
    profileSelector: undefined,
    expectedProfile: undefined,
    exportProfile: options.expectedProfile,
    exportDir: 'inbox',
    columns: { profile: 'Viewer' },
    ...overrides,
  });
  await mkdir(f.cfg.exportDir, { mode: 0o700 });
  f.csv = join(f.cfg.exportDir, 'account-private.csv');
  f.text = 'Viewer,Title,Date\nFixture Viewer,Fixture movie,2025-02-03';
  await writeFile(f.csv, f.text, { mode: 0o600 });
  return f;
}

test('file mode binds and validates data without starting Chromium or exposing other config', async (t) => {
  const f = await exportFixture(t);
  assert.deepEqual(await f.run('connect'), { connected: true, paired: true });
  assert.equal(f.fileRead, undefined);
  const dated = {
    ...activity,
    observedAt: resume.observedAt,
    playedSeconds: 580,
  };
  const complete = {
    provider: 'netflix',
    media: activity.media,
    event: 'complete',
    observedAt: resume.observedAt,
    sessionId: 'finished',
  };
  f.entries = [
    dated,
    complete,
    { ...dated, playedSeconds: 0 },
    { ...dated, playedSeconds: 604801 },
    { ...complete, positionSeconds: 42 },
    { ...resume, provider: 'netflix' },
  ];
  assert.deepEqual(await f.run('dry-run'), { observed: 6, eligible: 2 });
  assert.deepEqual(f.fileRead, {
    text: f.text,
    provider: 'netflix',
    config: {
      exportProfile: options.expectedProfile,
      dateOrder: undefined,
      mappings: undefined,
      singleProfile: undefined,
      columns: { profile: 'Viewer' },
    },
  });
  assert.equal(f.requests.length, 0);
  assert.equal((await f.run('once')).recorded, 2);
  assert.deepEqual(
    f.requests.map((r) => r.payload),
    [dated, complete]
  );
  assert.equal((await f.run('once')).recorded, 0);
  for (const change of [
    { profileSelector: '.active' },
    { exportProfile: undefined },
    { singleProfile: 'true' },
  ])
    await assert.rejects(f.change(change));
  for (const change of [{ exportProfile: 'Other' }, { singleProfile: true }]) {
    f.cfg = await f.change(change);
    await assert.rejects(f.run('connect'), /fresh stateDir/);
  }
  assert.equal(f.prompts, 0);
  assert.equal(f.opened, 0);
});

test('export checks reject links, loose permissions, oversized or malformed files before any delivery', async (t) => {
  const f = await exportFixture(t);
  await chmod(f.cfg.exportDir, 0o755);
  await assert.rejects(f.run('connect'), /private/);
  await chmod(f.cfg.exportDir, 0o700);
  await f.run('connect');
  await writeFile(join(f.cfg.exportDir, 'unused.txt'), 'ignored');
  const second = join(f.cfg.exportDir, 'another-private.csv');
  await symlink(f.csv, second);
  await assert.rejects(f.run('once'), /regular CSV/);
  await rm(second);
  await chmod(f.csv, 0o644);
  await assert.rejects(f.run('once'), /private/);
  await chmod(f.csv, 0o600);
  await truncate(f.csv, 8 * 1024 * 1024 + 1);
  await assert.rejects(f.run('once'));
  await writeFile(f.csv, Buffer.from([255, 254, 1]));
  await assert.rejects(f.run('once'));
  await writeFile(f.csv, f.text);
  f.onRead = () => {
    throw new Error(f.csv);
  };
  await assert.rejects(f.run('once'), (e) => !diagnostic(e).includes(f.csv));
  f.onRead = undefined;
  const lock = join(f.cfg.stateDir, 'reading.lock');
  await writeFile(lock, '', { mode: 0o600 });
  await assert.rejects(f.run('once'), /lock/);
  await rm(lock);
  assert.equal(f.requests.length, 0);
  assert.equal((await f.run('once')).recorded, 1);
});

test('export batches retain receipts beyond ten thousand rows and process the remainder next pass', async (t) => {
  const f = await exportFixture(t);
  await f.run('connect');
  // Simulate receipts accumulated by earlier runs, then exercise the real
  // compaction and delivery paths without sending 10,000 individual requests.
  const row = (i) => ({
    provider: 'netflix',
    sessionId: 'row' + i,
    media: { mediaType: 'movie', tmdbId: i + 1 },
    event: 'activity',
    observedOn: '2025-02-03',
  });
  const known = Array.from({ length: 10001 }, (_, i) => {
    const digest = createHash('sha256')
      .update(JSON.stringify(row(i)))
      .digest('hex');
    return [digest, digest];
  });
  await writeFile(
    f.checkpoint,
    JSON.stringify({ ...(await f.state()), known })
  );
  f.entries = Array.from({ length: 10052 }, (_, i) => row(i));
  const result = await f.run('once');
  assert.equal(result.skipped, 10001);
  assert.equal(result.recorded, 50);
  assert.equal(result.deferred, 1);
  assert.equal((await f.run('once')).recorded, 1);
  assert.equal((await f.run('once')).recorded, 0);
  assert.equal(f.requests.length, 51);
  assert.deepEqual(f.requests[0].payload, row(10001));
  assert.deepEqual(f.requests.at(-1).payload, row(10051));
});

test('CSV CLI pairs without Chromium, filters viewers and requires explicit profile-free opt-in', async (t) => {
  const f = await exportFixture(t, {
    tokenFile: undefined,
    columns: { title: 'Title', date: 'Date', profile: 'Viewer' },
  });
  const run = async (flag) => {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [join(import.meta.dirname, 'runner.mjs'), '--config', f.file, flag],
      { timeout: 8000 }
    );
    assert.equal(stderr, '');
    return JSON.parse(stdout);
  };
  await writeFile(f.csv, f.text + '\nAnother viewer,Other film,2025-02-04');
  assert.deepEqual(await run('--connect'), { connected: true, paired: false });
  assert.deepEqual(await run('--dry-run'), { observed: 1, eligible: 1 });
  await assert.rejects(stat(join(f.cfg.stateDir, 'chromium')), {
    code: 'ENOENT',
  });
  await f.change({ columns: undefined });
  await writeFile(f.csv, 'Title,Date\nFixture movie,2025-02-03');
  await assert.rejects(
    run('--dry-run'),
    (e) => !e.stderr.includes(f.csv) && !e.stderr.includes('Fixture movie')
  );
  await f.change({
    columns: undefined,
    stateDir: 'single',
    singleProfile: true,
  });
  await run('--connect');
  assert.deepEqual(await run('--dry-run'), { observed: 1, eligible: 1 });
});
