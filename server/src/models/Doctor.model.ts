import { Schema, model, type HydratedDocument } from 'mongoose';
import {
  DAYS_OF_WEEK,
  type IDoctor,
  type IDoctorAvailability,
} from '../types/database.types.js';
import { TIME_PATTERN } from '../utils/databaseValidators.js';

/**
 * One weekly availability schedule of a doctor. A doctor can have several
 * schedules (for example one per day, or split morning/evening shifts).
 */
const AvailabilitySchema = new Schema<IDoctorAvailability>(
  {
    dayOfWeek: {
      type: Number,
      required: [true, 'dayOfWeek is required'],
      enum: {
        values: [...DAYS_OF_WEEK],
        message: 'dayOfWeek must be between 0 (Sunday) and 6 (Saturday)',
      },
    },
    startTime: {
      type: String,
      required: [true, 'startTime is required'],
      trim: true,
      match: [TIME_PATTERN, 'startTime must use HH:mm format (24-hour)'],
    },
    endTime: {
      type: String,
      required: [true, 'endTime is required'],
      trim: true,
      match: [TIME_PATTERN, 'endTime must use HH:mm format (24-hour)'],
    },
    slotDurationMinutes: {
      type: Number,
      required: [true, 'slotDurationMinutes is required'],
      min: [5, 'slotDurationMinutes must be at least 5'],
      max: [240, 'slotDurationMinutes must be at most 240'],
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: 'slotDurationMinutes must be a whole number',
      },
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { _id: false },
);

const DoctorSchema = new Schema<IDoctor>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
      unique: true,
    },
    specialty: {
      type: String,
      required: [true, 'Specialty is required'],
      trim: true,
      minlength: [2, 'Specialty must contain at least 2 characters'],
      maxlength: [100, 'Specialty must contain at most 100 characters'],
    },
    experience: {
      type: Number,
      default: 0,
      min: [0, 'Experience cannot be negative'],
      max: [80, 'Experience cannot be more than 80 years'],
      validate: {
        validator: (value: number) => Number.isFinite(value),
        message: 'Experience must be a valid number',
      },
    },
    fees: {
      type: Number,
      default: 0,
      min: [0, 'Fees cannot be negative'],
      max: [1_000_000, 'Fees cannot be more than 1000000'],
      validate: {
        validator: (value: number) => Number.isFinite(value),
        message: 'Fees must be a valid number',
      },
    },
    availability: {
      type: [AvailabilitySchema],
      default: [],
    },
    // Optional public profile details. Older documents without these fields stay valid.
    biography: {
      type: String,
      trim: true,
      maxlength: [1000, 'Biography must contain at most 1000 characters'],
    },
    qualifications: {
      type: [{ type: String, trim: true, maxlength: 120 }],
      default: undefined,
    },
    languages: {
      type: [{ type: String, trim: true, maxlength: 60 }],
      default: undefined,
    },
    profileImageUrl: {
      type: String,
      trim: true,
      maxlength: [500, 'profileImageUrl must contain at most 500 characters'],
      validate: {
        validator: (value: string) => /^https?:\/\/\S+$/i.test(value),
        message: 'profileImageUrl must be an http(s) URL',
      },
    },
    clinicLocation: {
      type: String,
      trim: true,
      maxlength: [200, 'Clinic location must contain at most 200 characters'],
    },
  },
  {
    collection: 'doctors',
    timestamps: true,
  },
);

DoctorSchema.pre('validate', function (this: HydratedDocument<IDoctor>) {
  if (!Array.isArray(this.availability)) return;
  this.availability.forEach((slot, index) => {
    const start = slot.startTime;
    const end = slot.endTime;
    if (
      typeof start === 'string' &&
      typeof end === 'string' &&
      TIME_PATTERN.test(start) &&
      TIME_PATTERN.test(end) &&
      end <= start
    ) {
      this.invalidate('availability', `availability[${index}].endTime must be later than startTime`);
    }
  });
});

// Doctor search by specialty. `userId_1` is unique and created from the field definition.
DoctorSchema.index({ specialty: 1 });
// Sorting the doctor listing by consultation fees and experience.
DoctorSchema.index({ fees: 1 });
DoctorSchema.index({ experience: -1 });
// Date filtering: find doctors who work on a weekday.
DoctorSchema.index({ 'availability.dayOfWeek': 1 });

export const Doctor = model<IDoctor>('Doctor', DoctorSchema);
