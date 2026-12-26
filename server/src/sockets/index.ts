import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { getAllowedOrigins } from '../config/cors.js';
import { logger } from '../utils/logger.js';
import { registerSocketHandlers } from './connection.handler.js';
import { setSocketServer } from './emitter.js';
import { socketAuthMiddleware } from './socketAuth.js';

/**
 * Create the Socket.IO server on the existing HTTP server.
 * CORS uses the same explicit origin list as the REST API.
 */
export function initSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    serveClient: false,
    cors: {
      origin: getAllowedOrigins(),
      credentials: true,
      methods: ['GET', 'POST'],
    },
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });

  io.use(socketAuthMiddleware);
  registerSocketHandlers(io);
  setSocketServer(io);

  logger.info('Socket.IO server initialised');
  return io;
}

/**
 * Close all socket connections and the Socket.IO server.
 * Note: io.close() also closes the attached HTTP server.
 */
export function closeSocketServer(io: Server): Promise<void> {
  setSocketServer(null);
  return new Promise((resolve) => {
    io.close(() => resolve());
  });
}
