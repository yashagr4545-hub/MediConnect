import { z } from 'zod';
import { parseIsoDate } from '../utils/date.js';

/** Maximum page size for the doctor listing. Prevents excessive database work. */
export const MAX_DOCTOR_PAGE_SIZE = 50;
export const DEFAULT_DOCTOR_PAGE_SIZE = 10;

export const SORT_FIELDS = ['recommended', 'experience', 'fees', 'name'] as const;
export type SortField = (typeof SORT_FIELDS)[number];

export const SORT_ORDERS = ['asc', 'desc'] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}

const optionalText = (max: number, label: string) =>
  z.preprocess(
    emptyToUndefined,
    z.string().trim().max(max, `${label} must contain at most ${max} characters`).optional(),
  );

const optionalNumber = (label: string, min: number, max: number) =>
  z.preprocess(
    emptyToUndefined,
    z.coerce
      .number({ message: `${label} must be a number` })
      .min(min, `${label} cannot be less than ${min}`)
      .max(max, `${label} cannot be more than ${max}`)
      .optional(),
  );

const dateOnly = z
  .string({ message: 'Select a date in YYYY-MM-DD format' })
  .trim()
  .refine((value) => parseIsoDate(value) !== null, 'Enter a valid date in YYYY-MM-DD format');

export const doctorListQuerySchema = z
  .object({
    page: z.preprocess(
      emptyToUndefined,
      z.coerce
        .number({ message: 'page must be a number' })
        .int('page must be a whole number')
        .min(1, 'page must be at least 1')
        .default(1),
    ),
    limit: z.preprocess(
      emptyToUndefined,
      z.coerce
        .number({ message: 'limit must be a number' })
        .int('limit must be a whole number')
        .min(1, 'limit must be at least 1')
        .max(MAX_DOCTOR_PAGE_SIZE, `limit cannot be more than ${MAX_DOCTOR_PAGE_SIZE}`)
        .default(DEFAULT_DOCTOR_PAGE_SIZE),
    ),
    search: optionalText(100, 'search'),
    name: optionalText(100, 'name'),
    specialty: optionalText(100, 'specialty'),
    date: z.preprocess(emptyToUndefined, dateOnly.optional()),
    available: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).optional()),
    minFees: optionalNumber('minFees', 0, 1_000_000),
    maxFees: optionalNumber('maxFees', 0, 1_000_000),
    minExperience: optionalNumber('minExperience', 0, 80),
    sortBy: z.preprocess(emptyToUndefined, z.enum(SORT_FIELDS).default('recommended')),
    sortOrder: z.preprocess(emptyToUndefined, z.enum(SORT_ORDERS).optional()),
  })
  .superRefine((values, ctx) => {
    if (values.minFees !== undefined && values.maxFees !== undefined && values.minFees > values.maxFees) {
      ctx.addIssue({
        code: 'custom',
        path: ['minFees'],
        message: 'Minimum fees cannot be more than maximum fees',
      });
    }
    if (values.available !== undefined && !values.date) {
      ctx.addIssue({
        code: 'custom',
        path: ['available'],
        message: 'Select a date to filter by availability',
      });
    }
  });

export type DoctorListQuery = z.infer<typeof doctorListQuerySchema>;

export const doctorIdParamsSchema = z.object({
  doctorId: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{24}$/, 'Enter a valid doctor ID'),
});

export const doctorSlotsQuerySchema = z.object({
  date: dateOnly,
});

export type DoctorSlotsQuery = z.infer<typeof doctorSlotsQuerySchema>;

/** Maximum number of UTC days returned by one availability request. */
export const MAX_AVAILABILITY_RANGE_DAYS = 31;

/**
 * GET /api/doctors/:doctorId/availability
 * Accepts either `date` or a `from`/`to` range (defaults to today UTC).
 */
export const doctorAvailabilityQuerySchema = z
  .object({
    date: z.preprocess(emptyToUndefined, dateOnly.optional()),
    from: z.preprocess(emptyToUndefined, dateOnly.optional()),
    to: z.preprocess(emptyToUndefined, dateOnly.optional()),
  })
  .superRefine((values, ctx) => {
    if (values.date && (values.from || values.to)) {
      ctx.addIssue({
        code: 'custom',
        path: ['date'],
        message: 'Use either date or from/to, not both',
      });
    }
    if (values.to && !values.from) {
      ctx.addIssue({
        code: 'custom',
        path: ['from'],
        message: 'Enter a start date when to is provided',
      });
    }
  });

export type DoctorAvailabilityQuery = z.infer<typeof doctorAvailabilityQuerySchema>;
