import { DataSource, type QueryRunner } from 'typeorm';
import { expect, it } from 'vitest';
import { CreateStreamingConnection1798624800000 as Pg } from './postgres/1798624800000-CreateStreamingConnection';
import { CreateStreamingConnection1798624800000 as Lite } from './sqlite/1798624800000-CreateStreamingConnection';

it('creates one private streaming connection per viewer and provider with safe defaults and reversible ownership', async () => {
  const db = await new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
  }).initialize();
  const runner = db.createQueryRunner();
  try {
    await runner.query('CREATE TABLE "user" ("id" integer PRIMARY KEY)');
    await runner.query('INSERT INTO "user" VALUES (1), (2)');
    const migration = new Lite();
    await migration.up(runner);
    const insert =
      'INSERT INTO "streaming_connection" ("userId","provider","vault") VALUES (?,?,?)';
    await runner.query(insert, [1, 'prime', 'sealed']);
    await runner.query(insert, [1, 'hbo', 'sealed']);
    await runner.query(insert, [2, 'prime', 'sealed']);
    await expect(runner.query(insert, [1, 'prime', 'other'])).rejects.toThrow();
    await expect(runner.query(insert, [3, 'hbo', 'other'])).rejects.toThrow();
    await expect(
      runner.query(insert, [2, 'unsupported', 'other'])
    ).rejects.toThrow();
    await expect(
      runner.query(
        `UPDATE "streaming_connection" SET "issue" = 'arbitrary text'`
      )
    ).rejects.toThrow();
    await runner.query('DELETE FROM "user" WHERE "id" = 1');
    expect(await runner.query('SELECT * FROM "streaming_connection"')).toEqual([
      {
        userId: 2,
        provider: 'prime',
        vault: 'sealed',
        intervalHours: 0,
        failures: 0,
        lastSync: null,
        nextSync: null,
        issue: null,
        imported: 0,
        skipped: 0,
      },
    ]);
    await migration.down(runner);
    expect(await runner.hasTable('streaming_connection')).toBe(false);
    expect(await runner.query('SELECT * FROM "user"')).toEqual([{ id: 2 }]);
  } finally {
    await runner.release();
    await db.destroy();
  }
});

it('generates the PostgreSQL timestamps and the same composite key for the PostgreSQL wrapper', async () => {
  const statements: string[] = [];
  const runner = {
    connection: { options: { type: 'postgres' } },
    query: async (sql: string) => statements.push(sql),
  } as unknown as QueryRunner;
  expect(new Lite().name).toBe(new Pg().name);
  await new Pg().up(runner);
  expect(statements[0]).toContain('"lastSync" TIMESTAMP WITH TIME ZONE');
  expect(statements[0]).toContain('"nextSync" TIMESTAMP WITH TIME ZONE');
  expect(statements[0]).toContain('PRIMARY KEY ("userId", "provider")');
  expect(statements[1]).toContain('IDX_streaming_connection_due');
});
