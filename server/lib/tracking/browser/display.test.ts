import { initializeTls } from '@server/utils/tls';
import type { Request } from 'express';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { createServer as unixServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { attachDisplay, begin, displayPath, stopDisplay } from './display';

const driver = vi.hoisted(() => ({
  launchViewer: vi.fn(),
  runtimeInstalled: () => true,
}));
vi.mock('./runtime', () => driver);

it('binds a one-use display to the approved origin, viewer and browser session and closes on disconnect', async () => {
  const dir = await mkdtemp(
    join(await realpath('/tmp'), 'seerr-display-test-')
  );
  const path = join(dir, 'display.sock');
  const source = unixServer((socket) => socket.pipe(socket));
  const { httpsOptions } = await initializeTls({
    httpPort: 5055,
    httpsPort: 5056,
    tlsDirectory: dir,
    environment: {
      ...process.env,
      SEERR_TLS_MODE: 'self-signed',
      SEERR_TLS_HOSTS: '127.0.0.1',
    },
  });
  const tls = createServer(httpsOptions);
  const close = vi.fn().mockResolvedValue(undefined);
  const clients: WebSocket[] = [];
  try {
    source.listen(path);
    await once(source, 'listening');
    tls.listen(0, '127.0.0.1');
    await once(tls, 'listening');
    const host = '127.0.0.1:' + (tls.address() as AddressInfo).port;
    const origin = 'https://' + host;
    vi.stubEnv('SEERR_STREAMING_ORIGIN', origin);
    attachDisplay(tls);
    const cookie = 'connect.sid=synthetic';
    const user = { id: 1, hasPermission: () => true };
    const request = {
      headers: { cookie },
      user,
      revalidateUser: async () => user,
    } as unknown as Request;
    driver.launchViewer.mockResolvedValue({
      page: new EventEmitter(),
      close,
      display: path,
    });
    const { ticket } = await begin(request, 'prime');
    const ca = await readFile(join(dir, 'ca.crt'));
    function open(value: string, site = origin, credentials = cookie) {
      const client = new WebSocket(
        'wss://' + host + displayPath,
        ['binary', value],
        {
          ca,
          origin: site,
          headers: { cookie: credentials },
          handshakeTimeout: 2500,
        }
      );
      clients.push(client);
      return once(client, 'open').then(() => client);
    }
    await expect(open(ticket, 'https://foreign.invalid')).rejects.toThrow();
    await expect(open(ticket, origin, 'connect.sid=other')).rejects.toThrow();
    await expect(open('wrong')).rejects.toThrow();
    const browser = await open(ticket);
    expect(browser.protocol).toBe('binary');
    await expect(open(ticket)).rejects.toThrow();
    const response = once(browser, 'message');
    browser.send(Buffer.from('fixture'));
    expect((await response)[0].toString()).toBe('fixture');
    browser.close();
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  } finally {
    for (const client of clients) client.terminate();
    await stopDisplay();
    source.close();
    tls.close();
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  }
}, 20000);
