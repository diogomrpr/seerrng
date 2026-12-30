import type { QueryRunner } from 'typeorm';

export async function createTrackingSchema(
  runner: QueryRunner,
  dialect: 'sqlite' | 'postgres'
) {
  const id =
    dialect === 'postgres'
      ? 'SERIAL PRIMARY KEY'
      : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const date = dialect === 'postgres' ? 'TIMESTAMP WITH TIME ZONE' : 'datetime';
  const owner = 'integer NOT NULL REFERENCES "user"("id") ON DELETE CASCADE';
  const item = `
    "id" ${id},
    "userId" ${owner},
    "mediaType" varchar NOT NULL,
    "tmdbId" integer NOT NULL,
    "season" integer NOT NULL,
    "episode" integer NOT NULL`;
  await runner.query(`CREATE TABLE "tracking_state" (
    ${item},
    "status" varchar NOT NULL DEFAULT 'planned',
    "positionSeconds" integer NOT NULL DEFAULT 0,
    "durationSeconds" integer NOT NULL DEFAULT 0,
    "favourite" boolean NOT NULL DEFAULT false,
    "rating" integer,
    "source" varchar,
    "observedAt" ${date},
    "observationId" varchar
  )`);
  await runner.query(
    'CREATE UNIQUE INDEX "UQ_tracking_state_item" ON "tracking_state" ("userId","mediaType","tmdbId","season","episode")'
  );
  await runner.query(`CREATE TABLE "tracking_play" (
    ${item},
    "source" varchar NOT NULL,
    "eventId" varchar NOT NULL,
    "occurredAt" ${date} NOT NULL,
    "undone" boolean NOT NULL DEFAULT false
  )`);
  await runner.query(
    'CREATE UNIQUE INDEX "UQ_tracking_play_event" ON "tracking_play" ("userId","source","eventId")'
  );
  await runner.query(
    'CREATE INDEX "IDX_tracking_play_date" ON "tracking_play" ("userId","occurredAt")'
  );
  await runner.query(`CREATE TABLE "tracking_preferences" (
    "userId" ${owner} PRIMARY KEY,
    "timeZone" varchar NOT NULL DEFAULT 'Europe/Lisbon',
    "plexIntervalHours" integer NOT NULL DEFAULT 0,
    "plexLastSync" ${date},
    "plexNextSync" ${date},
    "plexFailures" integer NOT NULL DEFAULT 0
  )`);
}

export async function dropTrackingSchema(runner: QueryRunner) {
  for (const table of [
    'tracking_preferences',
    'tracking_play',
    'tracking_state',
  ]) {
    await runner.dropTable(table);
  }
}
