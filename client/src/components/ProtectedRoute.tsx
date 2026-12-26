import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ROUTES, dashboardPathForRole } from '../routes/paths';
import type { Role } from '../types/auth';
import DashboardLoading from './DashboardLoading';

interface ProtectedRouteProps {
  allowedRoles: Role[];
  children: ReactNode;
}

/**
 * Guard for protected pages.
 * - While the session is checked, a loading state is shown (no content flash).
 * - Visitors without a session go to /login and return here after login.
 * - Signed-in users on another role's route go to their own dashboard.
 */
export default function ProtectedRoute({ allowedRoles, children }: ProtectedRouteProps) {
  const { user, status } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return <DashboardLoading message="Checking your session..." />;
  }

  if (!user) {
    return <Navigate to={ROUTES.LOGIN} replace state={{ from: location.pathname }} />;
  }

  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={dashboardPathForRole(user.role)} replace />;
  }

  return <>{children}</>;
}
