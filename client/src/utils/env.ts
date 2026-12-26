/**
 * Central client environment configuration.
 * Vite exposes VITE_* variables from client/.env via import.meta.env.
 * Never put secrets in VITE_* variables: they are visible in the browser.
 */

const DEFAULT_API_URL = 'http://localhost:4000/api';
const DEFAULT_SOCKET_URL = 'http://localhost:4000';

function readUrl(value: string | undefined, fallback: string, name: string): string {
  const raw = value?.trim();

  if (!raw) {
    if (import.meta.env.PROD) {
      throw new Error(`Missing required environment variable: ${name}`);
    }
    return fallback;
  }

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Unsupported protocol');
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    throw new Error(`${name} must be a valid http(s) URL. Received: "${raw}"`);
  }
}

export const env = Object.freeze({
  API_URL: readUrl(import.meta.env.VITE_API_URL, DEFAULT_API_URL, 'VITE_API_URL'),
  SOCKET_URL: readUrl(import.meta.env.VITE_SOCKET_URL, DEFAULT_SOCKET_URL, 'VITE_SOCKET_URL'),
  IS_DEVELOPMENT: import.meta.env.DEV,
});
