import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Doctor, Patient, User } from '../models/index.js';
import type { Role } from '../constants/roles.js';
import type { RegisterInput, LoginInput } from '../validators/auth.validators.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { signAccessToken } from '../utils/jwt.js';
import { hashPassword, verifyPassword } from '../utils/password.js';

/**
 * Pre-computed bcrypt hash used to keep login timing similar when the email
 * does not exist. This keeps account enumeration harder.
 */
const DUMMY_PASSWORD_HASH = '$2b$12$hpbrkrFoz91s82lAt2q/sO0GUB4/QOZwu6lxn5usQg.kafnyMH06K';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface PatientProfile {
  id: string;
  name: string;
  contact: string;
}

export interface DoctorProfile {
  id: string;
  specialty: string;
  experience: number;
  fees: number;
  availability: Array<{
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    slotDurationMinutes: number;
    isActive: boolean;
  }>;
}

export type PublicProfile = PatientProfile | DoctorProfile;

export interface AuthResult {
  user: PublicUser;
  profile: PublicProfile | null;
}

export interface IssuedSession {
  token: string;
  csrfToken: string;
  result: AuthResult;
}

type ProfileInput = Pick<
  RegisterInput,
  'role' | 'name' | 'contact' | 'specialty' | 'experience' | 'fees'
>;

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: number }).code === 11000);
}

/** MongoDB transactions need a replica set. Standalone servers answer with code 20 or a clear message. */
export function isTransactionUnsupported(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: number; codeName?: string; message?: string };
  if (candidate.code === 20 || candidate.codeName === 'IllegalOperation') return true;
  const message = String(candidate.message ?? '');
  return (
    /Transaction numbers are only allowed on a replica set member or mongos/i.test(message) ||
    /does not support transactions/i.test(message) ||
    /does not support retryable writes/i.test(message)
  );
}

function duplicateEmailError(): ApiError {
  return ApiError.conflict('An account with this email already exists', [
    { field: 'email', message: 'This email is already registered' },
  ]);
}

