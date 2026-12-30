import { isLocalOrPrivateAddress } from '@server/utils/security';
import { lookup } from 'node:dns/promises';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import type { Cookie as SessionCookie } from 'playwright-core';
import { Cookie, CookieJar } from 'tough-cookie';
import { hboActivity, hboProfile } from './hbo';
import { primeActivity, primeProfile } from './prime';
import {
  SourceError,
  type ApiClient,
  type Identity,
  type Provider,
} from './source';
import type { BrowserState } from './vault';

// Only provider adapters supply URLs. No redirects, ambient proxy, global
// cookies, caller-controlled headers or URL-bearing errors reach the app.
const hosts = {
  prime: ['www.primevideo.com', 'atv-ps-eu.primevideo.com'],
  hbo: ['default.prd.api.hbomax.com'],
};

function ensure(
  value: unknown,
  code: SourceError['reason'] = 'unavailable'
): asserts value {
  if (!value) throw SourceError.forCode(code);
}

export function loginSession(provider: Provider, cookies: SessionCookie[]) {
  const jar = new CookieJar();
  for (const c of cookies) {
    const domain = c.domain.replace(/^\./, '');
    const hostOnly = domain === c.domain;
    const host = hosts[provider].find(
      (h) => h === domain || (!hostOnly && h.endsWith('.' + domain))
    );
    if (!host || c.partitionKey || !c.value) continue;
    const cookie = new Cookie({
      key: c.name,
      value: c.value,
      path: c.path,
      domain: hostOnly ? undefined : domain,
      secure: c.secure,
      httpOnly: c.httpOnly,
      expires: c.expires !== -1 ? new Date(c.expires * 1000) : 'Infinity',
    });
    if (cookie.validate())
      jar.setCookieSync(cookie, 'https://' + host, { ignoreError: true });
  }
  return jar;
}

async function resolveAddress(host: string, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      lookup(host, { family: 4 }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(SourceError.forCode('unavailable')),
          ms
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const maxSize = 8 * 1024 * 1024;
export function accountClient(provider: Provider, jar: CookieJar): ApiClient {
  let remaining = 200;
  const deadline = Date.now() + 180000;
  return {
    async get(url, headers = {}) {
      try {
        const target = new URL(url);
        ensure(
          target.protocol === 'https:' &&
            !target.port &&
            !target.username &&
            !target.password &&
            hosts[provider].includes(target.hostname) &&
            --remaining >= 0
        );
        const expires = Math.min(deadline, Date.now() + 15000);
        ensure(expires > Date.now());
        const { address } = await resolveAddress(
          target.hostname,
          expires - Date.now()
        );
        const timeout = expires - Date.now();
        ensure(timeout > 0);
        ensure(!isLocalOrPrivateAddress(address));
        const values = jar.getCookieStringSync(url);
        const response = await new Promise<IncomingMessage>(
          (resolve, reject) => {
            const req = request(
              {
                hostname: address,
                servername: target.hostname,
                port: 443,
                agent: false,
                method: 'GET',
                path: target.pathname + target.search,
                signal: AbortSignal.timeout(timeout),
                headers: {
                  Host: target.hostname,
                  Accept: 'application/json',
                  'Accept-Encoding': 'identity',
                  ...(values && { Cookie: values }),
                  ...(provider === 'hbo' &&
                    headers['x-disco-params'] === 'realm=bolt' && {
                      'x-disco-params': 'realm=bolt',
                    }),
                },
              },
              resolve
            );
            req.on('error', reject);
            req.end();
          }
        );
        try {
          const status = response.statusCode || 0;
          ensure(status !== 401 && status !== 403, 'signin');
          ensure(status === 200);
          ensure(
            /^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i.test(
              response.headers['content-type'] ?? ''
            )
          );
          let size = 0;
          const body: Buffer[] = [];
          for await (const chunk of response) {
            size += chunk.length;
            ensure(size <= maxSize);
            body.push(chunk);
          }
          const data: unknown = JSON.parse(
            Buffer.concat(body).toString('utf8')
          );
          for (const set of response.headers['set-cookie'] ?? []) {
            jar.setCookieSync(set, url, { ignoreError: true });
          }
          return data;
        } finally {
          response.destroy();
        }
      } catch (error) {
        if (error instanceof SourceError) throw error;
        throw SourceError.forCode('unavailable');
      }
    },
  };
}

function authorizedClient(provider: Provider, jar: CookieJar) {
  ensure(
    jar.getCookieStringSync('https://' + hosts[provider][0] + '/'),
    'signin'
  );
  return accountClient(provider, jar);
}

export async function inspectProfile(
  provider: Provider,
  cookies: SessionCookie[]
) {
  const api = authorizedClient(provider, loginSession(provider, cookies));
  return provider === 'prime' ? primeProfile(api) : hboProfile(api);
}

export function encodeSession(
  provider: Provider,
  jar: CookieJar,
  id: string,
  series: string[] = []
) {
  ensure(id && (provider === 'hbo' || !series.length), 'profile');
  return Buffer.from(
    JSON.stringify({ provider, id, series, cookies: jar.serializeSync() })
  ).toString('base64');
}

// Sessions can be renewed through ordinary Set-Cookie responses only. An
// expired login requires a new interactive connection approved by the viewer.
function restore(provider: Provider, saved: BrowserState) {
  try {
    const session = JSON.parse(
      Buffer.from(saved.state, 'base64').toString('utf8')
    );
    ensure(
      session.provider === provider &&
        typeof session.id === 'string' &&
        session.id &&
        Array.isArray(session.series),
      'signin'
    );
    const expected: Identity = { id: session.id, name: saved.profile };
    const jar = CookieJar.deserializeSync(session.cookies);
    return { jar, expected, series: session.series as string[] };
  } catch {
    throw SourceError.forCode('signin');
  }
}

export async function readAccount(provider: Provider, saved: BrowserState) {
  const { jar, expected, series } = restore(provider, saved);
  const api = authorizedClient(provider, jar);
  const events =
    provider === 'prime'
      ? await primeActivity(api, expected)
      : await hboActivity(api, expected, series);
  return { events, state: encodeSession(provider, jar, expected.id, series) };
}
