import axios, { type AxiosError, type AxiosInstance } from 'axios';
import { env } from '../utils/env';
import type { ApiResponse } from '../types/api';

/**
 * Central Axios instance. All REST calls go through this client.
 *
 * Authentication uses an HttpOnly cookie set by the server, so every request
 * sends credentials (withCredentials). No token is stored in localStorage or
 * any other JavaScript-readable storage.
 *
 * CSRF protection uses the double-submit cookie pattern: the readable mc_csrf
 * cookie value is echoed in the X-CSRF-Token header for state-changing requests.
 */

type AccessTokenProvider = () => string | null;

let accessTokenProvider: AccessTokenProvider | null = null;

/** Optional Bearer token provider for non-cookie use. The browser auth flow does not use it. */
export function setAccessTokenProvider(provider: AccessTokenProvider | null): void {
  accessTokenProvider = provider;
}

export const CSRF_COOKIE_NAME = 'mc_csrf';
export const CSRF_HEADER_NAME = 'X-CSRF-Token';

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length));
      } catch {
        return trimmed.slice(prefix.length);
      }
    }
  }
  return null;
}

export const apiClient: AxiosInstance = axios.create({
  baseURL: env.API_URL,
  timeout: 15_000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  const token = accessTokenProvider?.();
  if (token) {
    config.headers.set('Authorization', `Bearer ${token}`);
  }

  const method = (config.method ?? 'get').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrfToken = readCookie(CSRF_COOKIE_NAME);
    if (csrfToken) {
      config.headers.set(CSRF_HEADER_NAME, csrfToken);
    }
  }

  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError<ApiResponse>) => {
    if (env.IS_DEVELOPMENT && !error.response) {
      console.warn('[api] Network error:', error.message);
    }
    return Promise.reject(error);
  },
);

export interface ParsedApiError {
  message: string;
  fieldErrors: Record<string, string>;
  status?: number;
}

/** Turn an API or network error into a safe user-facing message and field errors. */
export function parseApiError(error: unknown, fallback = 'Request failed. Please try again.'): ParsedApiError {
  if (axios.isAxiosError<ApiResponse>(error)) {
    const data = error.response?.data;
    const fieldErrors: Record<string, string> = {};
    if (Array.isArray(data?.errors)) {
      for (const detail of data.errors) {
        if (detail.field && typeof detail.message === 'string' && !fieldErrors[detail.field]) {
          fieldErrors[detail.field] = detail.message;
        }
      }
    }
    const message =
      typeof data?.message === 'string' && data.message.length > 0
        ? data.message
        : !error.response
          ? 'Cannot reach the server. Check your connection and try again.'
          : fallback;
    return { message, fieldErrors, ...(error.response ? { status: error.response.status } : {}) };
  }
  return { message: fallback, fieldErrors: {} };
}

/** Extract a safe user-facing message from an API or network error. */
export function getApiErrorMessage(error: unknown, fallback = 'Request failed. Please try again.'): string {
  return parseApiError(error, fallback).message;
}

/** True when a request was cancelled on purpose (for example by an AbortController). */
export function isRequestCanceled(error: unknown): boolean {
  return axios.isCancel(error) || (axios.isAxiosError(error) && error.code === 'ERR_CANCELED');
}
