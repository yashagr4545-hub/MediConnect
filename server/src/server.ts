import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { connectToDatabase, disconnectFromDatabase } from './config/database.js';
import { closeSocketServer, initSocketServer } from './sockets/index.js';
import { logger } from './utils/logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function bootstrap(): Promise<void> {
  const app = createApp();
  const httpServer = http.createServer(app);
  const io = initSocketServer(httpServer);

  // Start listening first, so health checks answer even while the database connects.
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(env.PORT, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  logger.info(`MediConnect API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);

  // Connect to MongoDB in the background. Failures are logged and reported by /api/health/database.
  void connectToDatabase();

  let isShuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    logger.info(`${signal} received. Starting graceful shutdown...`);

    const forceExitTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out. Forcing exit.');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExitTimer.unref();

    try {
      // Closing Socket.IO also closes the attached HTTP server.
      await closeSocketServer(io);
      await disconnectFromDatabase();
      logger.info('Graceful shutdown complete');
      process.exit(0);
    } catch (error) {
      logger.error('Error during graceful shutdown', error);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled promise rejection', reason);
  });

  process.on('uncaughtException', (error) => {
    logger.error('Uncaught exception', error);
    void shutdown('uncaughtException');
  });
}

bootstrap().catch((error: unknown) => {
  logger.error('Failed to start MediConnect API', error);
  process.exit(1);
});
