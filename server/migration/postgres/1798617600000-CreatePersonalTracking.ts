import {
  createTrackingSchema,
  dropTrackingSchema,
} from '@server/migration/trackingSchema';
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePersonalTracking1798617600000 implements MigrationInterface {
  name = 'CreatePersonalTracking1798617600000';
  async up(runner: QueryRunner): Promise<void> {
    await createTrackingSchema(runner, 'postgres');
  }
  async down(runner: QueryRunner): Promise<void> {
    await dropTrackingSchema(runner);
  }
}
