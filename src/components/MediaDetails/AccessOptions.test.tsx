import { liveTvAiringsKey } from '@app/hooks/useLiveTv';
import type * as UserModule from '@app/hooks/useUser';
import { OtherUserAvailabilityMode } from '@server/constants/availability';
import { MediaStatus } from '@server/constants/media';
import type { TrackingDetailsResponse } from '@server/interfaces/api/tracking';
import type { WatchProviders } from '@server/models/common';
import type { MovieDetails } from '@server/models/Movie';
import { JSDOM } from 'jsdom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { IntlProvider } from 'react-intl';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AccessOptions from './AccessOptions';

const viewer = vi.hoisted(() => ({
  signedIn: true,
  region: 'PT',
  serverRegion: 'US',
  canRequest: true,
}));
vi.mock('@app/hooks/useSettings', () => ({
  default: () => ({
    currentSettings: {
      streamingRegion: viewer.serverRegion,
      otherUsersAvailability: OtherUserAvailabilityMode.HIDE,
    },
  }),
}));
vi.mock('@app/hooks/useUser', async (importOriginal) => ({
  ...(await importOriginal<typeof UserModule>()),
  useUser: () => ({
    user: viewer.signedIn
      ? { id: 42, settings: { streamingRegion: viewer.region } }
      : undefined,
    hasPermission: () => viewer.canRequest,
  }),
}));
vi.mock('@app/components/Common/CachedImage', () => ({
  default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} />,
}));
vi.mock('@app/components/LiveTv/LiveTvButton', () => ({
  default: () => <button type="button">View Guide</button>,
}));

