import { env } from './env.js';

/**
 * Allowed frontend origins, parsed from CLIENT_URL.
 * Several origins can be given as a comma-separated list.
 */
export function getAllowedOrigins(): string[] {
  return env.CLIENT_URL.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

export function isOriginAllowed(origin: string): boolean {
  return getAllowedOrigins().includes(origin);
}
