import { getRepository } from '@server/datasource';
import { StreamingConnection } from '@server/entity/StreamingConnection';
import { User } from '@server/entity/User';
import jobLease from '@server/job/jobLease';
import { Permission } from '@server/lib/permissions';
import { TrackingConflict } from '@server/lib/tracking/state';
import { ingestAccountObservation } from '@server/lib/tracking/streaming';
import { StreamingMatchError } from '@server/lib/tracking/streamingMatch';
import { retryMinutes, SyncInProgress } from '@server/lib/tracking/sync';
import {
  getUserCredentialVersion,
  runUserSecurityMutation,
  runWithUserCredentialVersionContext,
} from '@server/lib/userSecurityMutation';
import { LessThanOrEqual, MoreThan } from 'typeorm';
import { readAccount } from './api';
import { browserOrigin, stopDisplay } from './display';
import { SourceError, type Provider } from './source';
import { open, seal, StreamingVaultError, type BrowserState } from './vault';

function after(hours: number) {
  return hours ? new Date(Date.now() + hours * 3600000) : null;
}
function summary(row?: StreamingConnection | null) {
  return row
    ? {
        linked: true,
        intervalHours: row.intervalHours,
        issue: row.issue,
        lastSync: row.lastSync,
        nextSync: row.nextSync,
        imported: row.imported,
        skipped: row.skipped,
      }
    : { linked: false };
}

export async function status(userId: number, provider: Provider) {
  return summary(
    await getRepository(StreamingConnection).findOneBy({ userId, provider })
  );
}

export async function exclusive<T>(
  userId: number,
  provider: Provider,
  fn: () => Promise<T>
) {
  const result = await jobLease.run(
    'tracking:browser:' + userId + ':' + provider,
    fn
  );
  if (!result.acquired) throw new SyncInProgress();
  return result.value;
}

export async function disconnect(userId: number, provider: Provider) {
  await stopDisplay(userId, provider);
  await runUserSecurityMutation(userId, async () => {
    await getRepository(StreamingConnection).delete({ userId, provider });
  });
  return summary();
}

export async function schedule(
  userId: number,
  provider: Provider,
  intervalHours: number
) {
  return runUserSecurityMutation(userId, async () => {
    const repo = getRepository(StreamingConnection);
    const row = await repo.findOneBy({ userId, provider });
    if (!row) throw SourceError.forCode('signin');
    row.intervalHours = intervalHours;
    row.nextSync =
      row.issue === 'profile' || row.issue === 'signin'
        ? null
        : after(intervalHours);
    await repo.save(row);
    return summary(row);
  });
}

// Verify with a new API client before replacing any working connection.
export async function pull(
  user: User,
  provider: Provider,
  options: {
    pairing?: BrowserState & { intervalHours: number };
    scheduled?: boolean;
    valid?: () => Promise<boolean>;
  } = {}
) {
  const userId = user.id;
  const version = getUserCredentialVersion(user);
  const repo = getRepository(StreamingConnection);
  const previous = await repo
    .createQueryBuilder('connection')
    .addSelect('connection.vault')
    .where({ userId, provider })
    .getOne();
  if (
    options.scheduled &&
    (!previous?.intervalHours ||
      !previous.nextSync ||
      previous.nextSync > new Date())
  )
    return summary(previous);
  const row = options.pairing
    ? repo.create({
        userId,
        provider,
        intervalHours: options.pairing.intervalHours,
      })
    : previous;
  if (!row) throw SourceError.forCode('signin');
  const current = async () => {
    if (options.valid && !(await options.valid()))
      throw SourceError.forCode('signin');
    const actor = await getRepository(User).findOneBy({ id: userId });
    if (
      !actor?.hasPermission(Permission.ADMIN) ||
      getUserCredentialVersion(actor) !== version
    )
      throw SourceError.forCode('signin');
  };
  await current();
  let events: Awaited<ReturnType<typeof readAccount>>['events'];
  try {
    const saved = options.pairing ?? (await open(userId, provider, row.vault));
    const result = await readAccount(provider, saved);
    events = result.events;
    row.vault = await seal(
      userId,
      provider,
      { state: result.state, profile: saved.profile },
      version
    );
  } catch (error) {
    const issueCode =
      error instanceof SourceError
        ? error.reason
        : error instanceof StreamingVaultError
          ? 'signin'
          : 'unavailable';
    if (options.pairing) throw SourceError.forCode(issueCode);
    await current();
    row.issue = issueCode;
    row.failures++;
    row.nextSync =
      row.intervalHours && issueCode === 'unavailable'
        ? after(retryMinutes(row.failures) / 60)
        : null;
    await runUserSecurityMutation(userId, () => repo.save(row));
    return summary(row);
  }
  await current();
  row.imported = 0;
  row.skipped = 0;
  row.issue = null;
  for (const candidate of events) {
    try {
      const changed = await ingestAccountObservation(user, provider, candidate);
      row.imported += changed;
      if (!changed) row.skipped++;
    } catch (error) {
      if (!(
        error instanceof StreamingMatchError ||
        error instanceof TrackingConflict
      )) {
        row.issue = 'unavailable';
        break;
      }
      row.skipped++;
    }
  }
  await current();
  if (options.pairing && row.issue) throw SourceError.forCode('unavailable');
  row.failures = row.issue ? (row.failures ?? 0) + 1 : 0;
  if (!row.issue) row.lastSync = new Date();
  row.nextSync =
    row.intervalHours && row.issue
      ? after(retryMinutes(row.failures) / 60)
      : after(row.intervalHours);
  await runUserSecurityMutation(userId, () => repo.save(row));
  return summary(row);
}

export async function syncStreamingAccounts() {
  if (!browserOrigin()) return;
  const due = await getRepository(StreamingConnection).find({
    where: {
      intervalHours: MoreThan(0),
      nextSync: LessThanOrEqual(new Date()),
    },
    order: { nextSync: 'ASC' },
    take: 10,
  });
  for (const { userId, provider } of due) {
    try {
      await exclusive(userId, provider, async () => {
        const user = await getRepository(User).findOneBy({ id: userId });
        if (!user?.hasPermission(Permission.ADMIN)) {
          await getRepository(StreamingConnection).update(
            { userId, provider },
            { nextSync: null, issue: 'signin' }
          );
          return;
        }
        await runWithUserCredentialVersionContext(
          userId,
          getUserCredentialVersion(user),
          () => pull(user, provider, { scheduled: true })
        );
      });
    } catch (error) {
      if (!(error instanceof SyncInProgress))
        throw SourceError.forCode('unavailable');
    }
  }
}
