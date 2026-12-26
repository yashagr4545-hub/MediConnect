import { z } from 'zod';
import { CANCELLATION_REASONS } from '../types/database.types.js';
import { parseIsoDate } from '../utils/date.js';

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;
const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 10;

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}

const objectIdField = (message: string) =>
  z
    .string({ message })
    .trim()
    .regex(OBJECT_ID_PATTERN, message);

const optionalObjectId = (message: string) =>
  z.preprocess(emptyToUndefined, objectIdField(message).optional());

const optionalText = (max: number, label: string) =>
  z.preprocess(
    emptyToUndefined,
    z.string().trim().max(max, `${label} must contain at most ${max} characters`).optional(),
  );

const dateOnly = z
  .string({ message: 'Select a date in YYYY-MM-DD format' })
  .trim()
  .refine((value) => parseIsoDate(value) !== null, 'Enter a valid date in YYYY-MM-DD format');

const optionalDateOnly = z.preprocess(emptyToUndefined, dateOnly.optional());

const pageField = z.preprocess(
  emptyToUndefined,
  z.coerce
    .number({ message: 'page must be a number' })
    .int('page must be a whole number')
    .min(1, 'page must be at least 1')
    .default(1),
);

const limitField = z.preprocess(
  emptyToUndefined,
  z.coerce
    .number({ message: 'limit must be a number' })
    .int('limit must be a whole number')
    .min(1, 'limit must be at least 1')
    .max(MAX_PAGE_SIZE, `limit cannot be more than ${MAX_PAGE_SIZE}`)
    .default(DEFAULT_PAGE_SIZE),
);

const appointmentTypeField = z.enum(['IN_PERSON', 'VIDEO'], {
  message: 'type must be one of: IN_PERSON, VIDEO',
});

const appointmentStatusField = z.enum(['PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'], {
  message: 'status must be one of: PENDING, CONFIRMED, CANCELLED, COMPLETED, NO_SHOW',
});

function addDateRangeChecks(
  values: { dateFrom?: string; dateTo?: string },
  ctx: z.RefinementCtx,
  fromField: 'dateFrom' | 'from' = 'dateFrom',
  toField: 'dateTo' | 'to' = 'dateTo',
): void {
  if (values.dateFrom && values.dateTo) {
    const from = parseIsoDate(values.dateFrom);
    const to = parseIsoDate(values.dateTo);
    if (from && to && to.getTime() < from.getTime()) {
      ctx.addIssue({
        code: 'custom',
        path: [toField],
        message: 'End date must be on or after the start date',
      });
    }
  }
  void fromField;
}

/** Params for PATCH /api/appointments/:appointmentId/cancel */
export const appointmentIdParamsSchema = z.object({
  appointmentId: objectIdField('Enter a valid appointment ID'),
});

/** Body for PATCH /api/appointments/:appointmentId/cancel */
export const cancelAppointmentBodySchema = z
  .object(
    {
      reason: z.preprocess(
        emptyToUndefined,
        z
          .enum(Object.values(CANCELLATION_REASONS) as [string, ...string[]], {
            message:
              'reason must be one of: SCHEDULE_CONFLICT, PERSONAL_REASONS, FEELING_BETTER, FOUND_ANOTHER_DOCTOR, OTHER',
          })
          .optional(),
      ),
      note: z.preprocess(
        emptyToUndefined,
        z.string().trim().max(300, 'Cancellation note must contain at most 300 characters').optional(),
      ),
    },
    { message: 'Enter valid cancellation details' },
  )
  .strict()
  .superRefine((values, ctx) => {
    if (values.note && values.reason !== 'OTHER') {
      ctx.addIssue({
        code: 'custom',
        path: ['note'],
        message: 'Add an explanation only when the reason is Other',
      });
    }
  });

/** Query for GET /api/appointments/me */
export const patientAppointmentsQuerySchema = z.object({
  filter: z.preprocess(
    emptyToUndefined,
    z.enum(['upcoming', 'past', 'cancelled', 'all']).default('all'),
  ),
  type: z.preprocess(emptyToUndefined, appointmentTypeField.optional()),
  search: optionalText(100, 'search'),
  page: pageField,
  limit: limitField,
  sort: z.preprocess(emptyToUndefined, z.enum(['asc', 'desc']).optional()),
});

/** Query for GET /api/doctor/appointments */
export const doctorAppointmentsQuerySchema = z
  .object({
    filter: z.preprocess(
      emptyToUndefined,
      z.enum(['today', 'upcoming', 'past', 'cancelled', 'all']).default('today'),
    ),
    dateFrom: optionalDateOnly,
    dateTo: optionalDateOnly,
    page: pageField,
    limit: limitField,
    sortOrder: z.preprocess(emptyToUndefined, z.enum(['asc', 'desc']).default('asc')),
  })
  .superRefine((values, ctx) => addDateRangeChecks(values, ctx));

/** Query for GET /api/admin/appointments */
export const adminAppointmentsQuerySchema = z
  .object({
    status: z.preprocess(emptyToUndefined, appointmentStatusField.optional()),
    type: z.preprocess(emptyToUndefined, appointmentTypeField.optional()),
    doctorId: optionalObjectId('Enter a valid doctor ID'),
    patientId: optionalObjectId('Enter a valid patient ID'),
    specialty: optionalText(100, 'specialty'),
    dateFrom: optionalDateOnly,
    dateTo: optionalDateOnly,
    search: optionalText(100, 'search'),
    page: pageField,
    limit: limitField,
    sortBy: z.preprocess(
      emptyToUndefined,
      z.enum(['startTime', 'createdAt', 'status']).default('startTime'),
    ),
    sortOrder: z.preprocess(emptyToUndefined, z.enum(['asc', 'desc']).default('desc')),
  })
  .superRefine((values, ctx) => addDateRangeChecks(values, ctx));

export type AppointmentIdParams = z.infer<typeof appointmentIdParamsSchema>;
export type CancelAppointmentBody = z.infer<typeof cancelAppointmentBodySchema>;
export type PatientAppointmentsQuery = z.infer<typeof patientAppointmentsQuerySchema>;
export type DoctorAppointmentsQuery = z.infer<typeof doctorAppointmentsQuerySchema>;
export type AdminAppointmentsQuery = z.infer<typeof adminAppointmentsQuerySchema>;
