import dotenv from 'dotenv';
import { z } from 'zod';

// Load server/.env into process.env. Existing process variables take priority.
dotenv.config({ quiet: true });

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGODB_URI: z.string().trim().min(1).optional(),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must contain at least 32 characters'),
    JWT_EXPIRES_IN: z.string().trim().min(1).default('1h'),
    CLIENT_URL: z.string().trim().min(1).default('http://localhost:5173'),
    API_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    API_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    REGISTER_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    // Slot hold lifetime. Production must keep the standard five minutes.
    SLOT_HOLD_DURATION_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(300_000),
    SLOT_HOLD_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(10 * 60 * 1000),
    SLOT_HOLD_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
    APPOINTMENT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    // Phase 07: patients can cancel until this many minutes before start.
    CANCELLATION_CUTOFF_MINUTES: z.coerce.number().int().min(0).max(43_200).default(60),
    // Phase 07: how long a waitlist offer stays open for the patient.
    WAITLIST_OFFER_WINDOW_MINUTES: z.coerce.number().int().min(1).max(10_080).default(30),
  })
  .superRefine((values, ctx) => {
    if (values.NODE_ENV === 'production' && !values.MONGODB_URI) {
      ctx.addIssue({
        code: 'custom',
        path: ['MONGODB_URI'],
        message: 'MONGODB_URI is required when NODE_ENV is production',
      });
    }
    if (values.NODE_ENV === 'production' && values.SLOT_HOLD_DURATION_MS !== 300_000) {
      ctx.addIssue({
        code: 'custom',
        path: ['SLOT_HOLD_DURATION_MS'],
        message: 'SLOT_HOLD_DURATION_MS must be 300000 in production',
      });
    }
  });

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  const problems = parsedEnv.error.issues
    .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');
  // Fail fast: a misconfigured server must not start with unsafe defaults.
  throw new Error(`Invalid server environment configuration:\n${problems}\nCopy server/.env.example to server/.env and set the values.`);
}

export const env = Object.freeze(parsedEnv.data);

export type Env = typeof env;
export type NodeEnvironment = Env['NODE_ENV'];

export const isProduction = env.NODE_ENV === 'production';
export const isDevelopment = env.NODE_ENV === 'development';
export const isTest = env.NODE_ENV === 'test';
