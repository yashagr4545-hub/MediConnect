import type { Request, Response } from 'express';
import { sendSuccess } from '../utils/apiResponse.js';
import { setAuthCookies, clearAuthCookies } from '../utils/cookies.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { extractAccessToken } from '../middleware/auth.js';
import {
  getCurrentUser,
  loginAccount,
  registerAccount,
  revokeUserSessions,
} from '../services/auth.service.js';
import type { LoginInput, RegisterInput } from '../validators/auth.validators.js';

/** POST /api/auth/register - create a PATIENT or DOCTOR account and profile. */
export async function register(req: Request, res: Response): Promise<void> {
  const result = await registerAccount(req.body as RegisterInput);
  sendSuccess(res, 201, 'Account created successfully. You can now log in.', result);
}

/** POST /api/auth/login - verify credentials and start a cookie session. */
export async function login(req: Request, res: Response): Promise<void> {
  const { token, csrfToken, result } = await loginAccount(req.body as LoginInput);
  setAuthCookies(res, token, csrfToken);
  sendSuccess(res, 200, 'Logged in successfully', result);
}

/**
 * POST /api/auth/logout - revoke all issued tokens of the user (token version
 * bump) and clear the auth cookies. Safe to call repeatedly or without a session.
 */
export async function logout(req: Request, res: Response): Promise<void> {
  const token = extractAccessToken(req);
  if (token) {
    try {
      const payload = verifyAccessToken(token);
      await revokeUserSessions(payload.sub);
    } catch {
      // Invalid or expired token: there is nothing to revoke. Still clear cookies.
    }
  }
  clearAuthCookies(res);
  sendSuccess(res, 200, 'Logged out successfully');
}

/** GET /api/auth/me - return the current user and profile from the database. */
export async function me(req: Request, res: Response): Promise<void> {
  const result = await getCurrentUser(req.user!.id);
  sendSuccess(res, 200, 'Current user loaded', result);
}
