import { Schema, model } from 'mongoose';
import type { IPatient } from '../types/database.types.js';
import { isValidContact, normalizeContact } from '../utils/databaseValidators.js';

/**
 * Patients collection: patient profile linked one-to-one to a User account.
 * Login credentials stay in the auth-related fields of the User, never here.
 * The service layer must check that the referenced user has the PATIENT role
 * (see `assertUserHasRole` in utils/databaseValidators.ts).
 */
const PatientSchema = new Schema<IPatient>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
      unique: true,
    },
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must contain at least 2 characters'],
      maxlength: [120, 'Name must contain at most 120 characters'],
    },
    contact: {
      type: String,
      required: [true, 'Contact is required'],
      trim: true,
      set: normalizeContact,
      validate: {
        validator: isValidContact,
        message: 'Contact must be a valid phone number with 7 to 15 digits',
      },
    },
  },
  {
    collection: 'patients',
    timestamps: true,
  },
);

// Patient lookup by contact for staff-assisted search. Not unique: families may share a number.
PatientSchema.index({ contact: 1 });

export const Patient = model<IPatient>('Patient', PatientSchema);
