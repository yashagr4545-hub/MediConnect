import { z } from 'zod';
import { parseIsoDate } from '../utils/date.js';

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;

/** POST /api/waitlist - join the waitlist for a doctor and UTC date. */
export const joinWaitlistBodySchema = z
  .object(
    {
      doctorId: z
        .string({ message: 'Enter a valid doctor ID' })
        .trim()
        .regex(OBJECT_ID_PATTERN, 'Enter a valid doctor ID'),
      date: z
        .string({ message: 'Select a date in YYYY-MM-DD format' })
        .trim()
        .refine((value) => parseIsoDate(value) !== null, 'Enter a valid date in YYYY-MM-DD format'),
    },
    { message: 'Enter the waitlist details' },
  )
  .strict();

export const waitlistEntryIdParamsSchema = z.object({
  entryId: z
    .string()
    .trim()
    .regex(OBJECT_ID_PATTERN, 'Enter a valid waitlist entry ID'),
});

export type JoinWaitlistBody = z.infer<typeof joinWaitlistBodySchema>;
