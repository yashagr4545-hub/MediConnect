import { z } from 'zod';
import { EMAIL_PATTERN, isValidContact } from '../utils/databaseValidators.js';

/**
 * Password policy: 8 to 72 characters (bcrypt input limit), at least one
 * letter and at least one number. Messages are written for the person filling
 * in the form and are shown next to the matching field.
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;

export function passwordIssue(value: string): string | null {
  if (value.length < PASSWORD_MIN_LENGTH) {
    return `Password must contain at least ${PASSWORD_MIN_LENGTH} characters`;
  }
  if (value.length > PASSWORD_MAX_LENGTH) {
    return `Password must contain at most ${PASSWORD_MAX_LENGTH} characters`;
  }
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    return 'Password must contain at least one letter and one number';
  }
  return null;
}

const nameSchema = z
  .string()
  .trim()
  .min(2, 'Enter your full name (at least 2 characters)')
  .max(120, 'Name must contain at most 120 characters');

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email must contain at most 254 characters')
  .regex(EMAIL_PATTERN, 'Enter a valid email address');

const contactSchema = z
  .string()
  .trim()
  .refine(isValidContact, 'Enter a valid phone number with 7 to 15 digits');

const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must contain at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must contain at most ${PASSWORD_MAX_LENGTH} characters`)
  .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), {
    message: 'Password must contain at least one letter and one number',
  });

/** Publicly selectable roles. ADMIN can never be chosen through registration. */
export const REGISTRATION_ROLES = ['PATIENT', 'DOCTOR'] as const;
export type RegistrationRole = (typeof REGISTRATION_ROLES)[number];

const baseRegisterShape = {
  name: nameSchema,
  email: emailSchema,
  contact: contactSchema,
  password: passwordSchema,
  confirmPassword: z.string().min(1, 'Confirm your password'),
  role: z.enum(['PATIENT', 'DOCTOR'], {
    message: 'Choose an account type: Patient or Doctor',
  }),
  specialty: z.string().trim().max(100, 'Specialty must contain at most 100 characters').optional(),
  experience: z
    .number({ message: 'Enter years of experience as a number' })
    .min(0, 'Experience cannot be negative')
    .max(80, 'Experience cannot be more than 80 years')
    .optional(),
  fees: z
    .number({ message: 'Enter consultation fees as a number' })
    .min(0, 'Consultation fees cannot be negative')
    .max(1_000_000, 'Consultation fees cannot be more than 1000000')
    .optional(),
  termsAccepted: z.literal(true, {
    message: 'You must accept the Terms of Use and Privacy Policy',
  }),
};

export const registerSchema = z.object(baseRegisterShape).superRefine((values, ctx) => {
  if (values.password !== values.confirmPassword) {
    ctx.addIssue({
      code: 'custom',
      path: ['confirmPassword'],
      message: 'Passwords do not match',
    });
  }

  if (values.role === 'DOCTOR') {
    if (!values.specialty || values.specialty.length < 2) {
      ctx.addIssue({
        code: 'custom',
        path: ['specialty'],
        message: 'Enter your medical specialty (at least 2 characters)',
      });
    }
    if (values.experience === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['experience'],
        message: 'Enter your years of experience',
      });
    }
    if (values.fees === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['fees'],
        message: 'Enter your consultation fees',
      });
    }
  }
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(PASSWORD_MAX_LENGTH, 'Password is too long'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
