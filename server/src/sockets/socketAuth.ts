import type { Socket } from 'socket.io';
import type { AuthUser } from '../middleware/auth.js';
import { User } from '../models/User.model.js';
import { AUTH_COOKIE_NAME } from '../utils/cookies.js';
import { verifyAccessToken } from '../utils/jwt.js';

function cookieFromHeader(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const raw = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(raw) || null;
    } catch {
      return raw || null;
    }
  }
  return null;
}

function extractHandshakeToken(socket: Socket): string | null {
  const authToken: unknown = socket.handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.trim().length > 0) {
    return authToken.trim();
  }

  const header = socket.handshake.headers.authorization;
  if (typeof header === 'string') {
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() === 'bearer' && token?.trim()) {
      return token.trim();
    }
  }

  // Browser clients keep the access token in the HttpOnly auth cookie only.
  const cookieHeader = socket.handshake.headers.cookie;
  const cookieToken = cookieFromHeader(
    Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader,
    AUTH_COOKIE_NAME,
  );
  if (cookieToken) return cookieToken;

  return null;
}

/**
 * Socket.IO authentication middleware.
 * - A valid token in handshake.auth.token (or Authorization header) is required.
 * - The user is loaded from the database: role and active status come from the
 *   stored account, and tokens revoked by logout (tokenVersion) are rejected.
 * - Missing, invalid or expired tokens reject the connection.
 */
export async function socketAuthMiddleware(socket: Socket, next: (error?: Error) => void): Promise<void> {
  const token = extractHandshakeToken(socket);

  if (!token) {
    next(new Error('Unauthorized: authentication token is required'));
    return;
  }

  try {
    const payload = verifyAccessToken(token);
    const user = await User.findById(payload.sub)
      .select('name email role isActive +tokenVersion')
      .lean();

    if (!user || !user.isActive || (user.tokenVersion ?? 0) !== (payload.tv ?? 0)) {
      next(new Error('Unauthorized: invalid or expired token'));
      return;
    }

    const authUser: AuthUser = {
      id: String(user._id),
      role: user.role,
      email: user.email,
      name: user.name,
    };
    socket.data.user = authUser;
    next();
  } catch {
    // Do not reveal why the token failed.
    next(new Error('Unauthorized: invalid or expired token'));
  }
}
