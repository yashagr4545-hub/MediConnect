import { Schema, model, type HydratedDocument } from 'mongoose';
import { QUEUE_STATUSES, type IQueueEntry } from '../types/database.types.js';
import { startOfUtcDay } from '../utils/databaseValidators.js';

/**
 * Queue collection: one queue entry per appointment.
 *
 * `doctorId` and `appointmentDate` form the queue group, so token numbers are
 * unique per doctor and day. `appointmentDate` is normalized to UTC midnight.
 * Token allocation must be concurrency-safe (booking/queue phase); never use
 * a plain count() to pick the next token number.
 */
const QueueSchema = new Schema<IQueueEntry>(
  {
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Appointment',
      required: [true, 'appointmentId is required'],
      unique: true,
    },
    doctorId: {
      type: Schema.Types.ObjectId,
      ref: 'Doctor',
      required: [true, 'doctorId is required'],
    },
    appointmentDate: {
      type: Date,
      required: [true, 'appointmentDate is required'],
    },
    tokenNumber: {
      type: Number,
      required: [true, 'tokenNumber is required'],
      min: [1, 'tokenNumber must be at least 1'],
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: 'tokenNumber must be a whole number',
      },
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: Object.values(QUEUE_STATUSES),
        message: 'status must be one of: WAITING, IN_PROGRESS, COMPLETED, SKIPPED, CANCELLED',
      },
      default: QUEUE_STATUSES.WAITING,
    },
  },
  {
    collection: 'queue',
    timestamps: true,
  },
);

QueueSchema.pre('validate', function (this: HydratedDocument<IQueueEntry>) {
  if (this.appointmentDate instanceof Date && !Number.isNaN(this.appointmentDate.getTime())) {
    this.appointmentDate = startOfUtcDay(this.appointmentDate);
  }
});

// Unique token number within a doctor's daily queue. This index also serves
// the daily queue query sorted by tokenNumber.
QueueSchema.index(
  { doctorId: 1, appointmentDate: 1, tokenNumber: 1 },
  { name: 'unique_queue_token_per_doctor_day', unique: true },
);

export const Queue = model<IQueueEntry>('Queue', QueueSchema);
