import type { Request, Response } from 'express';
import { getDatabaseHealthStatus, getHealthStatus } from '../services/health.service.js';
import { sendFailure, sendSuccess } from '../utils/apiResponse.js';

/** GET /api/health - confirms that the API process is running. */
export function getHealth(_req: Request, res: Response): void {
  sendSuccess(res, 200, 'MediConnect API is running', getHealthStatus());
}

/**
 * GET /api/health/database - reports the MongoDB connection status.
 * Returns 200 when connected and 503 when not connected.
 * Never exposes credentials, connection strings or host secrets.
 */
export function getDatabaseHealth(_req: Request, res: Response): void {
  const database = getDatabaseHealthStatus();

  if (database.status === 'connected') {
    sendSuccess(res, 200, 'MongoDB connection is healthy', database);
    return;
  }

  sendFailure(res, 503, `MongoDB is not connected (status: ${database.status})`, { data: database });
}
