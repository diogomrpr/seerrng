import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Browser } from 'playwright-core';
import { allowedHost, egress } from './egress';
import { SourceError, urls, type Provider } from './source';

const executable = resolve('deploy/streaming-chromium.sh');
export const runtimeInstalled = () =>
  process.platform === 'linux' &&
  process.getuid?.() !== 0 &&
  [
    executable,
    resolve('deploy/streaming-landlock.py'),
    '/usr/bin/python3',
    '/usr/bin/unshare',
    '/usr/bin/busybox',
    '/usr/bin/setpriv',
    '/usr/bin/Xtigervnc',
    '/usr/bin/socat',
    '/usr/lib/chromium/chromium',
  ].every((p) => existsSync(p));

export function providerOrigin(provider: Provider, url: string) {
  try {
    const origin = new URL(url);
    return (
      origin.protocol === 'https:' &&
      !origin.username &&
      !origin.password &&
      !origin.port &&
      allowedHost(provider, origin.hostname, true)
    );
  } catch {
    return false;
  }
}

// A viewer always starts empty. No saved session can ever be opened here.
export async function launchViewer(provider: Provider) {
  if (!runtimeInstalled()) throw SourceError.forCode('unavailable');
  const dir = await mkdtemp('/tmp/seerr-viewer-');
  let shutdown: (() => void) | undefined;
  let browser: Browser | undefined;
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      shutdown?.();
      await browser?.close().catch(() => undefined);
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    })());
  try {
    shutdown = await egress(dir, provider);
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch({
      executablePath: executable,
      headless: false,
      chromiumSandbox: true,
      timeout: 25000,
      env: {
        HOME: dir,
        PATH: '/usr/bin:/bin',
        STREAMING_MODE: 'interactive',
      },
    });
    const context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: 'block',
      viewport: null,
      locale: 'pt-PT',
      timezoneId: 'Europe/Lisbon',
    });
    await context.route('**/*', (route) => {
      const req = route.request();
      return req.isNavigationRequest() && !providerOrigin(provider, req.url())
        ? route.abort()
        : route.continue();
    });
    const page = await context.newPage();
    context.on('page', (popup) => {
      if (popup !== page) void popup.close().catch(() => undefined);
    });
    page.setDefaultTimeout(8000);
    await page.goto(urls[provider], {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    if (!providerOrigin(provider, page.url()))
      throw SourceError.forCode('signin');
    return {
      page,
      close,
      display: join(dir, 'display.sock'),
      async capture() {
        if (!providerOrigin(provider, page.url()))
          throw SourceError.forCode('signin');
        return context.cookies();
      },
    };
  } catch {
    await close();
    throw SourceError.forCode('unavailable');
  }
}
