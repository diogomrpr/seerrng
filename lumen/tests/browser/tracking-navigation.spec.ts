import { expect, test } from '@playwright/test';
import { testAppPath } from './testAppPath';

const embedded = process.env.LUMEN_TEST_MOUNT === '/lumen';
for (const scenario of [
  {
    name: 'series account',
    member: true,
    locked: false,
    video: true,
    show: true,
  },
  {
    name: 'locked member',
    member: true,
    locked: true,
    video: true,
    show: false,
  },
  {
    name: 'administrator',
    member: false,
    locked: true,
    video: true,
    show: true,
  },
  {
    name: 'non-video account',
    member: true,
    locked: false,
    video: false,
    show: false,
  },
  {
    name: 'video disabled by server',
    member: true,
    locked: false,
    video: true,
    serverVideo: false,
    show: false,
  },
]) {
  test(`native tracking navigation respects deployment and access (${scenario.name})`, async ({
    page,
  }) => {
    await page.route('**/lumen-config.json', (route) =>
      route.fulfill({ json: {} })
    );
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname
        .replace(/^\/lumen(?=\/)/, '')
        .replace(/^\/api\/v1/, '');
      if (path === '/auth/me')
        return route.fulfill({
          json: {
            id: 1,
            displayName: 'Viewer',
            permissions: scenario.member ? 0 : 2,
          },
        });
      if (path === '/settings/public')
        return route.fulfill({
          json: {
            lockLumenForNonAdmins: scenario.locked,
            enabledMediaCategories: {
              movie: scenario.serverVideo ?? true,
              tv: scenario.serverVideo ?? true,
            },
          },
        });
      if (path === '/user/1/settings/main')
        return route.fulfill({
          json: {
            locale: 'en',
            enabledMediaCategories: { movie: false, tv: scenario.video },
          },
        });
      if (path === '/user/1/watchlist')
        return route.fulfill({ json: { results: [], totalPages: 1 } });
      return route.fulfill({ json: {} });
    });

    await page.goto(testAppPath('/watchlist'));
    await expect(page.getByText('Your Watchlist is empty.')).toBeVisible();
    if ((page.viewportSize()?.width ?? 0) < 1040)
      await page.getByRole('button', { name: 'More navigation' }).click();
    const nav = page.locator('#mobile-primary-navigation');
    await expect(nav).toBeVisible();
    const link = nav.locator('a[href="/tracking"]');
    if (embedded && scenario.show) {
      await expect(link).toBeVisible();
      await expect(link).toHaveAccessibleName('My Tracking');
      await expect(nav.locator('details a[href="/tracking"]')).toHaveCount(0);
    } else {
      await expect(link).toHaveCount(0);
    }
  });
}
