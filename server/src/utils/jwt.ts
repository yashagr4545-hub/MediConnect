import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ALL_ROLES, type Role } from '../constants/roles.js';

const JWT_ALGORITHM = 'HS256' as const;
const JWT_ISSUER = 'mediconnect-api';
const JWT_AUDIENCE = 'mediconnect-client';

export interface TokenPayload {
  /** User id (JWT "sub" claim). */
  sub: string;
  role: Role;
  email?: string;
  /** Token version of the user at sign time. Logout increments the stored version. */
  tv?: number;
}

/**
 * Sign a short-lived access token. The secret comes from server environment
 * configuration (JWT_SECRET) and is never hardcoded or sent to the client app.
 */
export function signAccessToken(payload: TokenPayload): string {
  const options: SignOptions = {
    algorithm: JWT_ALGORITHM,
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    subject: payload.sub,
  };

  return jwt.sign(
    {
      role: payload.role,
      ...(payload.email ? { email: payload.email } : {}),
      ...(typeof payload.tv === 'number' ? { tv: payload.tv } : {}),
    },
    env.JWT_SECRET,
    options,
  );
}

/**
 * Verify an access token. Throws when the token is invalid, expired or
 * has an unexpected algorithm, issuer or audience.
 */
export function verifyAccessToken(token: string): TokenPayload {
  const decoded = jwt.verify(token, env.JWT_SECRET, {
    algorithms: [JWT_ALGORITHM],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });

  if (typeof decoded === 'string' || !decoded.sub) {
    throw new Error('Malformed access token payload');
  }

  const role = decoded.role;
  if (typeof role !== 'string' || !(ALL_ROLES as readonly string[]).includes(role)) {
    throw new Error('Access token contains an unknown role');
  }

  return {
    sub: decoded.sub,
    role: role as Role,
    ...(typeof decoded.email === 'string' ? { email: decoded.email } : {}),
    ...(typeof decoded.tv === 'number' ? { tv: decoded.tv } : {}),
  };
}
