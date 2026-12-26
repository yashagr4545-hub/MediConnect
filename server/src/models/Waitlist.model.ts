import { Schema, model, type HydratedDocument } from 'mongoose';
import {
  ACTIVE_WAITLIST_STATUSES,
  WAITLIST_STATUSES,
  type IWaitlistEntry,
} from '../types/database.types.js';
import { startOfUtcDay } from '../utils/databaseValidators.js';

/**
 * Waitlist collection. `date` is normalized to UTC midnight so the partial
 * unique index groups entries per patient, doctor and calendar day.
 *
 * Partial unique index: one ACTIVE (WAITING or NOTIFIED) entry per patient,
 * doctor and date. Entries with BOOKED, CANCELLED or EXPIRED status are
 * outside the index and do not block a new entry.
 */
const WaitlistSchema = new Schema<IWaitlistEntry>(
  {
    patientId: {
      type: Schema.Types.ObjectId,
      ref: 'Patient',
      required: [true, 'patientId is required'],
    },
    doctorId: {
      type: Schema.Types.ObjectId,
      ref: 'Doctor',
      required: [true, 'doctorId is required'],
    },
    date: {
      type: Date,
      required: [true, 'date is required'],
    },
    joinedAt: {
      type: Date,
      default: Date.now,
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: Object.values(WAITLIST_STATUSES),
        message: 'status must be one of: WAITING, NOTIFIED, BOOKED, CANCELLED, EXPIRED',
      },
      default: WAITLIST_STATUSES.WAITING,
    },
    // Phase 07: priority and released-slot offer fields. Existing entries stay valid.
    priority: {
      type: Number,
      default: 0,
      min: [0, 'priority cannot be negative'],
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: 'priority must be a whole number',
      },
    },
    offeredSlotStart: {
      type: Date,
      default: null,
    },
    offeredSlotEnd: {
      type: Date,
      default: null,
    },
    offerExpiresAt: {
      type: Date,
      default: null,
    },
    notifiedAt: {
      type: Date,
      default: null,
    },
    processedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'waitlist',
    timestamps: true,
  },
);

WaitlistSchema.pre('validate', function (this: HydratedDocument<IWaitlistEntry>) {
  if (this.date instanceof Date && !Number.isNaN(this.date.getTime())) {
    this.date = startOfUtcDay(this.date);
  }
});

// Waiting patients for a doctor on a date, in join order.
WaitlistSchema.index({ doctorId: 1, date: 1, status: 1, joinedAt: 1 });
// A patient's waitlist history.
WaitlistSchema.index({ patientId: 1, joinedAt: -1 });
// One active entry per patient, doctor and date.
WaitlistSchema.index(
  { patientId: 1, doctorId: 1, date: 1 },
  {
    name: 'unique_active_waitlist_entry',
    unique: true,
    partialFilterExpression: { status: { $in: [...ACTIVE_WAITLIST_STATUSES] } },
  },
);
// Phase 07: at most one open NOTIFIED offer for the same doctor and released slot.
WaitlistSchema.index(
  { doctorId: 1, offeredSlotStart: 1 },
  {
    name: 'unique_active_waitlist_offer',
    unique: true,
    partialFilterExpression: { status: WAITLIST_STATUSES.NOTIFIED },
  },
);

export const Waitlist = model<IWaitlistEntry>('Waitlist', WaitlistSchema);
