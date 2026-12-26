import { useCallback, useEffect, useMemo, useState } from 'react';
import { AuthContext } from './AuthContext.js';
import { SESSION_KEY, clearSession, readSession, saveSession, tokenExpiry } from './tokenStorage.js';
import { loginRequest, signupRequest } from '../../api/auth.js';
import { apiClient } from '../../api/client.js';

export const SESSION_EXPIRED_NOTICE = 'Your session has expired. Log in again to continue.';
const MAX_TIMER_MS = 2 ** 31 - 1;

export function AuthProvider({ children, client = apiClient, api = { loginRequest, signupRequest } }) {
  const [session, setSession] = useState(() => readSession());
  const [notice, setNotice] = useState(null);

  const startSession = useCallback((data) => {
    saveSession(data);
    setSession({ token: data.token, user: data.user });
    setNotice(null);
    return data.user;
  }, []);

  const login = useCallback(async (credentials) => startSession(await api.loginRequest(credentials, client)), [api, client, startSession]);
  const signup = useCallback(async (details) => startSession(await api.signupRequest(details, client)), [api, client, startSession]);

  const logout = useCallback((reason = null) => {
    clearSession();
    setSession(null);
    setNotice(reason === 'expired' ? SESSION_EXPIRED_NOTICE : null);
  }, []);

  // Any 401 on an authenticated request ends the session.
  useEffect(() => client.setUnauthorizedHandler(() => logout('expired')), [client, logout]);

  // End the session when the token expires while the page is open.
  useEffect(() => {
    if (!session) return undefined;
    const exp = tokenExpiry(session.token);
    if (exp === null) return undefined;
    const delay = Math.min(Math.max(exp * 1000 - Date.now() - 30000, 0), MAX_TIMER_MS);
    const timer = setTimeout(() => logout('expired'), delay);
    return () => clearTimeout(timer);
  }, [session, logout]);

  // Keep tabs in sync: logging in or out in one tab updates the others.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key === SESSION_KEY || event.key === null) setSession(readSession());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const value = useMemo(() => {
    const user = session?.user ?? null;
    return {
      user,
      token: session?.token ?? null,
      isAuthenticated: Boolean(user),
      isFan: user?.role === 'fan',
      isAdmin: user?.role === 'admin',
      expiresAt: session ? tokenExpiry(session.token) : null,
      notice,
      clearNotice: () => setNotice(null),
      login,
      signup,
      logout,
    };
  }, [session, notice, login, signup, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
