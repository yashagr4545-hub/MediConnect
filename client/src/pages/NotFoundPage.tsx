import { Link } from 'react-router-dom';
import { ROUTES } from '../routes/paths';

/** Shown for every unknown URL. */
export default function NotFoundPage() {
  return (
    <section className="page">
      <h1>404 - Page not found</h1>
      <p>The page you requested does not exist.</p>
      <Link to={ROUTES.HOME}>Go to the homepage</Link>
    </section>
  );
}
