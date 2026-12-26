import type { NextFunction, Request, Response } from 'express';
import { ZodError, type ZodType } from 'zod';
import { ApiError, type ErrorDetail } from '../utils/ApiError.js';

export interface RequestSchemas {
  body?: ZodType;
  params?: ZodType;
  query?: ZodType;
}

function formatZodIssues(error: ZodError): ErrorDetail[] {
  return error.issues.map((issue) => ({
    field: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

/**
 * Validate request parts with Zod. Parsed (and coerced) values replace the
 * original request values, so controllers receive typed and clean data.
 *
 * In Express 5, req.query is a read-only getter, so validated query and params
 * are redefined on the request object. Response headers are not affected.
 */
export function validate(schemas: RequestSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.body) {
        req.body = schemas.body.parse(req.body);
      }

      if (schemas.params) {
        const parsedParams = schemas.params.parse(req.params);
        Object.defineProperty(req, 'params', { value: parsedParams, writable: true, configurable: true });
      }

      if (schemas.query) {
        const parsedQuery = schemas.query.parse(req.query);
        Object.defineProperty(req, 'query', { value: parsedQuery, writable: true, configurable: true });
      }

      next();
    } catch (error) {
      if (error instanceof ZodError) {
        next(ApiError.unprocessable('Validation failed', formatZodIssues(error)));
        return;
      }
      next(error);
    }
  };
}
