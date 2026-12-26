import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { dashboardPathForRole } from '../routes/paths';
import DashboardLoading from './DashboardLoading';

/**
 * Route for login and registration. Signed-in users go to their own dashboard.
 * A loading state is shown until the session check finishes, so the form never
 * flashes for an already signed-in user.
 */
export default function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const { user, status } = useAuth();

  if (status === 'loading') {
    return <DashboardLoading message="Checking your session..." />;
  }

  if (user) {
    return <Navigate to={dashboardPathForRole(user.role)} replace />;
  }

  return <>{children}</>;
}
