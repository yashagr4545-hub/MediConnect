import { Schema, model, type HydratedDocument, type Model } from 'mongoose';
import type { ISlotHold, ISlotHoldMethods } from '../types/database.types.js';
import { isLaterDate } from '../utils/databaseValidators.js';

interface SlotHoldModel extends Model<ISlotHold, Record<string, never>, ISlotHoldMethods> {
  /** True when the hold has not expired at the given time (default: now). */
  isActiveHold(hold: Pick<ISlotHold, 'lockedUntil'>, now?: Date): boolean;
}

/**
 * Slot holds: short-lived temporary reservations of a doctor's slot.
 *
 * Expiry is decided by application logic: a hold is active only when
 * `active === true` AND `lockedUntil > now`. The TTL index on `lockedUntil` is
 * background cleanup only. Its deletion can be delayed, so every query that
 * checks conflicts must compare `lockedUntil` with the current server time.
 *
 * A partial unique index allows only one ACTIVE hold per doctor and slot start.
 * Reclaiming an expired hold first sets the old document `active: false` inside
 * the doctor/day guard, then inserts the new hold. Overlapping intervals with
 * different start times are prevented by the same guard and overlap queries.
 */
const SlotHoldSchema = new Schema<ISlotHold, SlotHoldModel, ISlotHoldMethods>(
  {
    doctorId: {
      type: Schema.Types.ObjectId,
      ref: 'Doctor',
      required: [true, 'doctorId is required'],
    },
    patientId: {
      type: Schema.Types.ObjectId,
      ref: 'Patient',
      required: [true, 'patientId is required'],
    },
    startTime: {
      type: Date,
      required: [true, 'startTime is required'],
    },
    endTime: {
      type: Date,
      required: [true, 'endTime is required'],
    },
    lockedUntil: {
      type: Date,
      required: [true, 'lockedUntil is required'],
    },
    active: {
      type: Boolean,
      default: true,
    },
    consumedAt: {
      type: Date,
      default: null,
    },
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Appointment',
      default: null,
    },
    bookingKey: {
      type: String,
      default: null,
      maxlength: 100,
    },
    releasedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'slotHolds',
    timestamps: true,
  },
);

/** 
 * `lockedUntil` is the hold expiry (creation time plus five minutes), not the
 * appointment time. A slot can be days in the future while its hold expires
 * five minutes after creation, so `lockedUntil` is intentionally not required
 * to be later than `startTime`.
 */
SlotHoldSchema.pre('validate', function (this: HydratedDocument<ISlotHold>) {
  if (this.startTime && this.endTime && !isLaterDate(this.endTime, this.startTime)) {
    this.invalidate('endTime', 'endTime must be later than startTime');
  }
});

SlotHoldSchema.methods.isExpired = function (this: HydratedDocument<ISlotHold>, now: Date = new Date()): boolean {
  return this.lockedUntil.getTime() <= now.getTime();
};

SlotHoldSchema.statics.isActiveHold = function (
  hold: Pick<ISlotHold, 'lockedUntil'>,
  now: Date = new Date(),
): boolean {
  return hold.lockedUntil instanceof Date && hold.lockedUntil.getTime() > now.getTime();
};

// Find holds for a doctor and slot when checking conflicts.
SlotHoldSchema.index({ doctorId: 1, startTime: 1 });
// Find holds of one patient.
SlotHoldSchema.index({ patientId: 1, startTime: 1 });
// TTL index: MongoDB removes documents when lockedUntil is in the past.
// Also serves queries that filter on lockedUntil.
SlotHoldSchema.index({ lockedUntil: 1 }, { expireAfterSeconds: 0, name: 'lockedUntil_ttl' });
// Database-level guard: at most one ACTIVE hold for the same doctor and start time.
SlotHoldSchema.index(
  { doctorId: 1, startTime: 1 },
  {
    name: 'unique_active_hold_slot',
    unique: true,
    partialFilterExpression: { active: true },
  },
);

export const SlotHold = model<ISlotHold, SlotHoldModel>('SlotHold', SlotHoldSchema);
