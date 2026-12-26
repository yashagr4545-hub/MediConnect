import { env } from '../config/env.js';
import { getDatabaseStatus, type DatabaseStatusInfo } from '../config/database.js';
import type { HealthStatusData } from '../types/api.js';

const SERVICE_NAME = 'mediconnect-api';
const SERVICE_VERSION = '0.1.0';

/** Build the public health report for GET /api/health. */
export function getHealthStatus(): HealthStatusData {
  return {
    status: 'ok',
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    environment: env.NODE_ENV,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  };
}

/** Build the safe database status report for GET /api/health/database. */
export function getDatabaseHealthStatus(): DatabaseStatusInfo {
  return getDatabaseStatus();
}
