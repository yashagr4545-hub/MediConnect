import type { AuthUser } from '../middleware/auth.js';

declare module 'socket.io' {
  interface SocketData {
    /** Set by the socket authentication middleware when a valid token is provided. */
    user?: AuthUser;
  }
}

export {};
