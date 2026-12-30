import UpstreamSeasons from '@app/components/MediaDetails/UpstreamSeasons';
import PersiusMovieDetail from '@app/components/Persius/MovieDetail';
import type * as UserModule from '@app/hooks/useUser';
import type * as HeadlessUI from '@headlessui/react';
import type {
  TrackingDashboard,
  TrackingEpisode,
} from '@server/interfaces/api/tracking';
import type { MovieDetails } from '@server/models/Movie';
import axios from 'axios';
import { JSDOM } from 'jsdom';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { IntlProvider } from 'react-intl';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PersonalEpisodes,
  PersonalRating,
  TitleActions,
  TrackingNotice,
  ViewingActivity,
} from './TitleTracking';
import useTitleTracking from './useTitleTracking';

vi.mock('axios', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
const theme = vi.hoisted(() => ({ upstream: true }));
vi.mock('@app/hooks/useUpstreamTheme', () => ({
  default: () => theme.upstream,
}));
vi.mock('@app/components/Common/CachedImage', () => ({ default: () => null }));
vi.mock('@headlessui/react', async (importOriginal) => ({
  ...(await importOriginal<typeof HeadlessUI>()),
  Transition: ({ children, show }: { children: ReactNode; show: boolean }) =>
    show ? children : null,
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
const response = () => ({
  ...data,
  item: data.items[0],
  plays: data.history.length,
});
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
  vi.mocked(axios.get).mockImplementation(async () => ({ data: response() }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  dom.window.close();
  vi.unstubAllGlobals();
});

function Detail({ active = true }: { active?: boolean }) {
  const { mediaType, tmdbId } = data.items[0];
  const tracking = useTitleTracking(mediaType, active ? tmdbId : undefined);
  if (!theme.upstream && mediaType === 'movie') {
    const film: Partial<MovieDetails> = {
      id: tmdbId,
      title: data.items[0].title,
      genres: [],
      credits: { crew: [], cast: [] },
    };
    return (
      <PersiusMovieDetail
        data={film as MovieDetails}
        tracking={tracking}
        requestAction={<button type="button">Request</button>}
        accessOptions={
          <details>
            <summary>Ways to watch</summary>
          </details>
        }
      />
    );
  }
  const title = tracking.data?.item;
  const seasons = Array.from(
    new Set(data.items[0].episodes.map((e) => e.season)),
    (seasonNumber) => ({
      seasonNumber,
      name: 'Season ' + seasonNumber,
      episodeCount: data.items[0].episodes.filter(
        (e) => e.season === seasonNumber
      ).length,
      id: seasonNumber,
      airDate: '',
      overview: '',
    })
  );
  return (
    <>
      <ViewingActivity tracking={tracking} />
      <TitleActions tracking={tracking} />
      <PersonalRating tracking={tracking} />
      <TrackingNotice tracking={tracking} />
      {!theme.upstream && <PersonalEpisodes tracking={tracking} />}
      {theme.upstream && mediaType === 'tv' && (
        <UpstreamSeasons
          tvId={tmdbId}
          seasons={seasons}
          tracking={
            title &&
            tracking.data && {
              item: title,
              today: tracking.data.today,
              save: tracking.save,
              partial: tracking.data.partial,
              disabled: tracking.disabled,
            }
          }
        />
      )}
    </>
  );
}
const render = (inactive = false, fallback: Record<string, unknown> = {}) =>
  act(async () => {
    root.render(
      <IntlProvider locale="en">
        <SWRConfig value={{ provider: () => new Map(), fallback }}>
          <Detail active={!inactive} />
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

describe('Title page tracking', () => {
  it('expands seasons independently and hides bulk completion for a partially aired season', async () => {
    data.items[0].episodes = [
      first,
      { ...first, season: 2 },
      { ...second, season: 2 },
    ];
    await render();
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
      await openSeason();
      expect(document.querySelector('main')?.textContent).toContain(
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
      await openSeason();
      const page = document.querySelector('main')!;
      expect(page.textContent).toContain('12:03');
      expect(button('Mark Season Watched · Season 1')).toBeUndefined();
      expectReadOnlyProgress();
      expectNoWrites();
      await click('Mark Watched · North Star · S1E3');
      expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 1, episode: 3 });
    });

    it('updates the visible episode after a confirmed write while keeping its season open', async () => {
      await render();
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
      await openSeason();
      await click('Mark Season Watched · Season 1');
      expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 1 });
    });

    it('keeps rewatch and undo available on completed episodes without prompting for times', async () => {
      data.items[0].episodes = [{ ...first, watched: true }, second];
      data.items[0].nextEpisode = undefined;
      await render();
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

  it('shows the next episode once with an adjacent completion action', async () => {
    await render();
    expect(document.body.textContent?.match(/S1E1/g)).toHaveLength(1);
    expect(document.body.textContent).toContain('Next Episode · S1E1');
    expect(document.body.textContent).not.toContain('My Tracking');
    await click('Mark S1E1 Watched · North Star');
    expectCompletion({ mediaType: 'tv', tmdbId: 17, season: 1, episode: 1 });
  });

  it('shows a movie percentage without inventing a resume time', async () => {
    data.items[0] = {
      ...data.items[0],
      ...movie,
      episodes: [],
      nextEpisode: undefined,
      status: 'watching',
      progressPercent: 38,
    };
    await render();
    expect(document.body.textContent).toContain('Resume at 38%');
    expect(document.body.textContent).not.toContain('0:00');
    expect(
      document.querySelector<HTMLElement>('.app-progress-fill')?.style.width
    ).toBe('38%');
    expectReadOnlyProgress();
    expectNoWrites();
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
    expect(
      document.querySelector('.upstream-season-toggle, .selection-tree')
    ).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click('Mark Watched · The Island');
    expectCompletion({ mediaType: 'movie', tmdbId: 17 });
  });

  it('keeps Persius movie offers and watched actions together below the backdrop', async () => {
    theme.upstream = false;
    data.items[0] = {
      ...data.items[0],
      ...movie,
      episodes: [],
      nextEpisode: undefined,
    };
    await render();
    const playback = document.querySelector('.persius-detail-playback');
    expect(playback?.textContent).toContain('Ways to watch');
    expect(playback?.contains(button('Mark Watched · The Island')!)).toBe(true);
    expect(document.querySelectorAll('select[name="rating"]')).toHaveLength(1);
    expect(document.body.textContent).not.toContain('My Tracking');
    expectNoWrites();
  });

  it('allows rating and favouriting a movie directly without a watchlist action', async () => {
    const item = {
      ...data.items[0],
      ...movie,
      episodes: [],
      nextEpisode: undefined,
      inWatchlist: false,
    };
    data.items = [item];
    await render();
    expect(axios.get).toHaveBeenCalledWith('/api/v1/tracking/movie/17');
    expect(document.body.textContent).not.toContain('Planned');
    expect(document.body.textContent).not.toContain('My Tracking');
    expectNoWrites();
    data.items[0] = { ...item, favourite: true };
    await click('Favourite');
    expect(axios.put).toHaveBeenCalledWith('/api/v1/tracking/state', {
      mediaType: 'movie',
      tmdbId: 17,
      favourite: true,
      requestId: expect.any(String),
    });
    expect(button('Favourite')?.getAttribute('aria-pressed')).toBe('true');
    const select = document.querySelector<HTMLSelectElement>(
      'select[name="rating"]'
    )!;
    data.items[0] = { ...item, favourite: true, rating: 9 };
    await act(async () => {
      select.value = '9';
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    expect(axios.put).toHaveBeenLastCalledWith('/api/v1/tracking/state', {
      mediaType: 'movie',
      tmdbId: 17,
      rating: 9,
      requestId: expect.any(String),
    });
    expect(select.value).toBe('9');
    expect(axios.post).not.toHaveBeenCalled();
    expect(axios.delete).not.toHaveBeenCalled();
  });

  it('shows the streaming provider on the title’s completed plays', async () => {
    data.history = [
      {
        ...series,
        season: 1,
        episode: 1,
        occurredAt: '2026-03-28T19:00:00Z',
        source: 'netflix',
      },
    ];
    await render();
    expect(
      document.querySelector('time')?.parentElement?.textContent
    ).toContain('Netflix');
    expectNoWrites();
  });

  it('shows local watch dates and rewatch history, allowing a single rewatch per click', async () => {
    data.items[0] = {
      ...data.items[0],
      ...movie,
      episodes: [],
      nextEpisode: undefined,
      status: 'watched',
    };
    data.history = ['2026-07-01T23:15:00Z', '2026-06-08T12:15:00Z'].map(
      (occurredAt) => ({ ...movie, occurredAt, source: 'manual' })
    );
    await render();
    expect(document.body.textContent).toContain('Last Watched · Jul 2, 2026');
    expect(document.body.textContent).toContain('2 plays');
    expect(document.querySelectorAll('time')).toHaveLength(2);
    expect(document.querySelector('time')?.textContent).not.toContain(':');
    await act(async () => {
      const b = button('Log Rewatch')!;
      b.click();
      b.click();
    });
    expectCompletion({ mediaType: 'movie', tmdbId: 17, rewatch: true });
    await click('Mark Unwatched · The Island');
    expect(axios.put).toHaveBeenLastCalledWith('/api/v1/tracking/state', {
      mediaType: 'movie',
      tmdbId: 17,
      status: 'planned',
      requestId: expect.any(String),
    });
  });

  it('leaves the series page usable if tracking cannot load and retries with a read', async () => {
    vi.mocked(axios.get).mockRejectedValueOnce(new Error('offline'));
    await render();
    expect(document.body.textContent).toContain('Couldn’t Load Tracking');
    expect(seasonToggle(1)).toBeDefined();
    expect(button('Favourite')).toBeUndefined();
    await click('Retry');
    expect(button('Favourite')).toBeDefined();
    expectNoWrites();
  });

  it('keeps the previous state and refreshes after a failed write without replaying it', async () => {
    await render();
    vi.mocked(axios.put).mockRejectedValueOnce(new Error('offline'));
    await click('Favourite');
    expect(notify).toHaveBeenCalledOnce();
    expect(axios.put).toHaveBeenCalledOnce();
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(button('Favourite')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('does not load or edit personal tracking for inactive and embedded views', async () => {
    await render(true);
    expect(axios.get).not.toHaveBeenCalled();
    expect(button('Favourite')).toBeUndefined();
    expect(seasonToggle(1)).toBeDefined();
    expectNoWrites();
  });
});
