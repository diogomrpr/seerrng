import { Permission } from '@server/lib/permissions';
import { SyncInProgress } from '@server/lib/tracking/sync';
import type { Request } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import type { Server } from 'node:https';
import { connect } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { launchViewer, runtimeInstalled } from './runtime';
import { SourceError, type Identity, type Provider } from './source';

export const displayPath = '/api/v1/tracking/browser/socket';
export function browserOrigin() {
  const origin = process.env.SEERR_STREAMING_ORIGIN;
  if (!origin) return;
  try {
    const url = new URL(origin);
    if (url.protocol === 'https:' && url.origin === origin) return origin;
  } catch {
    return;
  }
}

const binding = (value?: string) => {
  const session = value
    ?.split(/;\s*/)
    .find((part) => part.startsWith('connect.sid='));
  return session && createHash('sha256').update(session).digest('hex');
};

interface Pairing {
  userId: number;
  provider: Provider;
  session: string;
  id: string;
  ticket?: string;
  verified?: Identity;
  viewer: Awaited<ReturnType<typeof launchViewer>>;
  socket?: WebSocket;
  valid: () => Promise<boolean>;
  stop: () => Promise<void>;
}
let active: Pairing | undefined;
let starting = false;

export async function begin(req: Request, provider: Provider) {
  const session = binding(req.headers.cookie);
  if (!session || !browserOrigin() || !runtimeInstalled())
    throw SourceError.forCode('unavailable');
  if (active || starting) throw new SyncInProgress();
  starting = true;
  try {
    const viewer = await launchViewer(provider);
    const valid = async () => {
      const current = await req.revalidateUser?.();
      return (
        current?.id === req.user!.id && current.hasPermission(Permission.ADMIN)
      );
    };
    if (
      !viewer.display ||
      !(await valid().catch(() => false)) ||
      req.res?.destroyed
    ) {
      await viewer.close();
      throw SourceError.forCode('unavailable');
    }
    const id = randomBytes(16).toString('hex');
    const ticket = randomBytes(32).toString('hex');
    const stop = async () => {
      if (active?.id !== id) return;
      const previous = active;
      active = undefined;
      clearTimeout(expire);
      clearTimeout(unused);
      clearInterval(check);
      previous.socket?.terminate();
      await viewer.close();
    };
    const expire = setTimeout(stop, 600000).unref();
    const unused = setTimeout(() => {
      if (active?.id === id && !active.socket) void stop();
    }, 30000).unref();
    const check = setInterval(() => {
      void valid()
        .then((ok) => {
          if (!ok) void stop();
        })
        .catch(stop);
    }, 10000).unref();
    active = {
      userId: req.user!.id,
      session,
      id,
      ticket,
      viewer,
      valid,
      provider,
      stop,
    };
    viewer.page.once('close', () => void stop());
    return { id, ticket };
  } finally {
    starting = false;
  }
}

export function pairing(req: Request, provider: Provider, id: string) {
  const pair = active;
  if (
    !pair ||
    pair.userId !== req.user!.id ||
    pair.provider !== provider ||
    pair.id !== id ||
    pair.session !== binding(req.headers.cookie)
  )
    throw SourceError.forCode('signin');
  return pair;
}

export async function stopDisplay(userId?: number, provider?: Provider) {
  if (
    active &&
    (userId === undefined ||
      (active.userId === userId && active.provider === provider))
  )
    await active.stop();
}

// A private display exists only during an explicit, time-limited login. Use
// the same HTTPS listener. The subprotocol ticket never appears in a URL.
export function attachDisplay(server: Server) {
  if (!browserOrigin()) return;
  const wss = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: false,
    maxPayload: 64 * 1024,
    handleProtocols: (protocols) =>
      protocols.has('binary') ? 'binary' : false,
  });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== displayPath) return;
    const pair = active;
    const origin = browserOrigin();
    const protocols = req.headers['sec-websocket-protocol']?.split(/,\s*/);
    if (
      !origin ||
      !pair?.ticket ||
      !pair.viewer.display ||
      req.headers.origin !== origin ||
      req.headers.host !== new URL(origin).host ||
      binding(req.headers.cookie) !== pair.session ||
      protocols?.length !== 2 ||
      protocols[0] !== 'binary' ||
      protocols[1] !== pair.ticket
    )
      return socket.destroy();
    pair.ticket = undefined;
    socket.on('error', () => socket.destroy());
    void pair
      .valid()
      .then((ok) => {
        if (!ok || active !== pair || socket.destroyed) return socket.destroy();
        wss.handleUpgrade(req, socket, head, (ws) => {
          pair.socket = ws;
          const display = connect(pair.viewer.display!);
          const end = () => {
            display.destroy();
            void pair.stop();
          };
          display.once('error', end);
          display.once('close', end);
          ws.once('error', end);
          ws.once('close', end);
          display.on('data', (data) => {
            if (ws.readyState !== 1 || ws.bufferedAmount > 4 * 1024 * 1024)
              return end();
            ws.send(data, { binary: true });
          });
          ws.on('message', (data, binary) => {
            if (
              !binary ||
              !Buffer.isBuffer(data) ||
              display.writableLength > 131072
            )
              return end();
            display.write(data);
          });
        });
      })
      .catch(() => {
        socket.destroy();
        void pair.stop();
      });
  });
  server.once('close', () => void stopDisplay());
}
