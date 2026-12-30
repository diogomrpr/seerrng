import {
  sanitizeTmdbMovieDetails,
  sanitizeTmdbTvDetails,
} from '@server/api/themoviedb';
import type {
  TmdbMovieDetails,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import { evaluateStreamingRequestPolicy } from '@server/lib/streamingRequestPolicy';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const subscription = { provider_id: 8, provider_name: 'Netflix' };
const other = { provider_id: 9, provider_name: 'Prime Video' };

const evaluate = (
  media: TmdbMovieDetails | TmdbTvDetails,
  condition: 'available' | 'unavailable'
) =>
  evaluateStreamingRequestPolicy({
    policy: { enabled: true, condition, action: 'approve' },
    providerIds: [8],
    userRegion: ' pt ',
    defaultRegion: 'US',
    media,
  });

describe('streaming request evidence', () => {
  for (const [type, sanitize] of [
    ['movie', sanitizeTmdbMovieDetails],
    ['series', sanitizeTmdbTvDetails],
  ] as const) {
    const details = (region: unknown) =>
      sanitize({
        'watch/providers': {
          results: { PT: region, US: { flatrate: [subscription] } },
        },
      });

    it(`leaves missing, empty and malformed ${type} subscription offers unknown`, () => {
      for (const region of [
        undefined,
        null,
        {},
        { buy: [subscription], rent: [subscription] },
        { flatrate: null },
        { flatrate: [] },
        { flatrate: subscription },
        { flatrate: [null, 'bad', {}, { ...subscription, provider_id: '8' }] },
        { flatrate: [{ ...subscription, provider_name: ' ' }] },
      ]) {
        const media = details(region);
        assert.equal(evaluate(media, 'available'), undefined);
        assert.equal(evaluate(media, 'unavailable'), undefined);
      }
    });

    it(`never rules out a subscription after losing ${type} offers`, () => {
      for (const flatrate of [
        [other, null],
        [other, { provider_id: -1, provider_name: 'Invalid' }],
        [other, { provider_id: 8 }],
        [...Array.from({ length: 100 }, () => other), subscription],
      ]) {
        const media = details({ flatrate });
        const region = media['watch/providers']?.results?.PT;
        assert.equal(region?.flatrateComplete, false);
        assert.equal(evaluate(media, 'unavailable'), undefined);
        assert.equal(evaluate(sanitize(media), 'unavailable'), undefined);
      }
    });

    it(`keeps positive ${type} evidence and separates rental and purchase offers`, () => {
      const media = details({
        flatrate: [null, subscription],
        rent: [{ ...other, extra: true }, null],
        buy: [other, { provider_id: 0, provider_name: 'Invalid' }],
      });
      const region = media['watch/providers']?.results?.PT;
      assert.equal(region?.flatrateComplete, false);
      assert.deepEqual(
        region?.rent?.map((row) => row.provider_id),
        [9]
      );
      assert.ok(!('extra' in (region?.rent?.[0] ?? {})));
      assert.deepEqual(
        region?.buy?.map((row) => row.provider_id),
        [9]
      );
      assert.deepEqual(evaluate(media, 'available'), {
        action: 'approve',
        region: 'PT',
        providerNames: ['Netflix'],
      });
      assert.equal(evaluate(media, 'unavailable'), undefined);
    });

    it(`applies the ${type} absence rule only to a validated nonempty list`, () => {
      const media = details({ flatrate: [other], rent: [subscription] });
      assert.equal(evaluate(media, 'available'), undefined);
      assert.equal(evaluate(media, 'unavailable')?.action, 'approve');
      const region = media['watch/providers']?.results?.PT;
      assert.ok(region);
      delete region.flatrateComplete;
      assert.equal(evaluate(media, 'unavailable'), undefined);
    });
  }
});
