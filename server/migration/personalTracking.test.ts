import { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { CreatePersonalTracking1798617600000 as PostgresMigration } from './postgres/1798617600000-CreatePersonalTracking';
import { CreatePersonalTracking1798617600000 as SqliteMigration } from './sqlite/1798617600000-CreatePersonalTracking';

describe('personal tracking migration', () => {
  it('uses the same migration name on both databases', () => {
    const name = 'CreatePersonalTracking1798617600000';
    expect(new SqliteMigration().name).toBe(name);
    expect(new PostgresMigration().name).toBe(name);
  });

  it('isolates viewer state, plays and preferences and reverses without damaging existing users', async () => {
    const source = await new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
    }).initialize();
    const runner = source.createQueryRunner();
    const tables = ['tracking_state', 'tracking_play', 'tracking_preferences'];
    try {
      await runner.query('CREATE TABLE "user" ("id" integer PRIMARY KEY)');
      await runner.query('INSERT INTO "user" VALUES (1), (2)');
      const migration = new SqliteMigration();
      await migration.up(runner);
      for (const name of tables) {
        const table = await runner.getTable(name);
        expect(table?.foreignKeys[0]).toMatchObject({
          columnNames: ['userId'],
          referencedTableName: 'user',
          onDelete: 'CASCADE',
        });
      }
      const state = `INSERT INTO "tracking_state"
        ("userId","mediaType","tmdbId","season","episode") VALUES (?, ?, 42, ?, ?)`;
      const play = `INSERT INTO "tracking_play"
        ("userId","mediaType","tmdbId","season","episode","source","eventId","occurredAt")
        VALUES (?, 'tv', 42, 1, 1, ?, ?, CURRENT_TIMESTAMP)`;
      const prefs = 'INSERT INTO "tracking_preferences" ("userId") VALUES (?)';
      for (const user of [1, 2]) {
        await runner.query(state, [user, 'tv', 1, 1]);
        await runner.query(play, [user, 'plex', 'a']);
        await runner.query(prefs, [user]);
      }
      await runner.query(state, [1, 'tv', 1, 2]);
      await runner.query(state, [1, 'tv', 2, 1]);
      await runner.query(state, [1, 'movie', 0, 0]);
      await runner.query(state, [1, 'tv', 0, 0]);
      await runner.query(play, [1, 'manual', 'a']);
      await runner.query(play, [1, 'plex', 'b']);
      await expect(runner.query(state, [1, 'tv', 1, 1])).rejects.toThrow(
        /UNIQUE/
      );
      await expect(runner.query(play, [1, 'plex', 'a'])).rejects.toThrow(
        /UNIQUE/
      );
      await expect(runner.query(prefs, [1])).rejects.toThrow(/UNIQUE/);
      await expect(runner.query(prefs, [3])).rejects.toThrow(/FOREIGN KEY/);

      await runner.query('DELETE FROM "user" WHERE "id" = 1');
      for (const table of tables) {
        expect(await runner.query(`SELECT "userId" FROM "${table}"`)).toEqual([
          { userId: 2 },
        ]);
      }
      expect(
        await runner.query('SELECT * FROM "tracking_state"')
      ).toMatchObject([
        {
          status: 'planned',
          positionSeconds: 0,
          durationSeconds: 0,
          favourite: 0,
          rating: null,
        },
      ]);
      expect(await runner.query('SELECT * FROM "tracking_play"')).toMatchObject(
        [{ undone: 0 }]
      );
      expect(
        await runner.query('SELECT * FROM "tracking_preferences"')
      ).toMatchObject([
        {
          timeZone: 'Europe/Lisbon',
          plexIntervalHours: 0,
          plexFailures: 0,
          plexLastSync: null,
          plexNextSync: null,
        },
      ]);

      await migration.down(runner);
      for (const name of tables)
        expect(await runner.hasTable(name)).toBe(false);
      expect(await runner.query('SELECT * FROM "user"')).toEqual([{ id: 2 }]);
    } finally {
      await runner.release();
      await source.destroy();
    }
  });
});
