import assert from 'node:assert/strict';
import { test } from 'node:test';
import { navigationSections } from './navigation';
import {
  getNavigationSectionsForTheme,
  getPersiusNavigationSections,
} from './navigationPresentation';

const primaryOrder = [
  'discover-home',
  'movies',
  'series',
  'tracking',
  'requests',
  'blocklist',
  'issues',
  'users',
  'settings',
];

test('flat navigation keeps the primary links first and preserves extension order', () => {
  const [original] = getNavigationSectionsForTheme(navigationSections, 'flat');

  assert.equal(original.id, 'original');
  assert.equal(original.headingKey, undefined);
  assert.deepEqual(
    original.links.slice(0, primaryOrder.length).map(({ id }) => id),
    primaryOrder
  );
  assert.deepEqual(
    original.links.slice(primaryOrder.length).map(({ id }) => id),
    navigationSections
      .flatMap((section) => section.links)
      .map(({ id }) => id)
      .filter((id) => !primaryOrder.includes(id))
  );
});

test('tracking is a primary shortcut outside More in every native navigation layout', () => {
  for (const sections of [
    getNavigationSectionsForTheme(navigationSections, 'flat', true),
    getNavigationSectionsForTheme(navigationSections, 'grouped'),
    getPersiusNavigationSections(navigationSections),
  ]) {
    const links = sections.flatMap((section) => section.links);
    // The mobile bar takes the first four visible links from the same model.
    assert.deepEqual(
      sections[0].links.slice(0, 4).map(({ id }) => id),
      primaryOrder.slice(0, 4)
    );
    const tracking = links.filter(({ id }) => id === 'tracking');
    assert.equal(tracking.length, 1);
    assert.equal(tracking[0].nested, undefined);
    assert.equal(tracking[0].href, '/tracking');
    assert.match(tracking[0].href, tracking[0].activeRegExp);
    assert.doesNotMatch('/requests', tracking[0].activeRegExp);
    assert.equal(links.filter(({ id }) => id === 'requests').length, 1);
  }
});

test('presentation never restores a tracking link filtered out for a non-video account', () => {
  const filtered = navigationSections.map((section) => ({
    ...section,
    links: section.links.filter(({ id }) => id !== 'tracking'),
  }));
  for (const sections of [
    getNavigationSectionsForTheme(filtered, 'flat', true),
    getNavigationSectionsForTheme(filtered, 'flat'),
    getPersiusNavigationSections(filtered),
  ]) {
    assert.ok(
      !sections.some(({ links }) => links.some(({ id }) => id === 'tracking'))
    );
  }
});

test('SeerrNGJ retains the grouped SeerrNG navigation order', () => {
  assert.strictEqual(
    getNavigationSectionsForTheme(navigationSections, 'grouped'),
    navigationSections
  );
});
