import type { ErrorDetail } from '../utils/ApiError.js';
import type { DatabaseStatusInfo } from '../config/database.js';
import type { NodeEnvironment } from '../config/env.js';

/**
 * Standard response envelope for every MediConnect API endpoint.
 * Success: { success: true, message, data? }
 * Failure: { success: false, message, errors?, data? }
 */
export interface ApiResponseBody<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  errors?: ErrorDetail[];
  /** Stack trace is included in development only, never in production. */
  stack?: string;
}

export interface HealthStatusData {
  status: 'ok';
  service: string;
  version: string;
  environment: NodeEnvironment;
  uptimeSeconds: number;
  timestamp: string;
}

export type DatabaseHealthData = DatabaseStatusInfo;

export interface AuthTokenPayload {
  sub: string;
  role: string;
  email?: string;
}
