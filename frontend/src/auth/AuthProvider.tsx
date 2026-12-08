import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { api, ApiError } from '../api/client.js';
import { AuthContext, type AuthContextValue, type AuthStatus } from './auth-context.js';
import type { CurrentUser, MeResponse } from './types.js';

/**
 * Resolves the current session once on mount by calling `GET /auth/me`
 * (F-107), and exposes `refresh()` / `logout()` for the login and logout
 * flows. A 401 (no session) is a normal, quiet "unauthenticated" result;
 * only unexpected failures are surfaced to the console.
 */
export function AuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<CurrentUser | null>(null);
  const mounted = useRef(true);

  const loadSession = useCallback(async () => {
    try {
      const me = await api.get<MeResponse>('/auth/me');
      if (!mounted.current) return;
      const { id, email, fullName, role, status } = me.user;
      setUser({ id, email, fullName, role, status, profile: me.profile });
      setStatus('authenticated');
    } catch (error) {
      if (!mounted.current) return;
      setUser(null);
      setStatus('unauthenticated');
      const expected = error instanceof ApiError && error.status === 401;
      if (!expected) {
        // Network failure or 5xx — the app still works logged-out, but this
        // is worth seeing in development.
        console.warn('Could not resolve session:', error);
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void loadSession();
    return () => {
      mounted.current = false;
    };
  }, [loadSession]);

  const refresh = useCallback(async () => {
    setStatus('loading');
    await loadSession();
  }, [loadSession]);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch (error) {
      // `POST /auth/logout` (F-104) destroys the server session and clears the
      // cookie. If the call fails (network/server down) the client state is
      // still cleared so a shared screen stops showing the account.
      if (!(error instanceof ApiError)) console.warn('Logout request failed:', error);
    }
    if (!mounted.current) return;
    setUser(null);
    setStatus('unauthenticated');
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, refresh, logout }),
    [status, user, refresh, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
