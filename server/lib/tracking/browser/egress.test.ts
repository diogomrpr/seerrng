import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { allowedHost, egress } from './egress';
import { providerOrigin } from './runtime';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup }));
it('separates provider domains, HTTPS navigation and display assets', () => {
  expect(
    providerOrigin('prime', 'https://www.primevideo.com/settings/watch-history')
  ).toBe(true);
  expect(providerOrigin('prime', 'https://www.amazon.es/ap/signin')).toBe(true);
  expect(providerOrigin('hbo', 'https://play.hbomax.com/home')).toBe(true);
  expect(allowedHost('prime', 'm.media-amazon.com')).toBe(true);
  for (const url of [
    'http://primevideo.com',
    'file:///etc/hosts',
    'https://localhost',
    'https://primevideo.com.attacker.invalid',
    'https://primevideo.com@evil.example',
    'https://primevideo.com:8443',
    'https://m.media-amazon.com/',
    'https://play.hbomax.com/',
  ]) {
    expect(providerOrigin('prime', url)).toBe(false);
  }
});
it('refuses non-provider tunnels, other ports, and mixed DNS answers containing private addresses', async () => {
  const dir = await mkdtemp('/tmp/seerr-net-test-');
  const stop = await egress(dir, 'hbo');
  lookup.mockResolvedValue([{ address: '1.1.1.1' }, { address: '127.0.0.1' }]);
  try {
    for (const target of [
      '127.0.0.1:443',
      'localhost:443',
      'play.hbomax.com:80',
      'amazon.es:443',
      'play.hbomax.com:443',
    ]) {
      const client = connect(join(dir, 'egress.sock'));
      const data = vi.fn();
      client.on('data', data);
      client.write(
        'CONNECT ' + target + ' HTTP/1.1\r\nHost: ' + target + '\r\n\r\n'
      );
      await once(client, 'close');
      expect(data).not.toHaveBeenCalled();
    }
    expect(lookup).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    await rm(dir, { recursive: true, force: true });
  }
});
