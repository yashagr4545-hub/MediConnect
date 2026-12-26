/**
 * Safe database initialization.
 * Usage: npm run db:init   (from server/ or the project root)
 *
 * - Connects with the existing MONGODB_URI configuration.
 * - Creates every index declared by the Mongoose schemas (idempotent).
 * - Never drops collections, data or indexes, and never seeds fake data.
 * - Exits with code 1 when the connection or index creation fails.
 */
import {
  connectToDatabase,
  disconnectFromDatabase,
  ensureDatabaseIndexes,
} from '../src/config/database.js';
import { env } from '../src/config/env.js';
import { logger } from '../src/utils/logger.js';

async function main(): Promise<void> {
  if (!env.MONGODB_URI) {
    logger.error('Database initialization failed: MONGODB_URI is not set. Set it in server/.env.');
    process.exitCode = 1;
    return;
  }

  const connected = await connectToDatabase();
  if (!connected) {
    logger.error('Database initialization failed: could not connect to MongoDB.');
    process.exitCode = 1;
    return;
  }

  try {
    const targets = await ensureDatabaseIndexes();
    const collections = targets.map((target) => target.collection).join(', ');
    logger.info(`Database initialization complete. Indexes ensured for ${targets.length} collections: ${collections}`);
  } catch (error) {
    logger.error('Database initialization failed while creating indexes', error);
    process.exitCode = 1;
  } finally {
    await disconnectFromDatabase();
  }
}

void main();
