import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importBatches } from './importBatches';

vi.mock('axios', () => ({
  default: {
    post: vi.fn(),
    isAxiosError: (err: { response?: object }) => !!err.response,
  },
}));
const post = vi.mocked(axios.post);
const sample = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    media: { mediaType: 'movie' as const, title: 'Movie ' + i },
    observedOn: '2025-01-03',
  }));
const ok = (recorded: number) => ({
  data: { recorded, unchanged: 0, unmatched: 0, conflicts: 0 },
});
const throttled = {
  response: { status: 429, headers: { 'retry-after': '2' } },
};
beforeEach(() => {
  post.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('sending selected history', () => {
  it('binds every batch to the original viewer and counts distinct outcomes', async () => {
    post.mockResolvedValueOnce(ok(10)).mockResolvedValueOnce({
      data: { recorded: 0, unchanged: 1, unmatched: 1, conflicts: 1 },
    });
    const report = vi.fn();
    const rows = sample(13);
    const { signal } = new AbortController();
    const result = await importBatches('hbo', rows, 9, signal, report);
    expect(post).toHaveBeenCalledTimes(2);
    for (const [index, batch] of [
      rows.slice(0, 10),
      rows.slice(10),
    ].entries()) {
      expect(post).toHaveBeenNthCalledWith(
        index + 1,
        '/api/v1/tracking/import',
        { provider: 'hbo', records: batch },
        { headers: { 'X-Tracking-User-Id': '9' }, signal }
      );
    }
    expect(report.mock.calls).toEqual([
      [10, false],
      [13, false],
    ]);
    expect(result).toEqual({
      done: 13,
      totals: { recorded: 10, unchanged: 1, unmatched: 1, conflicts: 1 },
    });
  });
  it('waits once for an explicit throttle before sending the same batch', async () => {
    vi.useFakeTimers();
    post.mockRejectedValueOnce(throttled).mockResolvedValueOnce(ok(1));
    const report = vi.fn();
    const run = importBatches(
      'prime',
      sample(1),
      5,
      new AbortController().signal,
      report
    );
    await vi.advanceTimersByTimeAsync(2000);
    expect(post).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(0, true);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await run).done).toBe(1);
    expect(post).toHaveBeenCalledTimes(2);
  });
  it('stops without resending after cancellation during a post', async () => {
    const control = new AbortController();
    post.mockResolvedValueOnce(ok(10)).mockImplementationOnce(async () => {
      control.abort();
      throw new Error();
    });
    const result = await importBatches(
      'prime',
      sample(24),
      9,
      control.signal,
      vi.fn()
    );
    expect(result.done).toBe(10);
    expect(post).toHaveBeenCalledTimes(2);
  });
  it('stops during backoff', async () => {
    vi.useFakeTimers();
    const control = new AbortController();
    post.mockRejectedValueOnce(throttled);
    const run = importBatches('prime', sample(2), 5, control.signal, vi.fn());
    await vi.advanceTimersByTimeAsync(100);
    control.abort();
    expect((await run).done).toBe(0);
    expect(post).toHaveBeenCalledTimes(1);
  });
  it.each([403, 503])(
    'does not automatically replay HTTP %s',
    async (status) => {
      post.mockRejectedValueOnce({ response: { status } });
      await expect(
        importBatches(
          'hbo',
          sample(12),
          5,
          new AbortController().signal,
          vi.fn()
        )
      ).rejects.toMatchObject({ response: { status } });
      expect(post).toHaveBeenCalledTimes(1);
    }
  );
  it('rejects inconsistent counters before starting the next batch', async () => {
    post.mockResolvedValueOnce(ok(9));
    await expect(
      importBatches(
        'prime',
        sample(12),
        9,
        new AbortController().signal,
        vi.fn()
      )
    ).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(1);
  });
});
