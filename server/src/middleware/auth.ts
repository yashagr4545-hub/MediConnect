import type { NextFunction, Request, Response } from 'express';
import type { Role } from '../constants/roles.js';
import { User } from '../models/User.model.js';
import { ApiError } from '../utils/ApiError.js';
import { AUTH_COOKIE_NAME, readCookie } from '../utils/cookies.js';
import { verifyAccessToken } from '../utils/jwt.js';

/** Authenticated user attached to the request by the authenticate middleware. */
export interface AuthUser {
  id: string;
  role: Role;
  email?: string;
  name?: string;
  isActive?: boolean;
}

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim() || null;
}

/** Read the access token from the HttpOnly auth cookie, then from a Bearer header. */
export function extractAccessToken(req: Request): string | null {
  const cookieToken = readCookie(req, AUTH_COOKIE_NAME);
  if (cookieToken) return cookieToken;
  return extractBearerToken(req.headers.authorization);
}

/**
 * Require a valid JWT access token in the HttpOnly auth cookie (browser) or in
 * the "Authorization: Bearer <token>" header (non-browser clients).
 * The user is loaded from the database so the role and account status always
 * come from verified server-side data. Tokens issued before a logout are
 * rejected through the stored `tokenVersion`.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = extractAccessToken(req);

  if (!token) {
    next(ApiError.unauthorized('Authentication is required'));
    return;
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    // Do not reveal why the token failed (expired, bad signature, malformed).
    next(ApiError.unauthorized('Authentication token is invalid or expired'));
    return;
  }

  try {
    const user = await User.findById(payload.sub)
      .select('name email role isActive +tokenVersion')
      .lean();

    if (!user) {
      next(ApiError.unauthorized('Authentication token is invalid or expired'));
      return;
    }

    if ((user.tokenVersion ?? 0) !== (payload.tv ?? 0)) {
      next(ApiError.unauthorized('Session is no longer valid. Please log in again.'));
      return;
    }

    req.user = {
      id: String(user._id),
      role: user.role,
      email: user.email,
      name: user.name,
      isActive: user.isActive,
    };
    next();
  } catch {
    next(ApiError.unauthorized('Authentication token is invalid or expired'));
  }
}

/**
 * Reject inactive accounts. Use after authenticate. Account status comes from
 * the database record loaded by authenticate, never from the request body.
 */
export function requireActiveUser(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(ApiError.unauthorized('Authentication is required'));
    return;
  }

  if (req.user.isActive === false) {
    next(ApiError.forbidden('Your account is inactive. Contact the hospital administrator.'));
    return;
  }

  next();
}
