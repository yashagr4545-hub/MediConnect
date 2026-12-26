import { Link, Outlet } from 'react-router-dom';
import SiteHeader from '../components/SiteHeader';
import { ROUTES } from '../routes/paths';

/** Shared page shell for public pages: navigation header, content and footer. */
export default function RootLayout() {
  return (
    <div className="app-shell">
      <SiteHeader />

      <main className="app-main">
        <Outlet />
      </main>

      <footer className="app-footer">
        <div className="app-footer-inner">
          <p>MediConnect - Hospital Appointment Booking System</p>
          <nav className="footer-nav" aria-label="Footer navigation">
            <Link to={ROUTES.HOME}>Home</Link>
            <Link to={ROUTES.DOCTORS}>Find Doctors</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
