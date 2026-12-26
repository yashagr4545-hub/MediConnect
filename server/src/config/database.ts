import mongoose from 'mongoose';
import { env, isProduction } from './env.js';
import { logger } from '../utils/logger.js';
import { createModelIndexes, type IndexTarget } from '../models/index.js';

export type DatabaseStatus = 'connected' | 'connecting' | 'disconnected' | 'disconnecting' | 'not-configured';

export interface DatabaseStatusInfo {
  status: DatabaseStatus;
  readyState: number;
  /** Database name only. Never includes credentials or host secrets. */
  database?: string;
}

const READY_STATE_NAMES: Record<number, DatabaseStatus> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

let listenersRegistered = false;

function registerConnectionListeners(): void {
  if (listenersRegistered) return;
  listenersRegistered = true;

  mongoose.connection.on('connected', () => {
    logger.info(`MongoDB connected (database: ${mongoose.connection.name})`);
  });

  mongoose.connection.on('reconnected', () => {
    logger.info('MongoDB connection re-established');
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB connection lost');
  });

  mongoose.connection.on('error', (error: Error) => {
    // Log the message only. The URI may contain credentials.
    logger.error(`MongoDB connection error: ${error.message}`);
  });
}

/**
 * Connect to MongoDB with Mongoose.
 * Never throws: a failed connection is logged and reported by /api/health/database.
 * Returns true when the connection is ready.
 */
export async function connectToDatabase(): Promise<boolean> {
  registerConnectionListeners();

  if (!env.MONGODB_URI) {
    logger.warn('MONGODB_URI is not set. Skipping database connection. /api/health/database will report "not-configured".');
    return false;
  }

  if (mongoose.connection.readyState === 1) return true;

  try {
    await mongoose.connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 10_000,
      maxPoolSize: 10,
      autoIndex: !isProduction,
    });
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    logger.error(`MongoDB initial connection failed: ${message}`);
    return false;
  }
}

/** Close the MongoDB connection if it is open. Used by graceful shutdown. */
export async function disconnectFromDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 0) return;
  await mongoose.connection.close();
  logger.info('MongoDB connection closed');
}

/**
 * Create all indexes declared in the Mongoose schemas.
 * Never drops collections, documents or existing indexes.
 * Throws when the connection is not ready or when MongoDB rejects an index.
 */
export async function ensureDatabaseIndexes(): Promise<IndexTarget[]> {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('Cannot create indexes: MongoDB is not connected');
  }
  return createModelIndexes();
}

/** Safe status snapshot for health checks. No credentials are included. */
export function getDatabaseStatus(): DatabaseStatusInfo {
  if (!env.MONGODB_URI) {
    return { status: 'not-configured', readyState: mongoose.connection.readyState };
  }

  const readyState = mongoose.connection.readyState;
  const status = READY_STATE_NAMES[readyState] ?? 'disconnected';
  const info: DatabaseStatusInfo = { status, readyState };

  if (status === 'connected' && mongoose.connection.name) {
    info.database = mongoose.connection.name;
  }

  return info;
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
