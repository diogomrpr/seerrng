import { DataSource } from 'typeorm';
import { expect, it } from 'vitest';
import { CreateStreamingActivity1798621200000 as Pg } from './postgres/1798621200000-CreateStreamingActivity';
import { CreatePersonalTracking1798617600000 } from './sqlite/1798617600000-CreatePersonalTracking';
import { CreateStreamingActivity1798621200000 as Lite } from './sqlite/1798621200000-CreateStreamingActivity';

it('upgrades an existing personal database and rolls back without altering plays', async () => {
  expect(new Lite().name).toBe(new Pg().name);
  const db = await new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
  }).initialize();
  const runner = db.createQueryRunner();
  try {
    await runner.query('CREATE TABLE "user" ("id" integer PRIMARY KEY)');
    await runner.query('INSERT INTO "user" VALUES (1), (2)');
    await new CreatePersonalTracking1798617600000().up(runner);
    await runner.query(
      `INSERT INTO "tracking_state" ("userId","mediaType","tmdbId","season","episode") VALUES (2,'movie',1,0,0)`
    );
    await runner.query(
      `INSERT INTO "tracking_play" ("userId","mediaType","tmdbId","season","episode","source","eventId","occurredAt") VALUES (2,'movie',1,0,0,'manual','m1',CURRENT_TIMESTAMP)`
    );
    const old = await runner.query('SELECT * FROM "tracking_play"');
    const migration = new Lite();
    await migration.up(runner);
    expect(
      await runner.query('SELECT "progressPercent" FROM "tracking_state"')
    ).toEqual([{ progressPercent: null }]);
    const insert = `INSERT INTO "tracking_activity" ("userId","mediaType","tmdbId","season","episode","source","observedOn") VALUES (?,'movie',1,0,0,'netflix','2024-03-07')`;
    await runner.query(insert, [1]);
    await runner.query(insert, [2]);
    await expect(runner.query(insert, [1])).rejects.toThrow();
    await runner.query('DELETE FROM "user" WHERE "id" = 1');
    expect(
      await runner.query('SELECT "userId" FROM "tracking_activity"')
    ).toEqual([{ userId: 2 }]);
    await migration.down(runner);
    expect(await runner.hasColumn('tracking_state', 'progressPercent')).toBe(
      false
    );
    expect(await runner.hasTable('tracking_activity')).toBe(false);
    expect(await runner.query('SELECT * FROM "tracking_play"')).toEqual(old);
  } finally {
    await runner.release();
    await db.destroy();
  }
});
