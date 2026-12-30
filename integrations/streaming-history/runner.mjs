#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

const digest = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const provider = z.enum(['netflix', 'prime', 'disney', 'apple']);
const path = z.string().trim().min(1);
const options = z
  .object({
    provider,
    seerrngUrl: z.string(),
    tokenFile: path.optional(),
    stateDir: path,
    profileSelector: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine((s) => !s.includes('>>'))
      .optional(),
    expectedProfile: z.string().trim().min(1).max(200).optional(),
    exportDir: path.optional(),
    exportProfile: z.string().trim().min(1).max(200).optional(),
    columns: z.record(z.string(), z.string().trim().min(1).max(200)).optional(),
    singleProfile: z.boolean().optional(),
    intervalMinutes: z.number().int().min(15).max(1440).default(60),
    selectors: z.record(z.string(), z.unknown()).optional(),
    mappings: z.record(z.string(), z.unknown()).optional(),
    dateOrder: z.enum(['DMY', 'MDY']).optional(),
  })
  .strict()
  .refine((c) =>
    c.exportDir
      ? !!c.exportProfile &&
        !c.profileSelector &&
        !c.expectedProfile &&
        !c.selectors
      : !!c.expectedProfile &&
        !c.exportProfile &&
        !c.columns &&
        c.singleProfile === undefined
  );

// The transport accepts a small allow-list of fields. File-only measurements
// and explicit completion must never be inferred from a browser history page.
const text = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine(
    (s) => !/[\p{Cc}@]|:\/\/|^www\.|^data:|^blob:|^\/|^javascript:/iu.test(s)
  );
const id = z.number().int().positive().max(1_000_000_000).optional();
const coordinate = z.number().int().min(1).max(10000).optional();
const media = z
  .object({
    mediaType: z.enum(['movie', 'tv']),
    tmdbId: id,
    tvdbId: id,
    title: text.optional(),
    year: z.number().int().min(1800).max(2200).optional(),
    season: coordinate,
    episode: coordinate,
    episodeTitle: text.optional(),
  })
  .strict()
  .refine(
    (m) =>
      !!(m.tmdbId || m.tvdbId || m.title) &&
      (m.mediaType === 'tv'
        ? !!m.season && !!(m.episode || m.episodeTitle)
        : !m.season && !m.episode && !m.episodeTitle)
  );
const base = {
  provider,
  sessionId: z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/),
  media,
};
const seconds = z.number().int().min(1).max(604800);
const instant = z
  .string()
  .max(40)
  .datetime({ offset: true })
  .refine((value) => Date.parse(value) <= Date.now() + 60_000);
const event = z
  .discriminatedUnion('event', [
    z
      .object({
        ...base,
        event: z.literal('activity'),
        observedOn: z.iso.date(),
        observedAt: instant.optional(),
        playedSeconds: seconds.optional(),
      })
      .strict(),
    z
      .object({ ...base, event: z.literal('complete'), observedAt: instant })
      .strict(),
    z
      .object({
        ...base,
        event: z.literal('resume'),
        observedAt: instant,
        positionSeconds: seconds.optional(),
        durationSeconds: seconds.optional(),
        progressPercent: z.number().int().min(1).max(99).optional(),
      })
      .strict(),
  ])
  .refine((e) => {
    if (e.event === 'activity' && e.observedAt)
      return e.observedAt.slice(0, 10) === e.observedOn;
    if (e.event !== 'resume') return true;
    if (e.progressPercent !== undefined)
      return e.positionSeconds === undefined && e.durationSeconds === undefined;
    return e.positionSeconds <= e.durationSeconds;
  });

class Issue extends Error {
  constructor(message, retry = false, delay = 0) {
    super(message);
    this.retry = retry;
    this.delay = delay;
  }
}
function check(condition, message) {
  if (!condition) throw new Issue(message);
}
export const diagnostic = (error) =>
  error instanceof Issue
    ? error.message
    : 'Check local file access, config and the Playwright Chromium installation.';
export function nextDelay(error, failures, random = Math.random) {
  if (!error?.retry) return;
  const delay = Math.min(900000, 60_000 * 2 ** Math.min(4, failures));
  return Math.max(error.delay, Math.round(delay * (0.5 + random() / 2)));
}