function toPublicUser(user: { _id: unknown; name: string; email: string; role: Role }): PublicUser {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

/** Create the Patient or Doctor profile for a new user and return its public shape. */
async function createProfile(
  userId: mongoose.Types.ObjectId,
  input: ProfileInput,
  session?: mongoose.ClientSession,
): Promise<PublicProfile> {
  const options = session ? { session } : {};

  if (input.role === 'PATIENT') {
    const patient = await new Patient({
      userId,
      name: input.name,
      contact: input.contact,
    }).save(options);
    return { id: String(patient._id), name: patient.name, contact: patient.contact };
  }

  const doctor = await new Doctor({
    userId,
    specialty: input.specialty,
    experience: input.experience,
    fees: input.fees,
    availability: [],
  }).save(options);

  return {
    id: String(doctor._id),
    specialty: doctor.specialty,
    experience: doctor.experience,
    fees: doctor.fees,
    availability: (doctor.availability ?? []).map((slot) => ({
      dayOfWeek: slot.dayOfWeek,
      startTime: slot.startTime,
      endTime: slot.endTime,
      slotDurationMinutes: slot.slotDurationMinutes,
      isActive: slot.isActive,
    })),
  };
}

/**
 * Register a PATIENT or DOCTOR account.
 *
 * The User document and the matching Patient or Doctor profile must both
 * succeed. On a replica set the writes run in one MongoDB transaction. On a
 * standalone server (no transactions) the profile write is rolled back by
 * deleting the new user if it fails.
 */
export async function registerAccount(input: RegisterInput): Promise<AuthResult> {
  const email = input.email.toLowerCase();

  const existing = await User.exists({ email });
  if (existing) {
    throw duplicateEmailError();
  }

  const passwordHash = await hashPassword(input.password);
  const userData = {
    name: input.name,
    email,
    role: input.role,
    isActive: true,
    passwordHash,
    tokenVersion: 0,
  };

  const session = await mongoose.startSession();

  try {
    const created = await session.withTransaction(async (): Promise<AuthResult> => {
      const [user] = await User.create([userData], { session });
      if (!user) {
        throw ApiError.internal('Registration did not complete');
      }
      const profile = await createProfile(user._id, input, session);
      return { user: toPublicUser(user), profile };
    });

    return created;
  } catch (error) {
    if (!isTransactionUnsupported(error)) {
      throw error;
    }

    // Fallback for standalone MongoDB: create the user, then the profile.
    // If profile creation fails, remove the user so no half-created account stays.
    let user: InstanceType<typeof User> | undefined;
    try {
      user = await new User(userData).save();
      const profile = await createProfile(user._id, input);
      return { user: toPublicUser(user), profile };
    } catch (fallbackError) {
      if (user) {
        try {
          await User.deleteOne({ _id: user._id });
        } catch (rollbackError) {
          logger.error('Registration rollback failed: could not delete user after profile failure', rollbackError);
        }
      }
      if (isDuplicateKeyError(fallbackError)) {
        throw duplicateEmailError();
      }
      throw fallbackError;
    }
  } finally {
    await session.endSession();
  }
}

/** Verify credentials and build a signed session. */
export async function loginAccount(input: LoginInput): Promise<IssuedSession> {
  const email = input.email.toLowerCase();
  const user = await User.findOne({ email }).select('+passwordHash +tokenVersion');

  if (!user || typeof user.passwordHash !== 'string') {
    // Constant-time-ish behaviour for unknown emails.
    await verifyPassword(input.password, DUMMY_PASSWORD_HASH);
    throw ApiError.unauthorized('Invalid email or password');
  }

  const passwordMatches = await verifyPassword(input.password, user.passwordHash);
  if (!passwordMatches) {
    throw ApiError.unauthorized('Invalid email or password');
  }

  if (!user.isActive) {
    throw ApiError.forbidden('Your account is inactive. Contact the hospital administrator.');
  }

  const token = signAccessToken({
    sub: String(user._id),
    role: user.role,
    email: user.email,
    tv: user.tokenVersion ?? 0,
  });
  const csrfToken = crypto.randomBytes(32).toString('hex');

  return {
    token,
    csrfToken,
    result: {
      user: toPublicUser(user),
      profile: await loadProfile(user._id, user.role),
    },
  };
}

/** Revoke all tokens of the user by increasing the stored token version. */
export async function revokeUserSessions(userId: string): Promise<void> {
  if (!mongoose.isValidObjectId(userId)) return;
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
}

async function loadProfile(userId: mongoose.Types.ObjectId, role: Role): Promise<PublicProfile | null> {
  if (role === 'PATIENT') {
    const patient = await Patient.findOne({ userId }).lean();
    if (!patient) return null;
    return { id: String(patient._id), name: patient.name, contact: patient.contact };
  }

  if (role === 'DOCTOR') {
    const doctor = await Doctor.findOne({ userId }).lean();
    if (!doctor) return null;
    return {
      id: String(doctor._id),
      specialty: doctor.specialty,
      experience: doctor.experience,
      fees: doctor.fees,
      availability: (doctor.availability ?? []).map((slot) => ({
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        slotDurationMinutes: slot.slotDurationMinutes,
        isActive: slot.isActive,
      })),
    };
  }

  return null;
}

/** Current authenticated user and profile. Never includes password hash or tokens. */
export async function getCurrentUser(userId: string): Promise<AuthResult> {
  if (!mongoose.isValidObjectId(userId)) {
    throw ApiError.unauthorized('Authentication token is invalid or expired');
  }
  const user = await User.findById(userId).lean();
  if (!user) {
    throw ApiError.unauthorized('Authentication token is invalid or expired');
  }
  return {
    user: toPublicUser(user),
    profile: await loadProfile(user._id, user.role),
  };
}
