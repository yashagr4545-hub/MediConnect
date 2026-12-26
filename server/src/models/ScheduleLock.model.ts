import { Schema, model, type Model } from 'mongoose';

/**
 * Short-lived concurrency guard for one doctor and one UTC day.
 *
 * Every operation that creates or converts a reservation for a doctor's day
 * must first own this document. Ownership is granted by one atomic
 * `findOneAndUpdate` upsert on the deterministic `_id`, so two requests (even
 * from different server instances) can never hold the same guard at once.
 * The lease (`expiresAt`) recovers the guard when a process crashes.
 */
export interface IScheduleLock {
  /** Deterministic key: `doctor:<doctorId>:<YYYY-MM-DD>`. */
  _id: string;
  /** Random token of the current owner. */
  owner: string | null;
  /** Lease end time. A lock whose lease passed can be acquired again. */
  expiresAt: Date;
}

const ScheduleLockSchema = new Schema<IScheduleLock>(
  {
    _id: {
      type: String,
      required: true,
    },
    owner: {
      type: String,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    collection: 'scheduleLocks',
    versionKey: false,
  },
);

// Remove abandoned lock documents after their lease has passed.
ScheduleLockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'expiresAt_ttl' });

export const ScheduleLock: Model<IScheduleLock> = model<IScheduleLock>('ScheduleLock', ScheduleLockSchema);
