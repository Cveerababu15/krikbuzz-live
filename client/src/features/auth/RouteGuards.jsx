import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from './useAuth.js';
import { AccessDenied } from './AccessDenied.jsx';
import { safeRedirectPath } from './redirect.js';

// Signed-out visitors are sent to /login and brought back afterwards.
export function RequireAuth({ children }) {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return children ?? <Outlet />;
}

// A signed-in user without the role sees a 403 page (a redirect would hide why).
export function RequireRole({ role, children }) {
  const { user } = useAuth();
  if (user?.role !== role) return <AccessDenied role={role} />;
  return children ?? <Outlet />;
}

// Login and signup are for signed-out visitors only.
export function GuestOnly({ children }) {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  if (isAuthenticated) return <Navigate to={safeRedirectPath(location.state?.from)} replace />;
  return children ?? <Outlet />;
}
