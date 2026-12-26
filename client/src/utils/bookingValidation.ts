import type { AppointmentType } from '../types/booking';
import { isPastIsoDate, isValidIsoDate } from './date';
import { validateContact, validateEmail, validateName } from './validation';

/**
 * Client-side validation for the appointment booking form.
 * The rules mirror the server validators; the server checks every value again.
 * Existing registration validators are reused for name, email and contact.
 */

export const BOOKING_APPOINTMENT_TYPES = ['IN_PERSON', 'VIDEO'] as const;

export type BookingFieldKey = 'type' | 'appointmentDate' | 'name' | 'email' | 'contact';

export const BOOKING_VALIDATION_ORDER: BookingFieldKey[] = [
  'type',
  'appointmentDate',
  'name',
  'email',
  'contact',
];

export const BOOKING_FIELD_IDS: Record<BookingFieldKey, string> = {
  type: 'booking-type-IN_PERSON',
  appointmentDate: 'booking-date',
  name: 'booking-patient-name',
  email: 'booking-patient-email',
  contact: 'booking-patient-contact',
};

/** Map a server validation field path to a booking form field. */
export const SERVER_FIELD_TO_BOOKING_FIELD: Record<string, BookingFieldKey> = {
  type: 'type',
  appointmentDate: 'appointmentDate',
  'patient.name': 'name',
  'patient.email': 'email',
  'patient.contact': 'contact',
};

/** Map a booking form field to its server validation field path. */
export const BOOKING_FIELD_TO_SERVER_FIELD: Record<BookingFieldKey, string> = {
  type: 'type',
  appointmentDate: 'appointmentDate',
  name: 'patient.name',
  email: 'patient.email',
  contact: 'patient.contact',
};

export function isSupportedAppointmentType(value: string): value is AppointmentType {
  return (BOOKING_APPOINTMENT_TYPES as readonly string[]).includes(value);
}

export function validateAppointmentType(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return 'Please select an appointment type.';
  if (!isSupportedAppointmentType(trimmed)) return 'Please select a supported appointment type.';
  return null;
}

/**
 * The appointment date must be present, valid, not in the past, and match the
 * UTC calendar date of the active hold. Patients cannot pick an unrelated date.
 */
export function validateAppointmentDate(
  date: string,
  holdStartTime: string,
  now: Date = new Date(),
): string | null {
  const value = date.trim();
  if (!value) return 'Appointment date is required.';
  if (!isValidIsoDate(value)) return 'Enter a valid appointment date.';
  const holdStart = new Date(holdStartTime);
  if (Number.isNaN(holdStart.getTime())) return 'Enter a valid appointment date.';
  const holdDate = holdStart.toISOString().slice(0, 10);
  if (value !== holdDate) return 'Appointment date must match your held slot.';
  const today = now.toISOString().slice(0, 10);
  if (value < today || isPastIsoDate(value)) return 'Select today or a later date.';
  return null;
}

export function validateBookingPatientName(value: string): string | null {
  return validateName(value);
}

export function validateBookingPatientEmail(value: string): string | null {
  return validateEmail(value);
}

export function validateBookingPatientContact(value: string): string | null {
  return validateContact(value);
}
