import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Global rate limiter for /api routes.
 * Limits are configured with API_RATE_LIMIT_WINDOW_MS and API_RATE_LIMIT_MAX.
 * Future authentication routes can add stricter dedicated limiters.
 */
export const apiRateLimiter = rateLimit({
  windowMs: env.API_RATE_LIMIT_WINDOW_MS,
  limit: env.API_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(ApiError.tooManyRequests());
  },
});

/** Stricter limiter for login attempts (per IP). */
export const loginRateLimiter = rateLimit({
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(ApiError.tooManyRequests('Too many login attempts. Please try again later.'));
  },
});

/** Stricter limiter for registration attempts (per IP). */
export const registerRateLimiter = rateLimit({
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  limit: env.REGISTER_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(ApiError.tooManyRequests('Too many registration attempts. Please try again later.'));
  },
});

/** Per-patient limiter for slot hold creation. Requires authenticate first. */
export const holdRateLimiter = rateLimit({
  windowMs: env.SLOT_HOLD_RATE_LIMIT_WINDOW_MS,
  limit: env.SLOT_HOLD_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? ''),
  handler: (_req, _res, next) => {
    next(ApiError.tooManyRequests('Too many slot hold requests. Please wait and try again.'));
  },
});

/** Per-patient limiter for appointment booking. Requires authenticate first. */
export const appointmentRateLimiter = rateLimit({
  windowMs: env.SLOT_HOLD_RATE_LIMIT_WINDOW_MS,
  limit: env.APPOINTMENT_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? ''),
  handler: (_req, _res, next) => {
    next(ApiError.tooManyRequests('Too many booking requests. Please wait and try again.'));
  },
});
