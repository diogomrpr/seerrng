import type { TitleTracker } from '@app/components/Tracking/useTitleTracking';
import { SettingsContext } from '@app/context/SettingsContext';
import type * as UserModule from '@app/hooks/useUser';
import { OtherUserAvailabilityMode } from '@server/constants/availability';
import { MediaStatus } from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { PublicSettingsResponse } from '@server/interfaces/api/settingsInterfaces';
import type { MovieDetails } from '@server/models/Movie';
import { JSDOM } from 'jsdom';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { IntlProvider } from 'react-intl';
import { beforeEach, expect, it, vi } from 'vitest';
import UpstreamVideoDetails from './UpstreamVideoDetails';
vi.mock('@app/hooks/useUser', async (importOriginal) => ({
  ...(await importOriginal<typeof UserModule>()),
  useUser: () => ({ user: { id: 1 }, hasPermission: () => true }),
}));
vi.mock('@app/assets/services/letterboxd.svg', () => ({
  default: () => <svg />,
}));
vi.mock('@app/assets/services/tmdb.svg', () => ({ default: () => <svg /> }));
vi.mock('@app/components/Common/CachedImage', () => ({
  default: () => <img alt="" />,
}));
vi.mock('@app/components/Common/Tooltip', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
beforeEach(() => vi.stubGlobal('React', React));
const render = (
  mode = OtherUserAvailabilityMode.SHOW,
  tracking?: TitleTracker
) =>
  renderToStaticMarkup(
    <IntlProvider locale="en">
      <SettingsContext.Provider
        value={{
          currentSettings: {
            otherUsersAvailability: mode,
            movie4kEnabled: true,
          } as PublicSettingsResponse,
        }}
      >
        <UpstreamVideoDetails
          tracking={tracking}
          data={
            {
              id: 550,
              title: 'Fixture title',
              status: 'Released',
              releaseDate: '1999-10-15',
              runtime: 139,
              overview: 'Visible synopsis',
              originalLanguage: 'en',
              externalIds: {},
              genres: [{ id: 18, name: 'Drama' }],
              productionCompanies: [],
              productionCountries: [],
              keywords: [],
              spokenLanguages: [],
              watchProviders: [
                { iso_3166_1: 'PT', flatrate: [{ id: 8, name: 'Netflix' }] },
              ],
              credits: { cast: [], crew: [] },
              mediaInfo: {
                status: MediaStatus.AVAILABLE,
                status4k: MediaStatus.AVAILABLE,
                viewerRequestCoverage: { standard: false, fourK: false },
              } as Media,
            } as unknown as MovieDetails
          }
          mediaType="movie"
          actions={<button>Authorized request</button>}
          ratings={<span>Provider ratings</span>}
        >
          <button>Additional feature</button>
        </UpstreamVideoDetails>
      </SettingsContext.Provider>
    </IntlProvider>
  );
it('renders open upstream sections and retains both authorized action slots', () => {
  const html = render();
  expect(html).toContain('data-native-composition="upstream"');
  expect(html).toContain('Visible synopsis');
  expect(html).toContain('upstream-media-facts');
  expect(html).toContain('Authorized request');
  expect(html).toContain('Additional feature');
  expect(html).not.toContain('detail-summary-card');
  expect(html.indexOf('upstream-media-header')).toBeLessThan(
    html.indexOf('Visible synopsis')
  );
});
it('does not reveal either shared availability indicator when viewer policy hides it', () => {
  const html = render(OtherUserAvailabilityMode.HIDE);
  expect(html).not.toContain('HD');
  expect(html).not.toContain('4K');
  expect(html).toContain('Authorized request');
});

it('weaves personal controls and offers into the original owners exactly once', () => {
  const tracking: TitleTracker = {
    active: true,
    busy: false,
    disabled: false,
    error: undefined,
    retry: vi.fn(),
    save: vi.fn(),
    data: {
      today: '2026-03-29',
      region: 'PT',
      timeZone: 'Europe/Lisbon',
      partial: false,
      history: [],
      plays: 0,
      item: {
        title: 'Fixture title',
        mediaType: 'movie',
        tmdbId: 550,
        status: 'watching',
        inWatchlist: true,
        continueWatching: true,
        favourite: true,
        episodes: [],
        positionSeconds: 420,
        durationSeconds: 6000,
        availabilityKnown: true,
        providers: [
          { name: 'Netflix', kind: 'subscription', subscribed: true },
        ],
      },
    },
  };
  const doc = new JSDOM(render(OtherUserAvailabilityMode.SHOW, tracking)).window
    .document;
  const once = (selector: string, owner: string) => {
    const found = doc.querySelectorAll(selector);
    expect(found, selector).toHaveLength(1);
    expect(found[0].closest(owner), selector).not.toBeNull();
  };
  once('button[aria-label^="Mark Watched"]', '.upstream-media-actions');
  once('button[aria-label="Favourite"]', '.upstream-media-actions');
  once('select[name="rating"]', '.upstream-media-ratings');
  once('.app-progress-track', '.upstream-media-title');
  once('input[type="checkbox"]', '.upstream-media-fact');
  expect(doc.querySelector('.upstream-media-status')?.textContent).toContain(
    'Watching'
  );
  expect(
    doc.querySelector('.upstream-media-overview-copy')?.textContent
  ).not.toContain('Netflix');
  expect(doc.body.textContent?.match(/Netflix/g)).toHaveLength(1);
  expect(doc.body.textContent).not.toContain('My Tracking');
  expect(tracking.save).not.toHaveBeenCalled();
});
