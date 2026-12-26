import { Types } from 'mongoose';
import { ApiError } from './ApiError.js';
import type { Role } from '../constants/roles.js';

/** Simple email format check. Normalization (trim + lowercase) is done by the schema. */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 24-hour time in HH:mm format, for example 09:30 or 18:00. */
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Contact value: optional leading +, then digits with spaces, dashes, dots or parentheses. */
export const CONTACT_PATTERN = /^\+?[0-9][0-9\s\-().]{5,19}$/;

/** A MongoDB ObjectId in its 24-character hexadecimal string form. */
export const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;

export function isValidObjectIdString(value: unknown): value is string {
  return typeof value === 'string' && OBJECT_ID_PATTERN.test(value);
}

export function isValidObjectId(value: unknown): value is Types.ObjectId | string {
  if (value instanceof Types.ObjectId) return true;
  return isValidObjectIdString(value);
}

/** Contact validation: allowed format plus 7 to 15 digits after removing separators. */
export function isValidContact(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!CONTACT_PATTERN.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

/** Remove repeated whitespace from a contact value without changing the digits. */
export function normalizeContact(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** True when both values are valid dates and end is strictly later than start. */
export function isLaterDate(end: Date, start: Date): boolean {
  if (!(end instanceof Date) || !(start instanceof Date)) return false;
  if (Number.isNaN(end.getTime()) || Number.isNaN(start.getTime())) return false;
  return end.getTime() > start.getTime();
}

/** Start of the UTC day for a date. Used to group waitlist entries and daily queues. */
export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** Throw a safe 400 error when a value is not a valid ObjectId. */
export function assertValidObjectId(value: unknown, fieldName = 'id'): asserts value is Types.ObjectId | string {
  if (!isValidObjectId(value)) {
    throw ApiError.badRequest(`Invalid ${fieldName}`, [
      { field: fieldName, message: `${fieldName} must be a valid ObjectId` },
    ]);
  }
}

/**
 * Application-level reference check: the user must exist and have the expected role.
 * Used before a Doctor (DOCTOR) or Patient (PATIENT) profile is created.
 */
export async function assertUserHasRole(
  userId: unknown,
  expectedRole: Role,
  fieldName = 'userId',
): Promise<void> {
  assertValidObjectId(userId, fieldName);
  const { User } = await import('../models/User.model.js');
  const user = await User.findById(userId).select('role').lean();

  if (!user) {
    throw ApiError.unprocessable(`Referenced user was not found`, [
      { field: fieldName, message: `${fieldName} does not reference an existing user` },
    ]);
  }

  if (user.role !== expectedRole) {
    throw ApiError.unprocessable(`Referenced user must have the ${expectedRole} role`, [
      { field: fieldName, message: `User role must be ${expectedRole}` },
    ]);
  }
}

/** Application-level reference check: the doctor profile must exist. */
export async function assertDoctorProfileExists(doctorId: unknown, fieldName = 'doctorId'): Promise<void> {
  assertValidObjectId(doctorId, fieldName);
  const { Doctor } = await import('../models/Doctor.model.js');
  const exists = await Doctor.exists({ _id: doctorId });
  if (!exists) {
    throw ApiError.unprocessable('Referenced doctor was not found', [
      { field: fieldName, message: `${fieldName} does not reference an existing doctor` },
    ]);
  }
}

/** Application-level reference check: the patient profile must exist. */
export async function assertPatientProfileExists(patientId: unknown, fieldName = 'patientId'): Promise<void> {
  assertValidObjectId(patientId, fieldName);
  const { Patient } = await import('../models/Patient.model.js');
  const exists = await Patient.exists({ _id: patientId });
  if (!exists) {
    throw ApiError.unprocessable('Referenced patient was not found', [
      { field: fieldName, message: `${fieldName} does not reference an existing patient` },
    ]);
  }
}

/** Application-level reference check: the appointment must exist. */
export async function assertAppointmentExists(appointmentId: unknown, fieldName = 'appointmentId'): Promise<void> {
  assertValidObjectId(appointmentId, fieldName);
  const { Appointment } = await import('../models/Appointment.model.js');
  const exists = await Appointment.exists({ _id: appointmentId });
  if (!exists) {
    throw ApiError.unprocessable('Referenced appointment was not found', [
      { field: fieldName, message: `${fieldName} does not reference an existing appointment` },
    ]);
  }
}
