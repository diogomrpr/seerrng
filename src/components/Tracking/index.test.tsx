import { InteractionContext } from '@app/context/InteractionContext';
import type * as UserModule from '@app/hooks/useUser';
import type * as HeadlessUI from '@headlessui/react';
import { UserType } from '@server/constants/user';
import type {
  TrackingDashboard,
  TrackingEpisode,
} from '@server/interfaces/api/tracking';
import {
  hasPermission,
  Permission,
  type PermissionCheckOptions,
} from '@server/lib/permissions';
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
vi.mock('next/router', () => ({ useRouter: () => ({}) }));
vi.mock('@app/assets/spinner.svg', () => ({ default: () => null }));
vi.mock('@app/components/Common/CachedImage', () => ({ default: () => null }));
vi.mock('@app/components/Association/AssociationBadge', () => ({
  default: () => null,
}));
vi.mock('@app/components/TitleCard/PosterRatingPopover', () => ({
  default: () => null,
}));
vi.mock('@headlessui/react', async (importOriginal) => ({
  ...(await importOriginal<typeof HeadlessUI>()),
  Transition: ({ children, show }: { children: ReactNode; show: boolean }) =>
    show ? children : null,
}));
const viewer = vi.hoisted(() => ({ permissions: 0, plex: false }));
vi.mock('@app/hooks/useUser', async (importOriginal) => ({
  ...(await importOriginal<typeof UserModule>()),
  useUser: () => ({
    hasPermission: (
      requested: Permission | Permission[],
      options?: PermissionCheckOptions
    ) => hasPermission(requested, viewer.permissions, options),
    user: {
      id: 42,
      userType: viewer.plex ? UserType.PLEX : UserType.LOCAL,
      settings: { cardTextVisibility: { tv: 'hover', movie: 'always' } },
    },
  }),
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
      posterPath: '/poster.jpg',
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
  viewer.permissions = Permission.NONE;
  viewer.plex = false;
  dom = new JSDOM('<!doctype html><body><main></main></body>', {
    url: 'http://localhost/tracking',
  });
  for (const name of [
    'window',
    'self',
    'document',
    'Element',
    'HTMLElement',
    'HTMLButtonElement',
    'Node',
    'FormData',
    'getComputedStyle',
    'MutationObserver',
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

const render = (isTouch = false) =>
  act(async () => {
    root.render(
      <IntlProvider locale="en">
        <SWRConfig value={{ provider: () => new Map() }}>
          <InteractionContext.Provider value={{ isTouch }}>
            <Tracking />
          </InteractionContext.Provider>
        </SWRConfig>
      </IntlProvider>
    );
  });
const button = (name: string) =>
  Array.from(document.querySelectorAll('button')).find(
    (element) =>
      (element.getAttribute('aria-label') ?? element.textContent) === name
  );
const click = (name: string) =>
  act(async () => {
    const action = button(name);
    expect(action, name).toBeDefined();
    action!.click();
  });
const frame = (title: string) =>
  document.querySelector<HTMLElement>(
    `[data-poster-region="frame"][aria-label="${title}"]`
  )!;
const reveal = (title: string) => act(async () => frame(title).click());
const expectNoWrites = () => {
  expect(axios.put).not.toHaveBeenCalled();
  expect(axios.post).not.toHaveBeenCalled();
  expect(axios.delete).not.toHaveBeenCalled();
};
const chooseHistory = (csv: string) =>
  act(async () => {
    const picker = document.querySelector<HTMLInputElement>(
      '#streaming input[type="file"]'
    )!;
    const bytes = new TextEncoder().encode(csv);
    Object.defineProperty(picker, 'files', {
      configurable: true,
      value: [{ size: bytes.length, arrayBuffer: async () => bytes.buffer }],
    });
    picker.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
const expectReadOnlyProgress = () => {
  expect(button('Edit Progress')).toBeUndefined();
  expect(button('Save Progress')).toBeUndefined();
  expect(
    document.querySelector(
      'input[name="position"], input[name="duration"], input[name="occurredAt"], input[type="time"]'
    )
  ).toBeNull();
};

const expectCompletion = (target: object) => {
  expect(axios.put).toHaveBeenCalledTimes(1);
  expect(axios.put).toHaveBeenCalledWith('/api/v1/tracking/state', {
    ...target,
    status: 'watched',
    requestId: expect.any(String),
  });
};

describe('Personal tracking', () => {
  it('reveals actions inside a single poster, keeping playback visible when the poster closes', async () => {
    data.items.push({
      ...data.items[0],
      ...movie,
      episodes: [],
      nextEpisode: undefined,
    });
    await render();
    const mark = 'Mark S1E1 Watched · North Star';
    const poster = frame(series.title);
    const card = poster.closest('article')!;
    expect(poster.tabIndex).toBe(0);
    expect(card.textContent).not.toContain(series.title);
    expect(frame(movie.title).querySelector('a')?.textContent).toBe(
      movie.title
    );
    expect(button('More Options')).toBeUndefined();
    expect(button(mark)).toBeUndefined();
    expect(card.querySelector('button')).toBeNull();
    await act(async () => {
      poster.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })
      );
    });
    const link = poster.querySelector('[data-poster-region="detail-link"]');
    expect(link?.getAttribute('href')).toBe('/tv/17');
    expect(link?.getAttribute('data-poster-has-action')).toBe('false');
    expect(link?.getAttribute('data-poster-detail')).toBe('full');
    const watchlist = poster.querySelectorAll(
      '[data-poster-region="watchlist-slot"] button'
    );
    expect(watchlist).toHaveLength(1);
    expect(
      watchlist[0].closest('[data-poster-region="control-row"]')
    ).not.toBeNull();
    expect(button('More Options')).toBeUndefined();
    expect(
      card.querySelector('[data-poster-region="actions"] button')
    ).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expectNoWrites();
    expect(
      card.querySelector('[data-poster-region="watched-slot"] button')
    ).toBe(button(mark));
    expect(button('Mark Watched · The Island')).toBeUndefined();
    await act(async () => {
      poster.dispatchEvent(
        new dom.window.MouseEvent('mouseout', { bubbles: true })
      );
    });
    expect(button(mark)).toBeUndefined();
    expect(button('More Options')).toBeUndefined();
    expect(card.textContent).toContain('Next Episode · S1E1');
    expect(axios.put).not.toHaveBeenCalled();
  });

  it('uses the first tap on an always-visible title to reveal actions without following the link or changing data', async () => {
    data.items[0] = {
      ...data.items[0],
      ...movie,
      episodes: [],
      nextEpisode: undefined,
    };
    await render(true);
    const link = frame(movie.title).querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/movie/17');
    expect(button('Mark Watched · The Island')).toBeUndefined();
    const tap = new dom.window.MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      link.dispatchEvent(tap);
    });
    expect(tap.defaultPrevented).toBe(true);
    expect(button('Mark Watched · The Island')).toBeDefined();
    expect(button('More Options')).toBeUndefined();
    expect(link.getAttribute('href')).toBe('/movie/17');
    expectNoWrites();
  });

  it('uses the existing watchlist for suggestions and distinguishes movies with the same ID as a series', async () => {
    await render();
    expect(
      document.querySelector('section[aria-label="Continue Watching"]')
    ).toBeNull();
    expect(button('Add The Island')).toBeUndefined();
    await click('Settings');
    expect(button('Add North Star')).toBeUndefined();
    await click('Add The Island');
    expect(axios.post).toHaveBeenCalledWith('/api/v1/watchlist', movie);
    expect(axios.put).not.toHaveBeenCalled();
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('keeps quick completion and normal title navigation alongside permitted requests', async () => {
    viewer.permissions = Permission.REQUEST_TV;
    await render();
    await reveal(series.title);
    const poster = frame(series.title);
    expect(
      poster
        .querySelector('[data-poster-region="detail-link"]')
        ?.getAttribute('href')
    ).toBe('/tv/17');
    expect(poster.querySelector('[data-poster-region="actions"] button')).toBe(
      button('Request')
    );
    expect(
      poster.querySelector('[data-poster-region="watched-slot"] button')
    ).toBe(button('Mark S1E1 Watched · North Star'));
    expect(button('Remove North Star from your Watchlist.')).toBeDefined();
    expectNoWrites();
  });

  it('uses the standard watchlist toggle and reloads membership without changing watch history', async () => {
    vi.mocked(axios.delete).mockResolvedValueOnce({ status: 204 });
    vi.mocked(axios.post).mockResolvedValueOnce({ data: { id: 21 } });
    await render();
    await reveal(series.title);
    data = { ...data, items: [{ ...data.items[0], inWatchlist: false }] };
    await click('Remove North Star from your Watchlist.');
    expect(axios.delete).toHaveBeenCalledWith(
      '/api/v1/watchlist/17?mediaType=tv'
    );
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(
      document.querySelector('section[aria-label="Other Tracked Titles"]')
    ).not.toBeNull();
    await reveal(series.title);
    data = fixture();
    await click('Add North Star to your Watchlist.');
    expect(axios.post).toHaveBeenCalledWith('/api/v1/watchlist', series);
    expect(axios.get).toHaveBeenCalledTimes(3);
    expect(
      document.querySelector('section[aria-label="Watchlist"]')
    ).not.toBeNull();
    expect(axios.put).not.toHaveBeenCalled();
  });

  it('preserves the shared Plex account restriction on the local watchlist toggle', async () => {
    viewer.plex = true;
    await render();
    await reveal(series.title);
    expect(
      frame(series.title).querySelector('[data-poster-region="watchlist-slot"]')
    ).toBeNull();
    expect(button('Mark S1E1 Watched · North Star')).toBeDefined();
    expectNoWrites();
  });

  it('marks a single episode once and refreshes the next episode without offering completion for future releases', async () => {
    await render();
    expect(document.body.textContent).toContain('Next Episode · S1E1');
    await reveal(series.title);
    const update = button('Mark S1E1 Watched · North Star')!;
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
    expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 1, episode: 1 });
    expect(document.body.textContent).toContain('Next Episode · S1E2');
    expect(button('Mark S1E2 Watched · North Star')).toBeUndefined();
  });

  it('uses the reported percentage in Continue Watching when time is unknown', async () => {
    const current = { ...first, progressPercent: 42, durationSeconds: 0 };
    data.items[0] = {
      ...data.items[0],
      status: 'watching',
      continueWatching: true,
      episodes: [current, second],
      nextEpisode: current,
      resumeEpisode: current,
    };
    await render();
    const slider = document.querySelector('[data-testid="media-slider"]')!;
    expect(slider.textContent).toContain('Resume at 42%');
    expect(
      slider.querySelector<HTMLElement>('.app-progress-fill')?.style.width
    ).toBe('42%');
    expectReadOnlyProgress();
    expectNoWrites();
  });

  it('displays imported progress in Continue Watching without manual time entry', async () => {
    const current = { ...first, positionSeconds: 723 };
    data.items[0] = {
      ...data.items[0],
      status: 'watching',
      continueWatching: true,
      episodes: [current, second],
      nextEpisode: current,
      resumeEpisode: current,
    };
    await render();
    const slider = document.querySelector('[data-testid="media-slider"]');
    expect(slider?.textContent).toContain('Continue Watching');
    expect(slider?.textContent).toContain('Resume at 12:03');
    expectReadOnlyProgress();
    await reveal(series.title);
    expectNoWrites();
    await click('Mark S1E1 Watched · North Star');
    expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 1, episode: 1 });
  });

  it('marks a movie watched without copying the server resume point into the request', async () => {
    data.items[0] = {
      ...data.items[0],
      ...movie,
      episodes: [],
      nextEpisode: undefined,
      status: 'watching',
      continueWatching: true,
      positionSeconds: 810,
      durationSeconds: 6000,
    };
    await render();
    expect(document.body.textContent).toContain('Resume at 13:30');
    expect(document.querySelector('select[name="season"]')).toBeNull();
    expectReadOnlyProgress();
    await reveal(movie.title);
    await click('Mark Watched · The Island');
    expectCompletion({ mediaType: 'movie', tmdbId: 17 });
  });

  it('resumes the actual episode while still showing an earlier unwatched one', async () => {
    data.today = '2026-04-09';
    data.items[0].resumeEpisode = { ...second, positionSeconds: 456 };
    await render();
    expect(document.body.textContent).toContain('Next Episode · S1E1');
    expect(document.body.textContent).toContain('Now Watching · S1E2');
    expect(document.body.textContent).toContain('Resume at 7:36');
    await reveal(series.title);
    await click('Mark S1E2 Watched · North Star');
    expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 1, episode: 2 });
  });

  it('retains the last confirmed resume point and refreshes once after a failed completion', async () => {
    data.items[0].resumeEpisode = { ...first, positionSeconds: 451 };
    vi.mocked(axios.put).mockRejectedValueOnce(new Error('offline'));
    await render();
    await reveal(series.title);
    await click('Mark S1E1 Watched · North Star');
    expect(notify).toHaveBeenCalledWith(expect.any(String), {
      appearance: 'error',
    });
    expect(axios.put).toHaveBeenCalledTimes(1);
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain('Resume at 7:31');
    expect(button('Mark S1E1 Watched · North Star')?.matches(':disabled')).toBe(
      false
    );
  });

  it('labels simulated sync and keeps dates in their own calendar month', async () => {
    vi.mocked(axios.post).mockResolvedValue({
      data: { imported: 2, skipped: 1, fixture: true },
    });
    await render();
    expect(button('Sync From Plex')).toBeUndefined();
    await click('Settings');
    expect(document.body.textContent).toContain(
      'Plex sync uses sample activity'
    );
    await click('Sync From Plex');
    expect(axios.post).toHaveBeenCalledWith('/api/v1/tracking/plex');
    expect(axios.put).not.toHaveBeenCalled();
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
    await click('Settings');
    expect(document.body.textContent).toContain('Plex sync failed');
    expect(document.body.textContent).not.toContain('Private diagnostic text');
    const interval = document.querySelector<HTMLSelectElement>(
      'select[name="interval"]'
    )!;
    expect(interval.disabled).toBe(true);
    await click('Save Changes');
    expect(axios.put).toHaveBeenCalledWith('/api/v1/tracking/settings', {
      timeZone: 'Europe/Lisbon',
    });
  });

  it('previews a Prime export in the viewer time zone, never posting private columns', async () => {
    data.timeZone = 'Europe/Lisbon';
    await render();
    await click('Recent History');
    await click('Import History');
    await chooseHistory(
      'Title,Playback Start Datetime (UTC),Device\nDawn,2025-07-14 23:30:00,Private device'
    );
    expect(document.body.textContent).not.toContain('Dawn');
    await click('Only My History');
    expect(document.querySelector('#streaming time')?.textContent).toContain(
      'Jul 15, 2025'
    );
    expect(document.body.textContent).not.toContain('Private device');
    expectNoWrites();
    vi.mocked(axios.post).mockResolvedValueOnce({
      data: { recorded: 1, unchanged: 0, unmatched: 0, conflicts: 0 },
    });
    await click('Import 1 Entry');
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(axios.post).toHaveBeenCalledWith(
      '/api/v1/tracking/import',
      {
        provider: 'prime',
        records: [
          {
            media: { mediaType: 'movie', title: 'Dawn' },
            observedAt: '2025-07-14T23:30:00.000Z',
            observedOn: '2025-07-14',
          },
        ],
      },
      expect.objectContaining({ headers: { 'X-Tracking-User-Id': '42' } })
    );
    expect(document.body.textContent).toContain('1 added');
    expect(document.body.textContent).not.toContain('Dawn');
    await click('View History');
    expect(button('Import History')).toBeDefined();
  });

  it('discards the preview on provider change and requires confirmation for profile-free HBO files', async () => {
    dom.window.location.hash = '#streaming';
    await render();
    await chooseHistory('Title,Date Watched\nDawn,2025-03-01');
    await click('Only My History');
    expect(button('Import 1 Entry')).toBeDefined();
    await click('HBO Max');
    expect(button('Import 1 Entry')).toBeUndefined();
    await chooseHistory('Title,Date,Season,Episode\nNorth Star,01/10/2025,2,7');
    expect(button('Import 1 Entry')).toBeUndefined();
    await click('Only My History');
    expect(document.querySelector('#streaming')?.textContent).toContain('S2E7');
    await click('Cancel');
    expect(button('Import 1 Entry')).toBeUndefined();
    await chooseHistory('Malformed');
    expect(document.body.textContent).toContain('Check the File');
    expectNoWrites();
  });

  it('links history and calendar entries to their corresponding movie and TV pages', async () => {
    data.history = [
      { ...movie, occurredAt: '2026-03-28T20:30:00Z', source: 'manual' },
      {
        ...series,
        season: 1,
        episode: 1,
        occurredAt: '2026-03-28T19:00:00Z',
        source: 'plex',
      },
    ];
    await render();
    await click('Recent History');
    const destinations = () =>
      Array.from(document.querySelectorAll('li h3 a'), (link) =>
        link.getAttribute('href')
      );
    expect(destinations()).toEqual(['/movie/17', '/tv/17']);
    await click('Personal Calendar');
    expect(destinations()).toEqual(['/tv/17']);
    expectNoWrites();
  });

  it('separates date-only provider activity from completed plays across time zones', async () => {
    data.timeZone = 'America/Los_Angeles';
    data.history = [
      { ...movie, occurredAt: '2026-03-28T20:30:00Z', source: 'apple' },
    ];
    data.activity = [
      {
        ...series,
        season: 2,
        episode: 3,
        observedOn: '2026-03-28',
        source: 'disney',
      },
      { ...movie, observedOn: '2026-03-27', source: 'prime' },
    ];
    await render();
    await click('Recent History');
    const [history, activity] = document.querySelectorAll('ol');
    expect(history.textContent).toContain('Apple TV+');
    expect(history.textContent).not.toContain('Plex');
    expect(activity.previousElementSibling?.textContent).toContain(
      'Completion unknown'
    );
    expect(activity.textContent).toContain('S2E3 · Mar 28, 2026 · Disney+');
    expect(activity.textContent).toContain('Mar 27, 2026 · Prime Video');
    expect(activity.querySelector('a')?.getAttribute('href')).toBe('/tv/17');
    expectNoWrites();
  });

  it('distinguishes provider sessions on the same day using their local start times', async () => {
    data.timeZone = 'America/Los_Angeles';
    const starts = ['2026-03-19T13:15:00Z', '2026-03-19T11:30:00Z'];
    data.activity = starts.map((observedAt) => ({
      ...movie,
      observedOn: '2026-03-19',
      observedAt,
      source: 'netflix',
    }));
    await render();
    await click('Recent History');
    const times = Array.from(document.querySelectorAll('time'));
    expect(times.map((time) => time.dateTime)).toEqual(starts);
    expect(times[0].textContent).toContain('6:15');
    expect(times[1].textContent).toContain('4:30');
    expectNoWrites();
  });

  it('offers a Plex account link when no sample or linked account is available', async () => {
    data.fixtures = [];
    await render();
    await click('Settings');
    expect(button('Sync From Plex')).toBeUndefined();
    expect(
      document.querySelector('a[href="/profile/settings/linked-accounts"]')
    ).not.toBeNull();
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
