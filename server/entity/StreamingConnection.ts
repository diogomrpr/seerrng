import { User } from '@server/entity/User';
import { DbAwareColumn } from '@server/utils/DbColumnHelper';
import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

export type StreamingConnectionProvider = 'prime' | 'hbo';
export type StreamingConnectionIssue = 'profile' | 'signin' | 'unavailable';

@Entity('streaming_connection')
@Index('IDX_streaming_connection_due', ['nextSync'])
@Check('CK_streaming_connection_provider', `"provider" IN ('prime','hbo')`)
@Check(
  'CK_streaming_connection_issue',
  `"issue" IN ('profile','signin','unavailable')`
)
export class StreamingConnection {
  @PrimaryColumn({ type: 'integer' }) userId: number;
  @PrimaryColumn({ type: 'varchar' }) provider: StreamingConnectionProvider;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  // Only a sync worker should select this column. The chosen profile is
  // inside the authenticated ciphertext along with the browser state.
  @Column({ type: 'text', select: false }) vault: string;
  @Column({ type: 'integer', default: 0 }) intervalHours: number;
  @Column({ type: 'integer', default: 0 }) failures: number;
  @DbAwareColumn({ type: 'datetime', nullable: true }) lastSync: Date | null;
  @DbAwareColumn({ type: 'datetime', nullable: true }) nextSync: Date | null;
  @Column({ type: 'varchar', nullable: true })
  issue: StreamingConnectionIssue | null;
  @Column({ type: 'integer', default: 0 }) imported: number;
  @Column({ type: 'integer', default: 0 }) skipped: number;
}