async function privateFile(file, max) {
  const fd = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const st = await fd.stat({ bigint: true });
    check(
      st.isFile() &&
        st.nlink === 1n &&
        st.size <= BigInt(max) &&
        st.uid === BigInt(process.getuid()) &&
        !(st.mode & 0o077n),
      'Use private, owner-only regular files (mode 600).'
    );
    const bytes = Buffer.alloc(Number(st.size));
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await fd.read(bytes, offset, bytes.length - offset);
      check(bytesRead > 0, 'Local file changed during reading.');
      offset += bytesRead;
    }
    // APFS can update ctime for metadata-only changes during a read.
    const after = await fd.stat({ bigint: true });
    check(
      ['dev', 'ino', 'uid', 'gid', 'mode', 'nlink', 'size', 'mtimeNs'].every(
        (k) => st[k] === after[k]
      ),
      'Local file changed during reading.'
    );
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } finally {
    await fd.close();
  }
}

export async function readConfig(file) {
  check(
    process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
    'TLS verification must be enabled.'
  );
  const raw = await privateFile(file, 1024 * 1024);
  let data, target;
  try {
    data = options.parse(JSON.parse(raw));
    target = new URL(data.seerrngUrl);
  } catch {
    throw new Issue('Invalid configuration. Check the README.');
  }
  check(
    target.protocol === 'https:' &&
      target.pathname === '/' &&
      !target.username &&
      !target.password &&
      !target.search &&
      !target.hash,
    'Provide the HTTPS origin of SeerrNG.'
  );
  const dir = dirname(resolve(file));
  return {
    ...data,
    seerrngUrl: target.origin,
    stateDir: resolve(dir, data.stateDir),
    exportDir: data.exportDir && resolve(dir, data.exportDir),
    tokenFile: data.tokenFile && resolve(dir, data.tokenFile),
  };
}

async function readKey(file) {
  check(file, 'Set tokenFile to a playback-only token file and run --connect.');
  const key = (await privateFile(file, 256)).trim();
  check(
    /^sngc_[A-Za-z0-9_-]{43}$/.test(key),
    'Provide a scoped playback client token.'
  );
  return key;
}

async function persist(file, value) {
  const tmp = file + '.' + randomUUID();
  const fd = await open(tmp, 'wx', 0o600);
  try {
    try {
      await fd.writeFile(JSON.stringify(value));
      await fd.sync();
    } finally {
      await fd.close();
    }
    await rename(tmp, file);
    const dir = await open(dirname(file), 'r');
    try {
      await dir.sync();
    } finally {
      await dir.close();
    }
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

async function privateDir(dir) {
  const st = await lstat(dir);
  check(
    st.isDirectory() && st.uid === process.getuid() && !(st.mode & 0o077),
    'Use separate private directories (mode 700).'
  );
}

async function prepare(cfg, connecting) {
  const dir = cfg.stateDir;
  if (cfg.exportDir) {
    check(
      cfg.exportDir !== dir && dirname(cfg.exportDir) === dirname(dir),
      'Use separate exportDir and stateDir under one private folder.'
    );
    await privateDir(dirname(dir));
    await privateDir(cfg.exportDir);
  }
  if (connecting) await mkdir(dir, { recursive: true, mode: 0o700 });
  await privateDir(dir);
  const identity = digest(
    cfg.exportDir
      ? [
          'files',
          cfg.provider,
          cfg.exportDir,
          cfg.exportProfile,
          cfg.singleProfile === true,
          cfg.seerrngUrl,
        ]
      : [cfg.provider, cfg.expectedProfile, cfg.seerrngUrl]
  );
  const binding = join(dir, 'binding');
  if (connecting && !(await readdir(dir)).length) {
    const fd = await open(binding, 'wx', 0o600);
    try {
      await fd.writeFile(identity);
    } finally {
      await fd.close();
    }
  }
  check(
    (await privateFile(binding, 64)) === identity,
    'Provider, profile or destination changed. Use a fresh stateDir.'
  );
  if (cfg.exportDir) return;
  const profile = join(dir, 'chromium');
  await mkdir(profile, { mode: 0o700, recursive: true });
  check(
    (await lstat(profile)).isDirectory(),
    'Invalid browser profile directory.'
  );
  return profile;
}

async function interaction() {
  check(
    process.stdin.isTTY,
    'Connect from an interactive terminal on a desktop.'
  );
  const io = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await io.question(
      'Sign in manually in Chromium and select your profile. Press Enter here when ready. '
    );
  } finally {
    io.close();
  }
}

// Only look at dedicated current-profile controls. A matching name on a
// profile chooser, in a title or in arbitrary page text is not sufficient.
const currentProfileLabels = [
  '[data-testid="active-profile-name"]',
  '[data-testid="current-profile-name"]',
  '[data-uia="active-profile-name"]',
  '[data-automation-id="active-profile-name"]',
  'header [data-testid="active-profile"] img[alt]',
  'header [data-testid="current-profile"] img[alt]',
].join(', ');
export async function verifyViewer(page, cfg, url) {
  const mismatch =
    'Cannot verify the active profile. Review the visible profile selector and run --connect.';
  function route() {
    const site = new URL(url);
    const current = new URL(page.url());
    check(
      current.origin === site.origin && !current.username && !current.password,
      mismatch
    );
    // Allow localised landing pages, but keep the profile-specific suffix of
    // a history URL. A different suffix must never reuse the previous binding.
    const canonical = (p) =>
      p.replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/i, '').replace(/\/$/, '');
    const path = canonical(current.pathname);
    check(
      path === canonical(site.pathname) ||
        (cfg.provider === 'netflix' &&
          /^\/(?:settings\/)?viewingactivity(?:\/[a-zA-Z0-9._-]+)?$/.test(
            path
          )),
      mismatch
    );
    return digest(path);
  }
  try {
    const expectedRoute = route();
    const label = page.locator(
      'css=' + (cfg.profileSelector ?? currentProfileLabels)
    );
    await label.waitFor({ state: 'visible', timeout: 12000 });
    check((await label.count()) === 1 && (await label.isVisible()), mismatch);
    const text = await label.evaluate((element) => {
      if (
        !element.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }) ||
        element.closest(
          '[role="listbox"],[role="menu"],[role="option"],[aria-hidden="true"]'
        )
      )
        return '';
      return element.tagName === 'IMG' ? element.alt : element.innerText;
    });
    check(
      text.trim().normalize() === cfg.expectedProfile.normalize() &&
        route() === expectedRoute,
      mismatch
    );
    return expectedRoute;
  } catch {
    throw new Issue(mismatch);
  }
}

