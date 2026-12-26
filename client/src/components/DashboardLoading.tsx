import LoadingIndicator from './LoadingIndicator';

/** Full-page loading state used while the session is checked. */
export default function DashboardLoading({ message = 'Loading your dashboard...' }: { message?: string }) {
  return (
    <div className="dashboard-loading" role="status" aria-live="polite">
      <span className="brand-logo" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="40" height="40" focusable="false" aria-hidden="true">
          <rect x="2" y="2" width="28" height="28" rx="8" fill="currentColor" />
          <path d="M14 8h4v6h6v4h-6v6h-4v-6H8v-4h6z" fill="#ffffff" />
        </svg>
      </span>
      <LoadingIndicator label={message} />
    </div>
  );
}
