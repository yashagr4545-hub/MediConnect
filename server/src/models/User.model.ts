import { Schema, model } from 'mongoose';
import { ALL_ROLES } from '../constants/roles.js';
import type { IUser } from '../types/database.types.js';
import { EMAIL_PATTERN } from '../utils/databaseValidators.js';

/**
 * Users collection: account profile, role and authentication fields.
 * `passwordHash` stores a bcrypt hash only (never a plaintext password) and
 * `tokenVersion` is used to revoke issued tokens on logout. Both fields use
 * `select: false`, so they are excluded from normal queries and JSON output.
 */
const UserSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must contain at least 2 characters'],
      maxlength: [120, 'Name must contain at most 120 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      trim: true,
      lowercase: true,
      unique: true,
      maxlength: [254, 'Email must contain at most 254 characters'],
      match: [EMAIL_PATTERN, 'Email must be a valid email address'],
    },
    role: {
      type: String,
      required: [true, 'Role is required'],
      enum: {
        values: [...ALL_ROLES],
        message: 'Role must be one of: PATIENT, DOCTOR, ADMIN',
      },
      default: 'PATIENT',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    passwordHash: {
      type: String,
      select: false,
    },
    tokenVersion: {
      type: Number,
      default: 0,
      select: false,
      min: [0, 'tokenVersion cannot be negative'],
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: 'tokenVersion must be a whole number',
      },
    },
  },
  {
    collection: 'users',
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        const record = ret as { __v?: number; passwordHash?: string; tokenVersion?: number };
        delete record.__v;
        delete record.passwordHash;
        delete record.tokenVersion;
        return ret;
      },
    },
  },
);

export const User = model<IUser>('User', UserSchema);
