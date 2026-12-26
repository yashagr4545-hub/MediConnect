import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as authService from '../services/authService';
import { resetSocket } from '../services/socketClient';
import type { AuthUser, LoginInput, RegisterInput } from '../types/auth';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  user: AuthUser | null;
  status: AuthStatus;
  /** One-time message for the login page, for example after a logout. */
  notice: string | null;
  clearNotice: () => void;
  login: (input: LoginInput) => Promise<AuthUser>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Central authentication state. The session lives in an HttpOnly cookie owned
 * by the server; on first load the provider asks GET /api/auth/me whether a
 * valid session exists. The user role is never read from client storage.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    // Each mount runs one session check. The cleanup flag ignores a stale
    // answer, for example after React StrictMode remounts the effect in development.
    let cancelled = false;
    authService
      .getMe()
      .then((result) => {
        if (cancelled) return;
        // The API returns the role profile in a separate field; pages read it
        // through user.profile (for example patient contact autofill).
        setUser({ ...result.user, profile: result.profile });
        setStatus('authenticated');
      })
      .catch(() => {
        if (cancelled) return;
        setUser(null);
        setStatus('unauthenticated');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const clearNotice = useCallback(() => setNotice(null), []);

  const login = useCallback(async (input: LoginInput): Promise<AuthUser> => {
    const result = await authService.login(input);
    setNotice(null);
    const authenticatedUser: AuthUser = { ...result.user, profile: result.profile };
    setUser(authenticatedUser);
    setStatus('authenticated');
    return authenticatedUser;
  }, []);

  const register = useCallback(async (input: RegisterInput): Promise<void> => {
    await authService.register(input);
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await authService.logout();
    } finally {
      resetSocket();
      setNotice('You have been logged out safely.');
      setUser(null);
      setStatus('unauthenticated');
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, status, notice, clearNotice, login, register, logout }),
    [user, status, notice, clearNotice, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return context;
}
