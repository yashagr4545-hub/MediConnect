/** Loading placeholder that matches the doctor card layout. */
export default function DoctorCardSkeleton() {
  return (
    <div className="doctor-card doctor-card-skeleton" aria-hidden="true">
      <div className="doctor-card-head">
        <span className="skeleton skeleton-avatar" />
        <div className="doctor-card-title">
          <span className="skeleton skeleton-line skeleton-line-lg" />
          <span className="skeleton skeleton-line skeleton-line-sm" />
        </div>
      </div>
      <span className="skeleton skeleton-line" />
      <span className="skeleton skeleton-line" />
      <span className="skeleton skeleton-line skeleton-line-sm" />
      <span className="skeleton skeleton-button" />
    </div>
  );
}
