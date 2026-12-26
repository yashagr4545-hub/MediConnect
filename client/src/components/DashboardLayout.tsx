import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ROUTES, roleLabel } from '../routes/paths';
import Button from './Button';
import { BrandMark } from './AuthLayout';

/** Shared shell for the three role dashboards: brand, user chip and logout. */
export default function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
      navigate(ROUTES.LOGIN, { replace: true });
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="dashboard-shell">
      <header className="dashboard-header">
        <Link to={ROUTES.HOME} className="auth-brand-link">
          <BrandMark compact />
        </Link>
        {user && (
          <div className="dashboard-header-user">
            <span className="user-chip">
              <span className="user-chip-name">{user.name}</span>
              <span className="role-badge">{roleLabel(user.role)}</span>
            </span>
            <Button variant="secondary" loading={loggingOut} loadingLabel="Logging out..." onClick={handleLogout}>
              Log out
            </Button>
          </div>
        )}
      </header>
      <main className="dashboard-main">{children}</main>
    </div>
  );
}
