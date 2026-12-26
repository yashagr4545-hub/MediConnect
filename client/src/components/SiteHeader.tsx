import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ROUTES, dashboardPathForRole, roleLabel } from '../routes/paths';
import Button from './Button';
import { BrandMark } from './AuthLayout';

/**
 * Shared public navigation for home, doctor discovery and doctor slots pages.
 * Shows sign-in links for visitors and the account links for signed-in users.
 */
export default function SiteHeader() {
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
    <header className="site-header">
      <div className="site-header-inner">
        <Link to={ROUTES.HOME} className="auth-brand-link site-brand" aria-label="MediConnect home">
          <BrandMark compact />
        </Link>

        <nav className="site-nav" aria-label="Main navigation">
          <NavLink to={ROUTES.HOME} end className={({ isActive }) => `site-nav-link${isActive ? ' is-active' : ''}`}>
            Home
          </NavLink>
          <NavLink
            to={ROUTES.DOCTORS}
            className={({ isActive }) => `site-nav-link${isActive ? ' is-active' : ''}`}
          >
            Find Doctors
          </NavLink>
          <span className="site-nav-link site-nav-disabled" title="Appointments will be available in a later phase">
            My Appointments <span className="soon-badge">Soon</span>
          </span>
        </nav>

        <div className="site-header-actions">
          {user ? (
            <>
              <span className="site-user">
                <span className="user-chip-name">{user.name}</span>
                <span className="role-badge">{roleLabel(user.role)}</span>
              </span>
              <Link className="btn btn-secondary btn-sm" to={dashboardPathForRole(user.role)}>
                My dashboard
              </Link>
              <Button
                variant="ghost"
                className="btn-sm"
                loading={loggingOut}
                loadingLabel="Logging out..."
                onClick={handleLogout}
              >
                Log out
              </Button>
            </>
          ) : (
            <>
              <Link className="btn btn-ghost btn-sm" to={ROUTES.LOGIN}>
                Log in
              </Link>
              <Link className="btn btn-primary btn-sm" to={ROUTES.REGISTER}>
                Create account
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
