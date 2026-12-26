import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { ROUTES } from '../routes/paths';

interface AuthLayoutProps {
  title: string;
  description: string;
  children: ReactNode;
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`brand-mark${compact ? ' brand-mark-compact' : ''}`}>
      <span className="brand-logo" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="28" height="28" focusable="false" aria-hidden="true">
          <rect x="2" y="2" width="28" height="28" rx="8" fill="currentColor" />
          <path d="M14 8h4v6h6v4h-6v6h-4v-6H8v-4h6z" fill="#ffffff" />
        </svg>
      </span>
      <span className="brand-text">
        <span className="brand-name">MediConnect</span>
        {!compact && <span className="brand-tagline">Hospital Appointment Booking</span>}
      </span>
    </span>
  );
}

function CareIllustration() {
  return (
    <svg
      className="auth-illustration"
      viewBox="0 0 420 260"
      role="img"
      aria-label="Illustration of a calendar with a medical cross and a stethoscope"
      focusable="false"
    >
      <rect x="40" y="30" width="290" height="200" rx="18" fill="#ffffff" stroke="#c7d8ea" strokeWidth="2" />
      <rect x="40" y="30" width="290" height="46" rx="18" fill="#e8f1fa" />
      <rect x="40" y="58" width="290" height="18" fill="#e8f1fa" />
      <circle cx="86" cy="53" r="8" fill="#0b5cab" />
      <circle cx="126" cy="53" r="8" fill="#71a7d8" />
      <circle cx="166" cy="53" r="8" fill="#71a7d8" />
      <rect x="72" y="100" width="48" height="40" rx="8" fill="#f1f5f9" />
      <rect x="72" y="152" width="48" height="40" rx="8" fill="#f1f5f9" />
      <rect x="132" y="100" width="48" height="40" rx="8" fill="#f1f5f9" />
      <rect x="132" y="152" width="48" height="40" rx="8" fill="#f1f5f9" />
      <rect x="196" y="100" width="104" height="92" rx="12" fill="#e8f1fa" stroke="#c7d8ea" strokeWidth="2" />
      <path d="M238 126h20v14h14v20h-14v14h-20v-14h-14v-20h14z" fill="#0b5cab" />
      <path
        d="M310 66c34 0 62 22 62 54 0 34-24 50-48 58l-10 34"
        fill="none"
        stroke="#0b5cab"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <circle cx="314" cy="214" r="12" fill="#ffffff" stroke="#0b5cab" strokeWidth="6" />
      <circle cx="310" cy="66" r="7" fill="#0b5cab" />
    </svg>
  );
}

/**
 * Shared layout for login and registration: a welcoming healthcare panel on
 * desktop and a single focused column on mobile.
 */
export default function AuthLayout({ title, description, children }: AuthLayoutProps) {
  return (
    <div className="auth-page">
      <aside className="auth-aside" aria-label="About MediConnect">
        <Link to={ROUTES.HOME} className="auth-brand-link">
          <BrandMark />
        </Link>
        <div className="auth-aside-content">
          <h2>Care, made simpler.</h2>
          <p>Book hospital appointments, meet your doctor, and keep your visits in one calm place.</p>
          <ul className="auth-benefits">
            <li>
              <span className="benefit-check" aria-hidden="true">
                ✓
              </span>
              Book and manage visits in a few clear steps
            </li>
            <li>
              <span className="benefit-check" aria-hidden="true">
                ✓
              </span>
              Your health information stays private and secure
            </li>
            <li>
              <span className="benefit-check" aria-hidden="true">
                ✓
              </span>
              Easy to read and easy to use for every age
            </li>
          </ul>
          <CareIllustration />
        </div>
        <p className="auth-aside-footnote">Trusted hospital appointment booking</p>
      </aside>

      <main className="auth-main">
        <div className="auth-mobile-brand">
          <Link to={ROUTES.HOME} className="auth-brand-link">
            <BrandMark compact />
          </Link>
        </div>
        <div className="auth-card">
          <header className="auth-card-header">
            <h1>{title}</h1>
            <p>{description}</p>
          </header>
          {children}
        </div>
      </main>
    </div>
  );
}
