import { z } from 'zod';
import {
  EMAIL_PATTERN,
  isValidContact,
  normalizeContact,
} from '../utils/databaseValidators.js';
import { parseIsoDate } from '../utils/date.js';

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

const objectIdField = (label: string, message: string) =>
  z
    .string({ message })
    .trim()
    .regex(OBJECT_ID_PATTERN, message)
    .describe(label);

const isoInstant = z
  .string({ message: 'Select a slot time' })
  .trim()
  .refine(
    (value) => ISO_INSTANT_PATTERN.test(value) && !Number.isNaN(Date.parse(value)),
    'Enter a valid date and time in ISO-8601 format',
  )
  .transform((value) => new Date(value));

/**
 * Appointment date is a strict UTC calendar date (YYYY-MM-DD). The booking
 * service checks that it matches the held slot and that it is not in the past.
 */
export const appointmentDateSchema = z
  .string({ message: 'Appointment date is required' })
  .trim()
  .min(1, 'Appointment date is required')
  .refine((value) => parseIsoDate(value) !== null, 'Enter a valid appointment date')
  .transform((value) => parseIsoDate(value) as Date);

const appointmentTypeSchema = z.enum(['IN_PERSON', 'VIDEO'], {
  message: 'Please select an appointment type.',
});

/**
 * Patient details are confirmation details for the booking form. They are
 * validated and normalized here; the appointment still links to the
 * authenticated patient profile through `patientId`.
 */
export const bookingPatientSchema = z
  .object(
    {
      name: z
        .string({ message: 'Enter your full name' })
        .trim()
        .min(1, 'Enter your full name')
        .min(2, 'Name must contain at least 2 characters')
        .max(120, 'Name must contain at most 120 characters'),
      email: z
        .string({ message: 'Enter your email address' })
        .trim()
        .toLowerCase()
        .min(1, 'Enter your email address')
        .max(254, 'Email must contain at most 254 characters')
        .regex(EMAIL_PATTERN, 'Enter a valid email address'),
      contact: z
        .string({ message: 'Enter your contact number' })
        .trim()
        .min(1, 'Enter your contact number')
        .refine(isValidContact, 'Please enter a valid contact number with 7 to 15 digits')
        .transform(normalizeContact),
    },
    { message: 'Enter your patient details' },
  )
  .strict();

/**
 * POST /api/slots/hold
 * Only doctorId and the exact slot start time are accepted. Availability,
 * fees and patient identity always come from server data, never the client.
 */
export const createSlotHoldSchema = z
  .object({
    doctorId: objectIdField('doctorId', 'Enter a valid doctor ID'),
    startTime: isoInstant,
  })
  .strict();

export const holdIdParamsSchema = z.object({
  holdId: objectIdField('holdId', 'Enter a valid hold ID'),
});

/**
 * POST /api/appointments - convert an owned hold into an appointment.
 *
 * The client sends the selected doctor, date, type and patient confirmation
 * details. Every value is checked again on the server: the hold determines the
 * real doctor, date, start time and duration. Start/end times, status and any
 * other unexpected fields are rejected by `.strict()`.
 */
export const createAppointmentSchema = z
  .object(
    {
      holdId: objectIdField('holdId', 'Enter a valid hold ID'),
      doctorId: objectIdField('doctorId', 'Enter a valid doctor ID'),
      appointmentDate: appointmentDateSchema,
      type: appointmentTypeSchema,
      patient: bookingPatientSchema,
    },
    { message: 'Enter the booking details' },
  )
  .strict();

export type CreateSlotHoldBody = z.infer<typeof createSlotHoldSchema>;
export type HoldIdParams = z.infer<typeof holdIdParamsSchema>;
export type BookingPatientDetails = z.infer<typeof bookingPatientSchema>;
export type CreateAppointmentBody = z.infer<typeof createAppointmentSchema>;
