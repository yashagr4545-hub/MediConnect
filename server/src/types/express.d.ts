import type { AuthUser } from '../middleware/auth.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by the authenticate middleware after a valid access token is verified. */
      user?: AuthUser;
    }
  }
}

export {};
