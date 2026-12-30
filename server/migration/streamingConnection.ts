import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateStreamingConnection1798624800000 implements MigrationInterface {
  name = 'CreateStreamingConnection1798624800000';

  async up(runner: QueryRunner) {
    const date =
      runner.connection.options.type === 'postgres'
        ? 'TIMESTAMP WITH TIME ZONE'
        : 'datetime';
    await runner.query(`CREATE TABLE "streaming_connection" (
      "userId" integer NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
      "provider" varchar NOT NULL,
      "vault" text NOT NULL,
      "intervalHours" integer NOT NULL DEFAULT 0,
      "failures" integer NOT NULL DEFAULT 0,
      "lastSync" ${date},
      "nextSync" ${date},
      "issue" varchar,
      "imported" integer NOT NULL DEFAULT 0,
      "skipped" integer NOT NULL DEFAULT 0,
      PRIMARY KEY ("userId", "provider"),
      CONSTRAINT "CK_streaming_connection_provider" CHECK ("provider" IN ('prime','hbo')),
      CONSTRAINT "CK_streaming_connection_issue" CHECK ("issue" IN ('profile','signin','unavailable'))
    )`);
    await runner.query(
      'CREATE INDEX "IDX_streaming_connection_due" ON "streaming_connection" ("nextSync")'
    );
  }

  async down(runner: QueryRunner) {
    await runner.dropTable('streaming_connection');
  }
}
