import type { ImportProvider, parseHistory } from '@app/utils/streamingImport';
import axios from 'axios';

type Rows = ReturnType<typeof parseHistory>['records'];
const empty = { recorded: 0, unchanged: 0, unmatched: 0, conflicts: 0 };
export type ImportTotals = typeof empty;

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
}

// Keep requests small. Never resend a batch after an ambiguous response.
// Only an explicit rate-limit rejection can be retried automatically.
export async function importBatches(
  provider: ImportProvider,
  rows: Rows,
  userId: number,
  signal: AbortSignal,
  onProgress: (done: number, waiting: boolean) => void
) {
  const totals = { ...empty };
  let done = 0;
  let retried = false;
  while (done < rows.length && !signal.aborted) {
    const records = rows.slice(done, done + 10);
    try {
      const { data } = await axios.post<ImportTotals>(
        '/api/v1/tracking/import',
        { provider, records },
        { headers: { 'X-Tracking-User-Id': String(userId) }, signal }
      );
      let count = 0;
      for (const key of Object.keys(empty) as (keyof ImportTotals)[]) {
        const n = data[key];
        if (!Number.isSafeInteger(n) || n < 0) throw new Error();
        totals[key] += n;
        count += n;
      }
      if (count !== records.length) throw new Error();
      done += count;
      retried = false;
      onProgress(done, false);
    } catch (error) {
      if (signal.aborted) break;
      if (
        !retried &&
        axios.isAxiosError(error) &&
        error.response?.status === 429
      ) {
        const seconds = Number(error.response.headers?.['retry-after']);
        if (Number.isInteger(seconds) && seconds > 0 && seconds <= 65) {
          retried = true;
          onProgress(done, true);
          await pause((seconds + 1) * 1000, signal);
          continue;
        }
      }
      throw error;
    }
  }
  return { totals, done };
}