async function navigate(page, url) {
  let response;
  try {
    response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
  } catch {
    throw new Issue('Provider page unavailable.', true);
  }
  if (response?.status() === 429 || response?.status() >= 500)
    throw new Issue('Provider busy.', true);
  check(
    response?.ok(),
    'Cannot load the provider page. Check the provider session manually.'
  );
}

async function post(cfg, entry, keyHash, request) {
  const key = await readKey(cfg.tokenFile);
  check(
    digest(key) === keyHash,
    'Playback token changed. Check the account and run --connect.'
  );
  let response;
  try {
    response = await request(cfg.seerrngUrl + '/api/v1/tracking/events', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: { 'X-Api-Key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
  } catch {
    throw new Issue('SeerrNG connection failed.', true);
  }
  const status = response.status;
  await response.body?.cancel().catch(() => {});
  if (
    [200, 201, 409, 422].includes(status) &&
    /^application\/json\b/i.test(response.headers.get('content-type') ?? '')
  )
    return status;
  const hint = response.headers.get('retry-after');
  const delay =
    hint && /^\d+$/.test(hint)
      ? Number(hint) * 1000
      : Date.parse(hint) - Date.now();
  if (status === 408 || status === 429 || status >= 500)
    throw new Issue(
      'SeerrNG busy.',
      true,
      Math.min(3600000, Math.max(0, delay || 0))
    );
  if ([401, 403].includes(status))
    throw new Issue('Playback token refused. Review permissions or expiry.');
  throw new Issue(
    'Unexpected SeerrNG response. Check the HTTPS origin and API version.'
  );
}

function verifyEntry(value, cfg) {
  const result = event.safeParse(value);
  const ownName = (cfg.exportProfile ?? cfg.expectedProfile)
    .normalize()
    .toLowerCase();
  if (
    !result.success ||
    result.data.provider !== cfg.provider ||
    (cfg.exportDir
      ? result.data.event === 'resume'
      : result.data.event === 'complete' ||
        (result.data.event === 'activity' &&
          (!!result.data.observedAt || !!result.data.playedSeconds))) ||
    [
      result.data.media.title,
      result.data.media.episodeTitle,
      result.data.sessionId,
    ].some((s) => s?.normalize().toLowerCase() === ownName)
  )
    return;
  return result.data;
}

const time = (e) => Date.parse(e.observedAt ?? e.observedOn);
const fingerprint = (e) =>
  e.event !== 'resume'
    ? digest(e)
    : digest([
        e.provider,
        e.media,
        e.positionSeconds,
        e.durationSeconds,
        e.progressPercent,
      ]);

// A CSV can contain years of history. Keep older fingerprints indefinitely.
// Checkpoint recent receipts individually, merging them into the archive only
// in batches. The archive is saved before removing any checkpoint entries.
async function archive(cfg, state) {
  const file = join(cfg.stateDir, 'receipts.json');
  const values = state.archived
    ? JSON.parse(await privateFile(file, 70_000_000))
    : [];
  check(
    Array.isArray(values) &&
      values.length <= 1_000_000 &&
      values.every((v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)),
    'Invalid export receipts.'
  );
  const known = new Set(values);
  if (state.known.length >= 500) {
    for (const [value] of state.known) known.add(value);
    check(known.size <= 1_000_000, 'Export receipt limit reached.');
    await persist(file, [...known]);
    state.known = [];
    state.archived = true;
    await persist(join(cfg.stateDir, 'checkpoint.json'), state);
  }
  return known;
}

async function sync(cfg, entries, request, state, save) {
  const totals = {
    observed: entries.length,
    skipped: 0,
    recorded: 0,
    unchanged: 0,
    conflicts: 0,
    unmatched: 0,
    deferred: 0,
  };
  const archived = cfg.exportDir ? await archive(cfg, state) : undefined;
  const known = new Map(state.known);
  // A failed POST may have committed on the server. Always re-send that exact
  // payload first. A fresh shelf scrape would have a different observedAt.
  const queue = entries
    .map((e) => verifyEntry(e, cfg))
    .filter(Boolean)
    .sort((a, b) => time(a) - time(b));
  totals.skipped += entries.length - queue.length;
  if (state.pending) {
    const pending = verifyEntry(state.pending, cfg);
    check(pending, 'Invalid pending event. Review the checkpoint.');
    queue.unshift(pending);
  }
  if (!queue.length) return { ...totals, status: 'no-evidence' };
  let sent = 0;
  for (const entry of queue) {
    const value = fingerprint(entry);
    // Keep only the most recent position, so a later backwards seek is real.
    const key =
      entry.event !== 'resume' ? value : digest([entry.provider, entry.media]);
    if (known.get(key) === value || archived?.has(value)) {
      totals.skipped++;
      continue;
    }
    if (sent >= 50) {
      totals.deferred++;
      continue;
    }
    state.pending = entry;
    await save();
    const status = await post(cfg, entry, state.keyHash, request);
    totals[
      { 200: 'unchanged', 201: 'recorded', 409: 'conflicts', 422: 'unmatched' }[
        status
      ]
    ]++;
    sent++;
    known.delete(key);
    known.set(key, value);
    if (!cfg.exportDir && known.size > 10000)
      known.delete(known.keys().next().value);
    state.known = [...known];
    delete state.pending;
    await save();
  }
  return totals;
}

// Unlike the browser profile, a file directory has no built-in writer lock.
async function lockExports(dir) {
  const lock = join(dir, 'reading.lock');
  let fd;
  try {
    fd = await open(lock, 'wx', 0o600);
  } catch {
    throw new Issue(
      'Cannot lock the export state. Check for an active runner or stale reading.lock.'
    );
  }
  return {
    close: async () => {
      await fd.close();
      await unlink(lock);
    },
  };
}

async function parseExports(cfg, reader) {
  const {
    exportDir,
    exportProfile,
    provider,
    columns,
    mappings,
    singleProfile,
    dateOrder,
  } = cfg;
  const files = (await readdir(exportDir, { withFileTypes: true })).filter(
    (f) => /\.csv$/i.test(f.name)
  );
  check(
    files.length <= 16 && files.every((f) => f.isFile()),
    'Use up to 16 regular CSV files.'
  );
  let remaining = 16 * 1024 * 1024;
  const events = [];
  for (const file of files) {
    const text = await privateFile(
      join(exportDir, file.name),
      Math.min(remaining, 8 * 1024 * 1024)
    );
    remaining -= Buffer.byteLength(text);
    check(
      !!text.trim() && !text.includes('\0'),
      'Use nonempty UTF-8 CSV files.'
    );
    let rows;
    try {
      rows = await reader(text, provider, {
        exportProfile,
        columns,
        mappings,
        singleProfile,
        dateOrder,
      });
    } catch {
      throw new Issue(
        'Cannot read the CSV. Check the header, dates, profile and column settings.'
      );
    }
    check(
      Array.isArray(rows) && rows.length + events.length <= 100000,
      'Use at most 100,000 export events per batch.'
    );
    for (const row of rows) events.push(row);
  }
  return events;
}

export async function runOnce(
  cfg,
  mode,
  {
    urls,
    readActivity,
    readFileActivity,
    browser,
    request = fetch,
    prompt = interaction,
  }
) {
  const url = cfg.exportDir ? undefined : urls[cfg.provider];
  if (!cfg.exportDir)
    check(
      new URL(url).protocol === 'https:' &&
        new URL(url).origin !== cfg.seerrngUrl,
      'Invalid provider or SeerrNG URL.'
    );
  const profile = await prepare(cfg, mode === 'connect');
  const context = cfg.exportDir
    ? await lockExports(cfg.stateDir)
    : await (browser ?? (await import('@playwright/test')).chromium)
        .launchPersistentContext(profile, {
          headless: false,
          chromiumSandbox: true,
          acceptDownloads: false,
          ignoreHTTPSErrors: false,
          timeout: 30000,
        })
        .catch(() => {
          throw new Issue(
            'Cannot start Chromium. Check the desktop session, installation and profile lock.',
            true
          );
        });
  try {
    // Keep an exclusive writer lock for the entire read and delivery cycle.
    const checkpoint = join(cfg.stateDir, 'checkpoint.json');
    let state;
    try {
      state = JSON.parse(await privateFile(checkpoint, 2 * 1024 * 1024));
      check(
        state.version === 1 && Array.isArray(state.known),
        'Invalid checkpoint.'
      );
    } catch (error) {
      if (mode !== 'connect' || error.code !== 'ENOENT') throw error;
      state = { version: 1, known: [] };
    }
    const save = () => persist(checkpoint, state);
    let page;
    if (!cfg.exportDir) {
      page = context.pages()[0] ?? (await context.newPage());
      page.setDefaultTimeout(12000);
      await navigate(page, url);
    }
    if (mode === 'connect') {
      if (page) {
        await prompt();
        await navigate(page, url);
        const route = await verifyViewer(page, cfg, url);
        check(
          !state.route || state.route === route,
          'Profile path changed. Use a fresh stateDir.'
        );
        state.route = route;
      }
      const keyHash = cfg.tokenFile
        ? digest(await readKey(cfg.tokenFile))
        : undefined;
      check(
        !state.pending || state.keyHash === keyHash,
        'Pending event belongs to another token. Use a fresh stateDir.'
      );
      state.keyHash = keyHash;
      await save();
      return { connected: true, paired: !!keyHash };
    }
    if (mode !== 'dry-run')
      check(
        state.keyHash === digest(await readKey(cfg.tokenFile)),
        'Pair the playback token with --connect first.'
      );
    let entries;
    if (cfg.exportDir) entries = await parseExports(cfg, readFileActivity);
    else {
      const { provider, selectors, mappings, dateOrder } = cfg;
      check(
        (await verifyViewer(page, cfg, url)) === state.route,
        'Profile path changed. Use a fresh stateDir.'
      );
      try {
        entries = await readActivity(page, provider, {
          provider,
          selectors,
          mappings,
          dateOrder,
        });
      } catch (error) {
        // Playwright diagnostics can include visible text and account URLs.
        if (
          error?.name === 'TimeoutError' ||
          error?.name === 'TargetClosedError'
        )
          throw new Issue(
            'Timed out waiting for activity. Check the page and selectors.',
            true
          );
        throw new Issue(
          'Cannot read the activity page. Check the account and provider selectors.'
        );
      }
      check(
        (await verifyViewer(page, cfg, url)) === state.route,
        'Profile path changed. Use a fresh stateDir.'
      );
      check(
        Array.isArray(entries) && entries.length <= 10000,
        'Invalid provider response.'
      );
    }
    if (mode === 'dry-run') {
      const eligible = entries.filter((e) => verifyEntry(e, cfg)).length;
      return {
        observed: entries.length,
        eligible,
        ...(!eligible && { status: 'no-evidence' }),
      };
    }
    return await sync(cfg, entries, request, state, save);
  } finally {
    await context.close();
  }
}

async function main(args) {
  const [option, file, flag] = args;
  check(
    option === '--config' &&
      file &&
      args.length <= 3 &&
      [undefined, '--connect', '--once', '--dry-run'].includes(flag),
    'Usage: node runner.mjs --config PATH [--connect|--dry-run|--once]'
  );
  const config = await readConfig(file);
  const providers = config.exportDir
    ? await import('./fileActivity.mjs')
    : await import('./providers.mjs');
  let failures = 0;
  for (;;) {
    let delay = config.intervalMinutes * 60_000;
    try {
      const result = await runOnce(config, flag?.slice(2) ?? 'once', providers);
      process.stdout.write(JSON.stringify(result) + '\n');
      failures = 0;
    } catch (error) {
      const retry = nextDelay(error, failures++);
      if (flag || !retry) throw error;
      delay = retry;
      process.stderr.write(
        diagnostic(error) + ' Retrying in ' + Math.ceil(delay / 1000) + 's.\n'
      );
    }
    if (flag) return;
    await sleep(delay);
  }
}

if (import.meta.main) {
  process.umask(0o077);
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(diagnostic(error) + '\n');
    process.exitCode = 1;
  });
}
