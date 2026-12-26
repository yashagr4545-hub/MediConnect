import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../utils/ApiError.js';
import { AUTH_COOKIE_NAME, CSRF_COOKIE_NAME, CSRF_HEADER_NAME, readCookie } from '../utils/cookies.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Double-submit cookie CSRF protection for cookie-authenticated requests.
 * Only requests that carry the auth cookie and use a state-changing method are
 * checked. Requests authenticated with a Bearer token (non-browser clients) are
 * not affected, because browsers never attach that header automatically.
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  if (!readCookie(req, AUTH_COOKIE_NAME)) {
    next();
    return;
  }

  const cookieValue = readCookie(req, CSRF_COOKIE_NAME);
  const headerValue = req.headers[CSRF_HEADER_NAME];

  if (!cookieValue || typeof headerValue !== 'string' || headerValue !== cookieValue) {
    next(ApiError.forbidden('Invalid or missing CSRF token'));
    return;
  }

  next();
}
