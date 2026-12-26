import { Schema, model, type HydratedDocument } from 'mongoose';
import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_TYPES,
  CANCELLATION_REASONS,
  type IAppointment,
} from '../types/database.types.js';
import { isLaterDate } from '../utils/databaseValidators.js';

/**
 * Appointments collection. MongoDB Date values are stored in UTC.
 * Overlapping appointments for one doctor are prevented by the booking service
 * (per-doctor/day database guard plus overlap queries). The partial unique
 * index below also rejects a second active appointment with the same doctor
 * and exact start time at the database level.
 */
const AppointmentSchema = new Schema<IAppointment>(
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
    type: {
      type: String,
      required: [true, 'type is required'],
      enum: {
        values: Object.values(APPOINTMENT_TYPES),
        message: 'type must be one of: IN_PERSON, VIDEO',
      },
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: Object.values(APPOINTMENT_STATUSES),
        message: 'status must be one of: PENDING, CONFIRMED, CANCELLED, COMPLETED, NO_SHOW',
      },
      default: APPOINTMENT_STATUSES.PENDING,
    },
    // Phase 07: cancellation audit fields. Existing documents stay valid.
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancelledBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    cancellationReason: {
      type: String,
      enum: {
        values: [...Object.values(CANCELLATION_REASONS), null],
        message: 'cancellationReason must be one of the supported reasons',
      },
      default: null,
    },
    cancellationNote: {
      type: String,
      trim: true,
      maxlength: [300, 'cancellationNote must contain at most 300 characters'],
      default: null,
    },
  },
  {
    collection: 'appointments',
    timestamps: true,
  },
);

AppointmentSchema.pre('validate', function (this: HydratedDocument<IAppointment>) {
  if (this.startTime && this.endTime && !isLaterDate(this.endTime, this.startTime)) {
    this.invalidate('endTime', 'endTime must be later than startTime');
  }
});

// Doctor schedule / daily list queries.
AppointmentSchema.index({ doctorId: 1, startTime: 1 });
// Patient appointment history, newest first.
AppointmentSchema.index({ patientId: 1, startTime: -1 });
// Status reports and follow-up work (for example reminders for CONFIRMED visits).
AppointmentSchema.index({ status: 1, startTime: 1 });
// Date-range queries across all doctors and patients.
AppointmentSchema.index({ startTime: 1 });
// Database-level guard: at most one PENDING/CONFIRMED appointment per doctor and start time.
AppointmentSchema.index(
  { doctorId: 1, startTime: 1 },
  {
    name: 'unique_active_appointment_slot',
    unique: true,
    partialFilterExpression: { status: { $in: ['PENDING', 'CONFIRMED'] } },
  },
);

export const Appointment = model<IAppointment>('Appointment', AppointmentSchema);
