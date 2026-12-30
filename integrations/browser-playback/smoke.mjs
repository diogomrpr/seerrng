// Optional development check using the parent project's installed browser tooling.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const path = fileURLToPath(
  new URL('../../artifacts/browser-playback', import.meta.url)
);
const out = path + '-checks';
await mkdir(out, { recursive: true });
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  executablePath: process.env.CHROMIUM_PATH,
  args: [
    '--disable-extensions-except=' + path,
    '--load-extension=' + path,
    '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND',
  ],
});
try {
  let worker = context.serviceWorkers()[0];
  if (!worker)
    worker = await context.waitForEvent('serviceworker', { timeout: 10000 });
  const base = worker.url().replace(/\/worker\.mjs$/, '');
  const page = await context.newPage();
  const failures = [];
  page.on('pageerror', (err) => failures.push(err.message));
  const capture = async (state, width) => {
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    );
    await page.screenshot({
      path: out + '/' + state + '-' + width + '.png',
      fullPage: true,
    });
  };
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto(base + '/options.html');
    const status = page.getByRole('status');
    await status.getByText('Disconnected.').waitFor();
    await capture('initial', width);
    const field = page.getByLabel('Playback-Only Client Token');
    assert.equal(await field.getAttribute('type'), 'password');
    await field.fill('invalid');
    await page.getByText('Enable Playback Sync').click();
    await status.getByText('Enter a scoped SeerrNG client token.').waitFor();
    await capture('invalid', width);
    await field.fill('sngc_' + 'a'.repeat(43));
    await page.getByText('Enable Playback Sync').click();
    assert.equal(await field.inputValue(), '');
    await status.getByText(/Enabled/).waitFor();
    await page.reload();
    await status.getByText(/Enabled/).waitFor();
    await capture('enabled', width);
    await page.getByRole('button', { name: 'Disconnect' }).click();
    await status.getByText('Disconnected.').waitFor();
    await capture('reset', width);
  }

  // An intercepted, synthetic top-level document and silent PCM fixture.
  // Never visit a real streaming service or send a credential over the network.
  await page
    .getByLabel('Playback-Only Client Token')
    .fill('sngc_' + 'a'.repeat(43));
  await page.getByText('Enable Playback Sync').click();
  await page.getByText(/Enabled/).waitFor();
  await worker.evaluate(() => {
    globalThis.reports = [];
    globalThis.fetch = async (url, options) => {
      const body = JSON.parse(options.body);
      globalThis.reports.push({ path: new URL(url).pathname, body });
      return new Response(null, { status: 201 });
    };
  });
  const samples = 305 * 8000;
  const audio = Buffer.alloc(samples + 44, 128);
  audio.write('RIFF');
  audio.writeUInt32LE(samples + 36, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24);
  audio.writeUInt32LE(8000, 28);
  audio.writeUInt16LE(1, 32);
  audio.writeUInt16LE(8, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(samples, 40);
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url === 'https://www.netflix.com/watch/789')
      return route.fulfill({
        contentType: 'text/html',
        body: '<title>Harbor (2025) - Netflix</title><video width="360" muted src="/fixture.wav"></video>',
      });
    if (url === 'https://www.netflix.com/fixture.wav')
      return route.fulfill({ contentType: 'audio/wav', body: audio });
    return route.abort();
  });
  const tab = await context.newPage();
  await tab.goto('https://www.netflix.com/watch/789');
  await tab.locator('video').evaluate((video) => {
    video.playbackRate = 4;
    return video.play();
  });
  const sent = await worker.evaluate(async () => {
    for (let i = 0; i < 80 && !globalThis.reports.length; i++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    return globalThis.reports[0];
  });
  assert.equal(sent?.path, '/api/v1/tracking/events');
  assert.equal(sent.body.event, 'progress');
  assert.equal(sent.body.provider, 'netflix');
  assert.equal(sent.body.durationSeconds, 305);
  assert.deepEqual(sent.body.media, {
    mediaType: 'movie',
    title: 'Harbor',
    year: 2025,
  });
  await tab.close();
  assert.deepEqual(failures, []);
  process.stdout.write(
    'Passed synthetic HTMLMediaElement → MV3 → mocked HTTPS request, masked input, invalid key, opt-in, persistence and disconnect at 320, 390, 768 and 1440 px.\n'
  );
} finally {
  await context.close();
}
