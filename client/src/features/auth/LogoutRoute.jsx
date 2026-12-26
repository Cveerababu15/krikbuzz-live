import { useEffect } from 'react';
import { Navigate } from 'react-router';
import { useAuth } from './useAuth.js';

// /logout ends the session and goes home. Logging out through a route means
// the protected page has already unmounted, so RequireAuth can't redirect the
// user to /login on the way out.
export function LogoutRoute() {
  const { logout } = useAuth();
  useEffect(() => {
    logout();
  }, [logout]);
  return <Navigate to="/" replace />;
}
