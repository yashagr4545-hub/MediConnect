import { io, type Socket } from 'socket.io-client';
import { env } from '../utils/env';

/**
 * Central Socket.IO client.
 * One shared connection is created on first use (autoConnect is off).
 * The token is sent in the handshake "auth" field and verified by the server.
 * Future phases add event listeners for appointment, availability and notification events.
 */

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    socket = io(env.SOCKET_URL, {
      autoConnect: false,
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1_000,
      reconnectionDelayMax: 10_000,
      timeout: 10_000,
    });
  }
  return socket;
}

/** Connect (or reuse the existing connection). Pass an access token when available. */
export function connectSocket(token?: string): Socket {
  const instance = getSocket();
  instance.auth = token ? { token } : {};
  if (!instance.connected) {
    instance.connect();
  }
  return instance;
}

/** Disconnect the socket but keep the instance for later reuse. */
export function disconnectSocket(): void {
  if (socket?.connected) {
    socket.disconnect();
  }
}

/** Disconnect and discard the shared instance, for example on logout. */
export function resetSocket(): void {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
}
