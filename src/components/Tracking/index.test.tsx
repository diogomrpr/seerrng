import type {
  TrackingDashboard,
  TrackingEpisode,
} from '@server/interfaces/api/tracking';
import axios from 'axios';
import { JSDOM } from 'jsdom';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { IntlProvider } from 'react-intl';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Tracking from './index';
import { calendarBounds } from './PersonalCalendar';

vi.mock('axios', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@app/hooks/useUser', () => ({
  useUser: () => ({ user: { id: 42 } }),
}));
const notify = vi.hoisted(() => vi.fn());
vi.mock('@app/hooks/useToasts', () => ({
  default: () => ({ addToast: notify }),
}));

const series = { title: 'North Star', mediaType: 'tv', tmdbId: 17 } as const;
const movie = { title: 'The Island', mediaType: 'movie', tmdbId: 17 } as const;
const first: TrackingEpisode = {
  season: 1,
  episode: 1,
  airDate: '2026-03-22',
  name: 'Welcome',
  watched: false,
  positionSeconds: 0,
  durationSeconds: 1800,
};
const second = { ...first, episode: 2, airDate: '2026-04-04', name: 'Waiting' };
const fixture = (): TrackingDashboard => ({
  fixtures: [movie, series],
  history: [],
  stats: { movies: 0, episodes: 0, plays: 0 },
  timeZone: 'Europe/Lisbon',
  today: '2026-03-29',
  region: 'PT',
  partial: false,
  plexIntervalHours: 0,
  items: [
    {
      ...series,
      status: 'planned',
      positionSeconds: 0,
      durationSeconds: 0,
      episodes: [first, second],
      nextEpisode: first,
      continueWatching: false,
      providers: [],
      availabilityKnown: false,
      favourite: false,
      inWatchlist: true,
    },
  ],
  calendar: [
    {
      ...series,
      kind: 'episode',
      date: '2026-04-04',
      season: 1,
      episode: 2,
      name: 'Waiting',
    },
  ],
});
let dom: JSDOM;
let root: Root;
let data: TrackingDashboard;
beforeEach(() => {
  vi.clearAllMocks();
  dom = new JSDOM('<!doctype html><body><main></main></body>', {
    url: 'http://localhost/tracking',
  });
  for (const name of [
    'window',
    'document',
    'HTMLElement',
    'HTMLButtonElement',
    'Node',
    'FormData',
  ] as const) {
    vi.stubGlobal(name, dom.window[name]);
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.querySelector('main')!);
  data = fixture();
  vi.mocked(axios.get).mockImplementation(async () => ({ data }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  dom.window.close();
  vi.unstubAllGlobals();
});

const render = () =>
  act(async () => {
    root.render(
      <IntlProvider locale="en">
        <SWRConfig value={{ provider: () => new Map() }}>
          <Tracking />
        </SWRConfig>
      </IntlProvider>
    );
  });
const button = (text: string) =>
  Array.from(document.querySelectorAll('button')).find(
    (element) => element.textContent === text
  );
const click = (text: string) => act(async () => button(text)!.click());

describe('Personal tracking', () => {
  it('uses the existing watchlist for suggestions and distinguishes movies with the same ID as a series', async () => {
    await render();
    expect(button('Add North Star')).toBeUndefined();
    await click('Add The Island');
    expect(axios.post).toHaveBeenCalledWith('/api/v1/watchlist', movie);
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('marks a single episode once and refreshes the next episode without offering bulk completion for future releases', async () => {
    await render();
    expect(document.body.textContent).toContain('Next Episode · S1E1');
    await click('Episodes');
    expect(button('Mark Season Watched')).toBeUndefined();
    const update = button('Mark S1E1 Watched')!;
    data = {
      ...data,
      items: [
        {
          ...data.items[0],
          status: 'watching',
          nextEpisode: second,
          episodes: [{ ...first, watched: true }, second],
        },
      ],
    };
    await act(async () => {
      update.click();
      update.click();
    });
    expect(axios.put).toHaveBeenCalledTimes(1);
    expect(axios.put).toHaveBeenCalledWith('/api/v1/tracking/state', {
      mediaType: 'tv',
      tmdbId: 17,
      season: 1,
      episode: 1,
      status: 'watched',
      requestId: expect.any(String),
    });
    expect(document.body.textContent).toContain('Next Episode · S1E2');
    expect(button('Mark S1E2 Watched')).toBeUndefined();
  });

  it('saves resume seconds for the correct episode and reads Continue Watching from the server', async () => {
    await render();
    await click('Edit Progress');
    const position = document.querySelector<HTMLInputElement>(
      'input[name="position"]'
    )!;
    position.value = '32:01';
    await act(async () => position.form!.requestSubmit());
    expect(axios.put).not.toHaveBeenCalled();
    position.value = '12:03';
    data = {
      ...data,
      items: [
        {
          ...data.items[0],
          continueWatching: true,
          nextEpisode: { ...first, positionSeconds: 723 },
        },
      ],
    };
    await act(async () => position.form!.requestSubmit());
    expect(axios.put).toHaveBeenCalledWith(
      '/api/v1/tracking/state',
      expect.objectContaining({
        season: 1,
        episode: 1,
        positionSeconds: 723,
        durationSeconds: 1800,
      })
    );
    expect(
      document.querySelector('section[aria-label="Continue Watching"]')
        ?.textContent
    ).toContain('Resume at 12:03');
  });

  it('resumes the actual episode while still showing an earlier unwatched one', async () => {
    data.today = '2026-04-09';
    data.items[0].resumeEpisode = { ...second, positionSeconds: 456 };
    await render();
    expect(document.body.textContent).toContain('Next Episode · S1E1');
    expect(document.body.textContent).toContain('Now Watching · S1E2');
    expect(document.body.textContent).toContain('Resume at 7:36');
    await click('Mark S1E2 Watched');
    expect(axios.put).toHaveBeenCalledWith(
      '/api/v1/tracking/state',
      expect.objectContaining({ season: 1, episode: 2 })
    );
  });

  it('labels simulated sync, avoids false unavailability and keeps dates in their own calendar month', async () => {
    vi.mocked(axios.post).mockResolvedValue({
      data: { imported: 2, skipped: 1, fixture: true },
    });
    await render();
    expect(document.body.textContent).toContain(
      'Streaming availability unknown in PT'
    );
    await click('Sync From Plex');
    expect(axios.post).toHaveBeenCalledWith('/api/v1/tracking/plex');
    expect(notify).toHaveBeenCalledWith(
      'Sample sync imported 2 and skipped 1.',
      { appearance: 'success' }
    );
    await click('Personal Calendar');
    expect(document.body.textContent).toContain('S1E2 · Waiting');
    await click('Month');
    expect(document.body.textContent).not.toContain('Waiting');
    await click('Next');
    expect(document.body.textContent).toContain('Waiting');
  });

  it('surfaces sync errors while excluding sample activity from the background schedule', async () => {
    data.plexError = 'Private diagnostic text';
    await render();
    expect(document.body.textContent).toContain('Plex sync failed');
    expect(document.body.textContent).not.toContain('Private diagnostic text');
    await click('Settings');
    const interval = document.querySelector<HTMLSelectElement>(
      'select[name="interval"]'
    )!;
    expect(interval.disabled).toBe(true);
    await click('Save Changes');
    expect(axios.put).toHaveBeenCalledWith('/api/v1/tracking/settings', {
      timeZone: 'Europe/Lisbon',
    });
  });

  it('distinguishes included, rental and purchase offers and refuses unsafe links', async () => {
    data.fixtures = [];
    data.items[0].availabilityKnown = true;
    data.items[0].providers = [
      { name: 'Netflix', kind: 'subscription', subscribed: true },
      { name: 'Prime', kind: 'rent', subscribed: false },
      { name: 'Prime', kind: 'buy', subscribed: false },
    ];
    data.items[0].link = 'javascript:alert(1)';
    await render();
    expect(button('Sync From Plex')).toBeUndefined();
    for (const text of [
      'Included Netflix',
      'Rent Prime',
      'Buy Prime',
      'Availability in PT by JustWatch',
    ]) {
      expect(document.body.textContent).toContain(text);
    }
    const transactions = document.querySelector('details');
    expect(transactions?.open).toBe(false);
    expect(transactions?.textContent).toContain('Rent Prime');
    expect(transactions?.textContent).not.toContain('Netflix');
    expect(document.body.textContent).not.toContain('View on TMDB');
  });
});

it('uses Monday weeks, handles DST and avoids month-end overflow', () => {
  expect(calendarBounds('2026-03-29', 'week', 0)).toEqual({
    start: '2026-03-23',
    end: '2026-03-29',
  });
  expect(calendarBounds('2028-01-31', 'month', 1)).toEqual({
    start: '2028-02-01',
    end: '2028-02-29',
  });
  expect(calendarBounds('2026-12-30', 'week', 0)).toEqual({
    start: '2026-12-28',
    end: '2027-01-03',
  });
});
