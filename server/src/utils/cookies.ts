import type { Request, Response, CookieOptions } from 'express';
import { env, isProduction } from '../config/env.js';

/**
 * Cookie-based authentication session.
 *
 * - AUTH_COOKIE holds the signed JWT access token. It is HttpOnly, so client
 *   JavaScript can never read it, and it is sent automatically with every API
 *   request (Axios uses withCredentials: true).
 * - CSRF_COOKIE holds a random value that is readable by the client. For every
 *   state-changing request that carries the auth cookie, the client must echo
 *   this value in the X-CSRF-Token header (double-submit cookie pattern).
 */
export const AUTH_COOKIE_NAME = 'mc_auth';
export const CSRF_COOKIE_NAME = 'mc_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

/** Parse a simple duration string such as "1h", "15m", "7d" or "3600s" to milliseconds. */
export function parseDurationMs(value: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i.exec(value.trim());
  if (!match) return 60 * 60 * 1000;
  const amount = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();
  const factor: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  const result = amount * (factor[unit] ?? 1000);
  return Number.isFinite(result) && result > 0 ? Math.floor(result) : 60 * 60 * 1000;
}

function baseCookieOptions(): CookieOptions {
  return {
    secure: isProduction,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/',
  };
}

/** Read one cookie value from the raw Cookie header. */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;

  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (key !== name) continue;
    const rawValue = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return undefined;
}

/** Set the HttpOnly auth cookie and the readable CSRF cookie. */
export function setAuthCookies(res: Response, token: string, csrfToken: string): void {
  const maxAge = parseDurationMs(env.JWT_EXPIRES_IN);
  res.cookie(AUTH_COOKIE_NAME, token, { ...baseCookieOptions(), httpOnly: true, maxAge });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, { ...baseCookieOptions(), httpOnly: false, maxAge });
}

/** Clear both cookies with matching options so browsers remove them reliably. */
export function clearAuthCookies(res: Response): void {
  res.clearCookie(AUTH_COOKIE_NAME, { ...baseCookieOptions(), httpOnly: true });
  res.clearCookie(CSRF_COOKIE_NAME, { ...baseCookieOptions(), httpOnly: false });
}
