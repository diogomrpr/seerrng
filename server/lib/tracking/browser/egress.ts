import { isLocalOrPrivateAddress } from '@server/utils/security';
import { lookup } from 'node:dns/promises';
import { createServer } from 'node:http';
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';
import type { Provider } from './source';

const sites = {
  prime: [
    'primevideo.com',
    'amazon.es',
    'amazon.com',
    'amazon.co.uk',
    'amazon.de',
  ],
  hbo: ['hbomax.com', 'max.com', 'hbo.com', 'discoveryplus.com'],
};
const resources = {
  prime: [
    'media-amazon.com',
    'ssl-images-amazon.com',
    'amazonvideo.com',
    'aiv-cdn.net',
  ],
  hbo: [
    'discomax.com',
    'disco-api.com',
    'beam-images.warnermediacdn.com',
    'warnermediacdn.com',
    'wbd.com',
  ],
};

export function allowedHost(
  provider: Provider,
  name: string,
  navigation = false
) {
  const domains = navigation
    ? sites[provider]
    : [...sites[provider], ...resources[provider]];
  return (
    name.length <= 253 &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(name) &&
    domains.some((domain) => name === domain || name.endsWith('.' + domain))
  );
}

// Chromium has no host network interface. A private socket in its mount
// namespace permits only opaque, end-to-end TLS tunnels to this provider.
// Pin each validated destination to a public address for the entire tunnel.
export async function egress(dir: string, provider: Provider) {
  const sockets = new Set<Socket>();
  const server = createServer({ maxHeaderSize: 2048 }, (req) =>
    req.socket.destroy()
  );
  server.maxConnections = 80;
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.setTimeout(60_000, () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
  });
  server.on('clientError', (_error, socket) => socket.destroy());
  server.on('connect', (req, stream, head) => {
    const host = /^([a-z0-9.-]+):443$/.exec(req.url ?? '')?.[1];
    if (!host || !allowedHost(provider, host)) return stream.destroy();
    void lookup(host, { family: 4, all: true })
      .then((addresses) => {
        if (
          !addresses.length ||
          addresses.some(({ address }) => isLocalOrPrivateAddress(address)) ||
          stream.destroyed
        )
          return stream.destroy();
        const remote = connect(443, addresses[0].address, () => {
          stream.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head.length) remote.write(head);
          remote.pipe(stream).pipe(remote);
        });
        remote.setTimeout(60_000, () => remote.destroy());
        remote.once('error', () => stream.destroy());
        remote.once('close', () => stream.destroy());
        stream.once('close', () => remote.destroy());
      })
      .catch(() => stream.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(join(dir, 'egress.sock'), resolve);
  });
  return () => {
    for (const socket of sockets) socket.destroy();
    server.close();
  };
}
