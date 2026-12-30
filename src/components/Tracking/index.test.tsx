import { InteractionContext } from '@app/context/InteractionContext';
import type * as UserModule from '@app/hooks/useUser';
import type * as HeadlessUI from '@headlessui/react';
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
vi.mock('next/router', () => ({ useRouter: () => ({}) }));
const theme = vi.hoisted(() => ({ upstream: true }));
vi.mock('@app/hooks/useUpstreamTheme', () => ({
  default: () => theme.upstream,
}));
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
vi.mock('@app/components/Common/Modal', () => ({
  default: ({
    title,
    children,
    okText,
    onOk,
    okDisabled,
    cancelText,
    onCancel,
  }: {
    title: string;
    children: ReactNode;
    okText: string;
    onOk: () => void;
    okDisabled: boolean;
    cancelText: string;
    onCancel: () => void;
  }) => (
    <div role="dialog" aria-label={title}>
      {children}
      <footer>
        <button type="button" onClick={onOk} disabled={okDisabled}>
          {okText}
        </button>
        <button type="button" onClick={onCancel}>
          {cancelText}
        </button>
      </footer>
    </div>
  ),
}));
vi.mock('@app/hooks/useUser', async (importOriginal) => ({
  ...(await importOriginal<typeof UserModule>()),
  useUser: () => ({
    hasPermission: () => false,
    user: {
      id: 42,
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
  theme.upstream = true;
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

const render = (isTouch = false, fallback: Record<string, unknown> = {}) =>
  act(async () => {
    root.render(
      <IntlProvider locale="en">
        <SWRConfig value={{ provider: () => new Map(), fallback }}>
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
const openOptions = async (title: string = series.title) => {
  await reveal(title);
  await click('More Options');
};
const seasonToggle = (season: number) =>
  Array.from(
    document.querySelectorAll<HTMLButtonElement>('.upstream-season-toggle')
  ).find(
    (toggle) => toggle.firstElementChild?.textContent === `Season ${season}`
  )!;
const openSeason = async (season = 1) => {
  if (!theme.upstream) {
    await click(`Expand Season ${String(season).padStart(2, '0')}`);
    return;
  }
  const toggle = seasonToggle(season);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await act(async () => toggle.click());
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
};
const expectNoWrites = () => {
  expect(axios.put).not.toHaveBeenCalled();
  expect(axios.post).not.toHaveBeenCalled();
  expect(axios.delete).not.toHaveBeenCalled();
};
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
    expect(link?.getAttribute('data-poster-has-action')).toBe('true');
    expect(link?.getAttribute('data-poster-detail')).toBe('compact');
    const watchlist = poster.querySelectorAll(
      '[data-poster-region="watchlist-slot"] button'
    );
    expect(watchlist).toHaveLength(1);
    expect(
      watchlist[0].closest('[data-poster-region="control-row"]')
    ).not.toBeNull();
    expect(button('More Options')?.getAttribute('aria-haspopup')).toBe(
      'dialog'
    );
    expectNoWrites();
    expect(card.querySelector('[data-poster-region="actions"] button')).toBe(
      button('More Options')
    );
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
    expect(button('More Options')).toBeDefined();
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

  it('updates membership from More Options without changing watch history', async () => {
    await render();
    await openOptions();
    expect(
      document.querySelector('[role="dialog"]')?.getAttribute('aria-label')
    ).toBe(series.title);
    expect(button('Remove From Watchlist')?.closest('footer')).toBe(
      button('Close')?.closest('footer')
    );
    data = { ...data, items: [{ ...data.items[0], inWatchlist: false }] };
    await click('Remove From Watchlist');
    expect(axios.delete).toHaveBeenCalledWith(
      '/api/v1/watchlist/17?mediaType=tv'
    );
    await click('Add to Watchlist');
    expect(axios.post).toHaveBeenCalledWith('/api/v1/watchlist', series);
    expect(axios.put).not.toHaveBeenCalled();
  });

  it('marks a single episode once and refreshes the next episode without offering bulk completion for future releases', async () => {
    await render();
    expect(document.body.textContent).toContain('Next Episode · S1E1');
    await openOptions();
    expect(document.querySelector('select[name="season"]')).toBeNull();
    await openSeason();
    expect(button('Mark Season Watched · Season 1')).toBeUndefined();
    expect(button('Mark Watched · North Star · S1E2')).toBeUndefined();
    await click('Close');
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

  it('displays imported progress in Continue Watching and the episode dialog without manual time entry', async () => {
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
    await openOptions();
    await openSeason();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      'Resume at 12:03'
    );
    expectReadOnlyProgress();
    expect(axios.put).not.toHaveBeenCalled();
    await click('Mark Watched · North Star · S1E1');
    expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 1, episode: 1 });
  });

  it('expands seasons independently and hides bulk completion for a partially aired season', async () => {
    data.items[0].episodes = [
      first,
      { ...first, season: 2 },
      { ...second, season: 2 },
    ];
    await render();
    await openOptions();
    expect(document.querySelectorAll('.upstream-season-toggle')).toHaveLength(
      2
    );
    expect(document.querySelector('.upstream-season-episode')).toBeNull();
    await openSeason();
    expect(button('Mark Season Watched · Season 1')).toBeDefined();
    await openSeason(2);
    expect(seasonToggle(1).getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('.upstream-season-episode')).toHaveLength(
      3
    );
    await act(async () => {
      seasonToggle(1).dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })
      );
    });
    expect(seasonToggle(1).getAttribute('aria-expanded')).toBe('false');
    expect(seasonToggle(2).getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('.upstream-season-episode')).toHaveLength(
      2
    );
    const titles = Array.from(
      document.querySelectorAll('.upstream-season-episode-title'),
      (row) => row.textContent
    );
    expect(titles).toEqual(
      expect.arrayContaining([
        expect.stringContaining(first.name),
        expect.stringContaining(second.name),
      ])
    );
    expect(button('Mark Season Watched · Season 2')).toBeUndefined();
    expect(button('Mark Watched · North Star · S2E2')).toBeUndefined();
    expectNoWrites();
    await click('Mark Watched · North Star · S2E1');
    expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 2, episode: 1 });
  });

  it('only enriches matching episodes, falling back to tracking titles, dates and actions for other rows', async () => {
    const episode = {
      showId: series.tmdbId,
      seasonNumber: 1,
      episodeNumber: 1,
      name: 'External title',
      airDate: '2099-12-31',
      overview: 'A new beginning',
      stillPath: '/episode.jpg',
    };
    await render(false, {
      '/api/v1/tv/17/season/1': {
        episodes: [
          episode,
          { ...episode, showId: 18, episodeNumber: 2, overview: 'Wrong show' },
          {
            ...episode,
            seasonNumber: 2,
            episodeNumber: 2,
            overview: 'Wrong season',
          },
          { ...episode, episodeNumber: 3, overview: 'Extra episode' },
        ],
      },
    });
    await openOptions();
    await openSeason();
    const panel = document.querySelector('.upstream-season-panel')!;
    expect(panel.querySelectorAll('.upstream-season-episode')).toHaveLength(2);
    expect(
      panel.querySelectorAll('.upstream-season-episode-image')
    ).toHaveLength(1);
    expect(panel.textContent).toContain(first.name);
    expect(panel.textContent).toContain(second.name);
    expect(panel.textContent).toContain(episode.overview);
    expect(panel.textContent).not.toMatch(
      /External title|Wrong show|Wrong season|Extra episode/
    );
    expect(button('Mark Watched · North Star · S1E1')).toBeDefined();
    expect(button('Mark Watched · North Star · S1E2')).toBeUndefined();
    expectNoWrites();
  });

  it('expands and collapses the tracking tree without offering library selection or saving changes', async () => {
    theme.upstream = false;
    data.items[0].episodes = [first, { ...first, season: 2 }];
    await render();
    await openOptions();
    const tree = document.querySelector('.selection-tree')!;
    expect(tree).not.toBeNull();
    expect(button('Clear Selection')).toBeUndefined();
    const expectAllExpanded = (expanded: boolean) => {
      for (const season of ['01', '02']) {
        const label = `${expanded ? 'Collapse' : 'Expand'} Season ${season}`;
        expect(button(label)?.getAttribute('aria-expanded')).toBe(
          String(expanded)
        );
      }
    };
    expectAllExpanded(false);
    await click('Expand All');
    expectAllExpanded(true);
    expect(
      tree.querySelector(
        '[data-tree-part="availability"], [aria-label="Availability"]'
      )
    ).toBeNull();
    await click('Collapse All');
    expectAllExpanded(false);
    expect(axios.get).toHaveBeenCalledTimes(1);
    expectNoWrites();
  });

  describe.each([
    { layout: 'season disclosures', upstream: true },
    { layout: 'episode tree', upstream: false },
  ])('$layout', ({ upstream }) => {
    beforeEach(() => {
      theme.upstream = upstream;
    });

    it('does not offer completion for an undated episode or its entire season', async () => {
      data.items[0].episodes = [first, { ...second, airDate: undefined }];
      await render();
      await openOptions();
      await openSeason();
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
        second.name
      );
      expect(button('Mark Watched · North Star · S1E1')).toBeDefined();
      expect(button('Mark Watched · North Star · S1E2')).toBeUndefined();
      expect(button('Mark Season Watched · Season 1')).toBeUndefined();
      expectNoWrites();
    });

    it('shows a resume point and blocks bulk completion when an episode is missing', async () => {
      data.items[0].episodes = [
        { ...first, positionSeconds: 723 },
        { ...first, episode: 3, airDate: data.today },
      ];
      await render();
      await openOptions();
      await openSeason();
      const dialog = document.querySelector('[role="dialog"]')!;
      expect(dialog.textContent).toContain('12:03');
      expect(button('Mark Season Watched · Season 1')).toBeUndefined();
      expectReadOnlyProgress();
      expectNoWrites();
      await click('Mark Watched · North Star · S1E3');
      expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 1, episode: 3 });
    });

    it('updates the visible episode after a confirmed write while keeping its season open', async () => {
      await render();
      await openOptions();
      await openSeason();
      const count = () =>
        document.querySelector(
          upstream
            ? '.upstream-season-count [aria-label]'
            : '[data-tree-part="count"]'
        );
      expect(count()?.textContent).toBe(upstream ? '0/2' : '00/02');
      expect(count()?.getAttribute('aria-label')).toBe(
        '0 of 2 episodes watched'
      );
      data = {
        ...data,
        items: [
          {
            ...data.items[0],
            nextEpisode: second,
            episodes: [{ ...first, watched: true }, second],
          },
        ],
      };
      await click('Mark Watched · North Star · S1E1');
      expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 1, episode: 1 });
      expect(button('Mark Watched · North Star · S1E1')).toBeUndefined();
      expect(button('Mark Unwatched · North Star · S1E1')).toBeDefined();
      expect(button('Log Rewatch · North Star · S1E1')).toBeDefined();
      expect(count()?.textContent).toBe(upstream ? '1/2' : '01/02');
      expect(count()?.getAttribute('aria-label')).toBe(
        '1 of 2 episodes watched'
      );
    });

    it('completes an aired season in one request without episode coordinates or playback fields', async () => {
      data.today = '2026-04-09';
      await render();
      await openOptions();
      await openSeason();
      await click('Mark Season Watched · Season 1');
      expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 1 });
    });

    it('keeps rewatch and undo available on completed episodes without prompting for times', async () => {
      data.items[0].episodes = [{ ...first, watched: true }, second];
      data.items[0].nextEpisode = undefined;
      await render();
      await openOptions();
      await openSeason();
      expectReadOnlyProgress();
      await click('Log Rewatch · North Star · S1E1');
      const target = { mediaType: 'tv', tmdbId: 17, season: 1, episode: 1 };
      expectCompletion({ ...target, rewatch: true });
      await click('Mark Unwatched · North Star · S1E1');
      expect(axios.put).toHaveBeenLastCalledWith('/api/v1/tracking/state', {
        ...target,
        status: 'planned',
        requestId: expect.any(String),
      });
    });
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
    await openOptions(movie.title);
    expect(
      document.querySelector('.upstream-season-toggle, .selection-tree')
    ).toBeNull();
    expectReadOnlyProgress();
    await click('Close');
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

  it('labels simulated sync, avoids false unavailability and keeps dates in their own calendar month', async () => {
    vi.mocked(axios.post).mockResolvedValue({
      data: { imported: 2, skipped: 1, fixture: true },
    });
    await render();
    await openOptions();
    expect(document.body.textContent).toContain(
      'Streaming availability unknown in PT'
    );
    await click('Close');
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
    await openOptions();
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
    await click('Close');
    await click('Settings');
    expect(button('Sync From Plex')).toBeUndefined();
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