const netflix = { id: 8, name: 'Netflix', logoPath: '/netflix.jpg' };
const prime = { id: 9, name: 'Prime' };
const link = 'https://www.themoviedb.org/movie/17/watch?locale=PT';
const listing: WatchProviders = {
  iso_3166_1: 'PT',
  flatrate: [netflix],
  buy: [prime],
  link,
};
const snapshot = (): TrackingDetailsResponse => ({
  region: 'PT',
  timeZone: 'Europe/Lisbon',
  today: '2026-03-29',
  partial: false,
  plays: 0,
  history: [],
  item: {
    tmdbId: 17,
    mediaType: 'movie',
    title: 'The Island',
    status: 'planned',
    episodes: [],
    positionSeconds: 0,
    durationSeconds: 0,
    continueWatching: false,
    inWatchlist: false,
    favourite: false,
    availabilityKnown: true,
    providers: [
      { name: 'Netflix', kind: 'subscription', subscribed: true },
      { name: 'Prime', kind: 'rent', subscribed: false },
      { name: 'Prime', kind: 'buy', subscribed: false },
    ],
    link,
  },
});
let dom: JSDOM;
let root: Root;
beforeEach(() => {
  viewer.signedIn = true;
  viewer.region = 'PT';
  viewer.serverRegion = 'US';
  viewer.canRequest = true;
  dom = new JSDOM('<main></main>', { url: 'http://localhost/movie/17' });
  for (const name of [
    'window',
    'document',
    'localStorage',
    'Element',
    'HTMLElement',
  ] as const) {
    vi.stubGlobal(name, dom.window[name]);
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.querySelector('main')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  dom.window.close();
  vi.unstubAllGlobals();
});

const render = ({
  fact = false,
  tracking,
  providers = [listing],
  mediaType = 'movie',
  requested,
  guide = false,
}: {
  fact?: boolean;
  tracking?: TrackingDetailsResponse;
  providers?: WatchProviders[];
  mediaType?: 'movie' | 'tv';
  requested?: boolean;
  guide?: boolean;
}) =>
  act(async () => {
    const titles = ['The Island'];
    const data = {
      id: 17,
      watchProviders: providers,
      mediaInfo:
        requested === undefined
          ? undefined
          : {
              status: MediaStatus.AVAILABLE,
              viewerRequestCoverage: { standard: requested },
            },
    } as MovieDetails;
    const options = (
      <AccessOptions
        data={data}
        titles={titles}
        tracking={tracking}
        mediaType={mediaType}
        factLabel={fact ? 'Streaming Providers' : undefined}
      />
    );
    const fallback = guide
      ? {
          '/api/v1/live-tv/status': { configured: true },
          [liveTvAiringsKey(titles)!]: {
            airings: [
              {
                channelName: 'Local TV',
                start: '2099-12-01T10:00:00Z',
                stop: '2099-12-01T11:00:00Z',
              },
            ],
          },
        }
      : {};
    root.render(
      <IntlProvider locale="en">
        <SWRConfig value={{ provider: () => new Map(), fallback }}>
          {fact ? <dl>{options}</dl> : options}
        </SWRConfig>
      </IntlProvider>
    );
  });

it('shows one regional provider list and keeps transactions separate from subscriptions', async () => {
  await render({ tracking: snapshot() });
  const disclosure = document.querySelector('details')!;
  expect(disclosure.open).toBe(false);
  expect(disclosure.querySelector('summary')?.textContent).toContain(
    'Ways to watch'
  );
  const purchases = disclosure.querySelector('details')!;
  expect(purchases.open).toBe(false);
  expect(purchases.textContent).not.toContain('Netflix');
  for (const text of [
    'Included Netflix',
    'Rent Prime',
    'Buy Prime',
    'Availability in PT by JustWatch',
  ]) {
    expect(disclosure.textContent?.split(text)).toHaveLength(2);
  }
  expect(document.querySelectorAll('a')).toHaveLength(1);
  expect(document.querySelector('a')?.href).toBe(link);
  expect(document.querySelector('a')?.rel).toBe('noopener noreferrer');
});

it('retains the upstream fact and provider logo without treating device choices as subscriptions', async () => {
  const tracking = snapshot();
  tracking.item.mediaType = 'tv';
  tracking.item.link = 'https://www.themoviedb.org/tv/17/watch?locale=PT';
  await render({
    fact: true,
    tracking,
    mediaType: 'tv',
    providers: [{ ...listing, flatrate: [netflix, prime] }],
  });
  const fact = document.querySelector('dl > .upstream-media-fact')!;
  expect(fact.querySelector('dt')?.textContent).toBe('Streaming Providers');
  const logo = fact.querySelector(
    'dd .upstream-streaming-provider [role="img"]'
  )!;
  expect(logo.getAttribute('aria-label')).toBe(netflix.name);
  expect(logo.closest('label')?.textContent).toContain('Included');
  expect(fact.querySelector('a')?.href).toBe(tracking.item.link);
  const controls = fact.querySelectorAll('input');
  expect(controls).toHaveLength(2);
  expect(controls[0].checked).toBe(false);
  await act(async () => controls[1].click());
  expect(controls[1].checked).toBe(true);
  expect(controls[1].closest('label')?.textContent).toContain(
    'Subscription Prime'
  );
  expect(localStorage.getItem(JSON.stringify(['providers', 42, 'PT']))).toBe(
    '[9]'
  );
  expect(fact.textContent?.split('Included')).toHaveLength(2);
});

it.each(['region', 'type', 'id'] as const)(
  'rejects a snapshot for a different %s and preserves local offers',
  async (mismatch) => {
    const tracking = snapshot();
    if (mismatch === 'region') tracking.region = 'US';
    if (mismatch === 'type') tracking.item.mediaType = 'tv';
    if (mismatch === 'id') tracking.item.tmdbId = 99;
    await render({ tracking });
    expect(document.body.textContent).toContain('Subscription Netflix');
    expect(document.body.textContent).not.toContain('Included');
    expect(document.body.textContent).not.toContain('Rent Prime');
    expect(document.querySelector('a')?.href).toBe(link);
  }
);

it('uses the server region and native provider details when tracking is unavailable', async () => {
  viewer.region = '';
  viewer.serverRegion = 'pt';
  await render({ providers: [{ ...listing, link: undefined }] });
  expect(document.body.textContent).toContain('Subscription Netflix');
  expect(document.querySelector('a')?.href).toBe(link);
  expect(document.querySelector('input')).not.toBeNull();
});

it('falls back to Portugal without merging a similarly named subscription into the local provider', async () => {
  viewer.region = '';
  viewer.serverRegion = '';
  await render({});
  expect(document.body.textContent).toContain(
    'Availability in PT by JustWatch'
  );
  const tracking = snapshot();
  tracking.item.providers = [
    { name: 'Netflix with ads', kind: 'subscription', subscribed: true },
  ];
  await render({ tracking });
  const device = document.querySelector('input')!;
  expect(device.closest('label')?.textContent).toContain(
    'Subscription Netflix'
  );
  expect(device.closest('label')?.textContent).not.toContain('Included');
  expect(document.body.textContent).toContain('Included Netflix with ads');
  expect(document.querySelectorAll('input')).toHaveLength(1);
});

it('handles transaction-only offers without inventing account coverage', async () => {
  const tracking = snapshot();
  tracking.item.providers = [{ name: 'Prime', kind: 'rent', subscribed: true }];
  viewer.region = viewer.serverRegion = '';
  await render({ tracking, providers: [] });
  expect(document.body.textContent).toContain('Rent Prime');
  expect(document.body.textContent).not.toContain('Included');
  expect(document.querySelector('input, details details')).toBeNull();
});

it.each([
  'javascript:alert(1)',
  'https://www.themoviedb.org.evil.example/',
  'https://secret@www.themoviedb.org/',
])('rejects unsafe URLs for the attribution link (%s)', async (unsafe) => {
  const tracking = snapshot();
  tracking.item.link = unsafe;
  await render({ tracking, providers: [] });
  expect(document.body.textContent).toContain(
    'Availability in PT by JustWatch'
  );
  expect(document.body.textContent).not.toContain('View on TMDB');
  expect(document.querySelector('a')).toBeNull();
});

it('reports missing evidence as unknown while preserving library and live guide access', async () => {
  const tracking = snapshot();
  tracking.item.availabilityKnown = false;
  await render({ tracking, providers: [], requested: true, guide: true });
  expect(document.body.textContent).toContain(
    'Streaming availability unknown in PT'
  );
  expect(document.body.textContent).not.toContain('Netflix');
  expect(document.body.textContent).toContain('Library · Standard');
  expect(document.body.textContent).toContain('Guide match · Local TV');
  expect(document.querySelector('button')?.textContent).toBe('View Guide');
  expect(document.querySelector('a')).toBeNull();
});

it('does not disclose shared library copies or render private offers for a signed-out viewer', async () => {
  await render({ requested: false, providers: [] });
  expect(document.querySelector('details')).toBeNull();
  viewer.signedIn = false;
  await render({ tracking: snapshot(), requested: true });
  expect(document.body.textContent).toBe('');
});
