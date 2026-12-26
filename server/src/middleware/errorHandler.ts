import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { ApiError } from '../utils/ApiError.js';
import { sendFailure } from '../utils/apiResponse.js';
import { isDevelopment } from '../config/env.js';
import { logger } from '../utils/logger.js';

/**
 * Central error handler. Must be registered last.
 * - Operational errors (ApiError) return their safe message and details.
 * - Mongoose validation, cast and duplicate-key errors return safe messages.
 * - Unknown errors return a generic 500 message.
 * - Stack traces are included in development only, never in production.
 * - Logs contain only the method, path and message, never request bodies,
 *   credentials or tokens. Raw database errors are never sent to the client.
 */
export function errorHandler(error: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof ApiError) {
    if (error.statusCode >= 500) {
      logger.error(`${req.method} ${req.path} -> ${error.statusCode}: ${error.message}`);
    }
    sendFailure(res, error.statusCode, error.message, {
      ...(error.details && error.details.length > 0 ? { errors: error.details } : {}),
    });
    return;
  }

  // Mongoose schema validation failure.
  if (error instanceof mongoose.Error.ValidationError) {
    const details = Object.values(error.errors).map((validationError) => ({
      field: validationError.path,
      message: validationError.message,
    }));
    sendFailure(res, 422, 'Validation failed', { errors: details });
    return;
  }

  // Invalid ObjectId or other value that cannot be cast to the field type.
  if (error instanceof mongoose.Error.CastError) {
    sendFailure(res, 400, `Invalid value for ${error.path || 'request field'}`);
    return;
  }

  // Unique index conflict. Do not return index names or document values.
  const maybeDatabaseError = error as { code?: unknown } | null;
  if (maybeDatabaseError && maybeDatabaseError.code === 11000) {
    sendFailure(res, 409, 'A record with the same unique value already exists');
    return;
  }

  // Handle body-parser errors, for example malformed JSON or payload too large.
  const maybeHttpError = error as { status?: unknown; type?: unknown } | null;
  if (maybeHttpError && typeof maybeHttpError.status === 'number' && maybeHttpError.status >= 400 && maybeHttpError.status < 500) {
    const message = maybeHttpError.type === 'entity.too.large' ? 'Request body is too large' : 'Invalid request body';
    sendFailure(res, maybeHttpError.status, message);
    return;
  }

  // Unknown error: log internal details on the server only.
  const message = error instanceof Error ? error.message : 'Unknown error';
  logger.error(`Unhandled error on ${req.method} ${req.path}: ${message}`, error);

  sendFailure(res, 500, 'An unexpected server error occurred', {
    ...(isDevelopment && error instanceof Error && error.stack ? { stack: error.stack } : {}),
  });
}
