/**
 * Development smoke test for Socket.IO connectivity.
 * Usage: npm run check:socket   (the server must be running)
 * Optional: set SOCKET_URL and SOCKET_TOKEN environment variables.
 */
import { io } from 'socket.io-client';
import type { SocketPingResponse } from '../src/sockets/events.js';

const socketUrl = process.env.SOCKET_URL?.trim() || 'http://localhost:4000';
const token = process.env.SOCKET_TOKEN?.trim();

const socket = io(socketUrl, {
  transports: ['websocket', 'polling'],
  reconnection: false,
  timeout: 5000,
  auth: token ? { token } : undefined,
});

let finished = false;

function finish(code: number, message: string): void {
  if (finished) return;
  finished = true;
  socket.disconnect();
  console.log(message);
  process.exit(code);
}

const timer = setTimeout(() => finish(1, 'FAILED: no response within 8 seconds'), 8000);

socket.on('connect', () => {
  console.log(`Connected to ${socketUrl} with socket id ${socket.id}`);
  socket.emit('system:ping', { source: 'socket-check' }, (response: SocketPingResponse) => {
    if (response?.ok) {
      console.log(`Ping acknowledged at ${response.timestamp}`);
      clearTimeout(timer);
      finish(0, 'PASSED: Socket.IO connect and ping succeeded');
    } else {
      clearTimeout(timer);
      finish(1, 'FAILED: unexpected ping response');
    }
  });
});

socket.on('connect_error', (error: Error) => {
  clearTimeout(timer);
  finish(1, `FAILED: connection error: ${error.message}`);
});
