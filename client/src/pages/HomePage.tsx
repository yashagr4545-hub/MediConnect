import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ROUTES, dashboardPathForRole } from '../routes/paths';

const QUICK_SPECIALTIES = ['Cardiology', 'Dermatology', 'Pediatrics', 'General Medicine', 'Orthopedics', 'Neurology'];

/** Homepage with a clear path to doctor discovery and account pages. */
export default function HomePage() {
  const { user } = useAuth();

  return (
    <div className="home-page">
      <section className="home-hero" aria-labelledby="home-title">
        <p className="dashboard-eyebrow">Hospital appointment booking</p>
        <h1 id="home-title">Care, made simpler.</h1>
        <p className="home-lead">
          Find the right doctor, compare experience and fees, and check real appointment slots for the date you need.
        </p>
        <div className="page-actions">
          <Link className="btn btn-primary btn-lg" to={ROUTES.DOCTORS}>
            Find a doctor
          </Link>
          {user ? (
            <Link className="btn btn-secondary" to={dashboardPathForRole(user.role)}>
              Go to my dashboard
            </Link>
          ) : (
            <>
              <Link className="btn btn-secondary" to={ROUTES.LOGIN}>
                Log in
              </Link>
              <Link className="btn btn-ghost" to={ROUTES.REGISTER}>
                Create an account
              </Link>
            </>
          )}
        </div>
      </section>

      <section className="home-specialties" aria-labelledby="home-specialties-title">
        <h2 id="home-specialties-title">Browse by specialty</h2>
        <p>Choose a common specialty to start your search, or browse all doctors.</p>
        <ul className="specialty-chips">
          {QUICK_SPECIALTIES.map((specialty) => (
            <li key={specialty}>
              <Link
                className="specialty-chip"
                to={`${ROUTES.DOCTORS}?specialty=${encodeURIComponent(specialty)}`}
              >
                {specialty}
              </Link>
            </li>
          ))}
          <li>
            <Link className="specialty-chip specialty-chip-all" to={ROUTES.DOCTORS}>
              All doctors
            </Link>
          </li>
        </ul>
      </section>

      <section className="home-steps" aria-labelledby="home-steps-title">
        <h2 id="home-steps-title">How it works</h2>
        <ol className="home-step-list">
          <li>
            <span className="home-step-number" aria-hidden="true">
              1
            </span>
            <div>
              <h3>Search and compare</h3>
              <p>Use the search bar, filters and sorting to compare doctors by specialty, fee and experience.</p>
            </div>
          </li>
          <li>
            <span className="home-step-number" aria-hidden="true">
              2
            </span>
            <div>
              <h3>Pick a date</h3>
              <p>Open a doctor&rsquo;s profile and choose a date to see real available, booked and held slots.</p>
            </div>
          </li>
          <li>
            <span className="home-step-number" aria-hidden="true">
              3
            </span>
            <div>
              <h3>Book when ready</h3>
              <p>Appointment booking opens in a later phase. For now you can view and plan your visit.</p>
            </div>
          </li>
        </ol>
      </section>
    </div>
  );
}
