import type { Response } from 'express';
import type { ApiResponseBody } from '../types/api.js';
import type { ErrorDetail } from './ApiError.js';

/** Send a successful response with the standard API envelope. */
export function sendSuccess<T>(res: Response, statusCode: number, message: string, data?: T): Response {
  const body: ApiResponseBody<T> = { success: true, message, ...(data !== undefined ? { data } : {}) };
  return res.status(statusCode).json(body);
}

/** Send a non-standard failure that still carries data, for example a degraded health report. */
export function sendFailure<T>(
  res: Response,
  statusCode: number,
  message: string,
  options: { data?: T; errors?: ErrorDetail[]; stack?: string } = {},
): Response {
  const body: ApiResponseBody<T> = {
    success: false,
    message,
    ...(options.data !== undefined ? { data: options.data } : {}),
    ...(options.errors && options.errors.length > 0 ? { errors: options.errors } : {}),
    ...(options.stack ? { stack: options.stack } : {}),
  };
  return res.status(statusCode).json(body);
}
