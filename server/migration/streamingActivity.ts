import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateStreamingActivity1798621200000 implements MigrationInterface {
  name = 'CreateStreamingActivity1798621200000';
  async up(runner: QueryRunner) {
    await runner.query(
      'ALTER TABLE "tracking_state" ADD COLUMN "progressPercent" integer'
    );
    const id =
      runner.connection.options.type === 'postgres'
        ? 'SERIAL PRIMARY KEY'
        : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    await runner.query(`CREATE TABLE "tracking_activity" (
      "id" ${id},
      "userId" integer NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
      "mediaType" varchar NOT NULL,
      "tmdbId" integer NOT NULL,
      "season" integer NOT NULL,
      "episode" integer NOT NULL,
      "source" varchar NOT NULL,
      "observedOn" varchar NOT NULL,
      "observedAt" varchar NOT NULL DEFAULT '',
      "playedSeconds" integer
    )`);
    await runner.query(
      'CREATE UNIQUE INDEX "UQ_tracking_activity_day" ON "tracking_activity" ("userId","source","mediaType","tmdbId","season","episode","observedOn","observedAt")'
    );
    await runner.query(
      'CREATE INDEX "IDX_tracking_activity_date" ON "tracking_activity" ("userId","observedOn")'
    );
  }
  async down(runner: QueryRunner) {
    await runner.dropTable('tracking_activity');
    await runner.query(
      'ALTER TABLE "tracking_state" DROP COLUMN "progressPercent"'
    );
  }
}
