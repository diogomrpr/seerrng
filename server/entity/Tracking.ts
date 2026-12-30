import { User } from '@server/entity/User';
import type { TrackingStatus } from '@server/interfaces/api/tracking';
import { DbAwareColumn } from '@server/utils/DbColumnHelper';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from 'typeorm';

abstract class ViewerRecord {
  @Column({ type: 'integer' }) userId: number;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;
}

abstract class Viewing extends ViewerRecord {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'varchar' }) mediaType: 'movie' | 'tv';
  @Column({ type: 'integer' }) tmdbId: number;
  // Zero / zero denotes the title. Regular episodes use positive numbers.
  @Column({ type: 'integer' }) season: number;
  @Column({ type: 'integer' }) episode: number;
}

@Entity('tracking_state')
@Index(
  'UQ_tracking_state_item',
  ['userId', 'mediaType', 'tmdbId', 'season', 'episode'],
  { unique: true }
)
export class TrackingState extends Viewing {
  @Column({ type: 'varchar', default: 'planned' }) status: TrackingStatus;
  @Column({ type: 'integer', default: 0 }) positionSeconds: number;
  @Column({ type: 'integer', default: 0 }) durationSeconds: number;
  @Column({ type: 'integer', nullable: true }) progressPercent: number | null;
  @Column({ type: 'boolean', default: false }) favourite: boolean;
  @Column({ type: 'integer', nullable: true }) rating: number | null;
  @Column({ type: 'varchar', nullable: true }) source: string | null;
  @DbAwareColumn({ type: 'datetime', nullable: true }) observedAt: Date | null;
  @Column({ type: 'varchar', nullable: true }) observationId: string | null;
}

@Entity('tracking_play')
@Index('UQ_tracking_play_event', ['userId', 'source', 'eventId'], {
  unique: true,
})
@Index('IDX_tracking_play_date', ['userId', 'occurredAt'])
export class TrackingPlay extends Viewing {
  @Column({ type: 'varchar' }) source: string;
  @Column({ type: 'varchar' }) eventId: string;
  @DbAwareColumn({ type: 'datetime' }) occurredAt: Date;
  @Column({ type: 'boolean', default: false }) undone: boolean;
}

@Entity('tracking_preferences')
export class TrackingPreferences {
  @PrimaryColumn({ type: 'integer' }) userId: number;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar', default: 'Europe/Lisbon' }) timeZone: string;
  @Column({ type: 'integer', default: 0 }) plexIntervalHours: number;
  @DbAwareColumn({ type: 'datetime', nullable: true })
  plexLastSync: Date | null;
  @DbAwareColumn({ type: 'datetime', nullable: true })
  plexNextSync: Date | null;
  @Column({ type: 'integer', default: 0 }) plexFailures: number;
}

@Entity('tracking_activity')
@Index(
  'UQ_tracking_activity_day',
  [
    'userId',
    'source',
    'mediaType',
    'tmdbId',
    'season',
    'episode',
    'observedOn',
    'observedAt',
  ],
  { unique: true }
)
@Index('IDX_tracking_activity_date', ['userId', 'observedOn'])
export class TrackingActivity extends Viewing {
  @Column({ type: 'varchar' }) source: string;
  @Column({ type: 'varchar' }) observedOn: string;
  // Empty denotes a date-only row and keeps the unique key portable across DBs.
  @Column({ type: 'varchar', default: '' }) observedAt: string;
  @Column({ type: 'integer', nullable: true }) playedSeconds: number | null;
}
