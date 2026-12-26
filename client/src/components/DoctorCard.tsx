import { Link } from 'react-router-dom';
import type { DoctorListItem } from '../types/doctor';
import { doctorPath } from '../routes/paths';
import { formatShortDate, weeklyDaySummary } from '../utils/date';
import DoctorAvatar from './DoctorAvatar';

interface DoctorCardProps {
  doctor: DoctorListItem;
  /** Selected appointment date from the discovery filters, if any. */
  selectedDate?: string;
  /** Current discovery query string, so the back link keeps the filters. */
  listSearch?: string;
}

/** Reusable doctor card for the discovery grid. Shows only real profile data. */
export default function DoctorCard({ doctor, selectedDate, listSearch }: DoctorCardProps) {
  const nameId = `doctor-card-name-${doctor.id}`;
  const onDate = selectedDate && doctor.availabilityOnDate ? doctor.availabilityOnDate : null;
  const weekSummary = weeklyDaySummary(doctor.availability);

  return (
    <article className="doctor-card" aria-labelledby={nameId}>
      <div className="doctor-card-head">
        <DoctorAvatar name={doctor.name} imageUrl={doctor.profileImageUrl} />
        <div className="doctor-card-title">
          <h3 id={nameId} className="doctor-name">
            {doctor.name}
          </h3>
          <p className="doctor-specialty">{doctor.specialty}</p>
        </div>
      </div>

      <dl className="doctor-facts">
        <div>
          <dt>Experience</dt>
          <dd>
            {doctor.experience} {doctor.experience === 1 ? 'year' : 'years'}
          </dd>
        </div>
        <div>
          <dt>Consultation fee</dt>
          <dd>{doctor.fees.toLocaleString()}</dd>
        </div>
      </dl>

      {(doctor.qualifications.length > 0 || doctor.languages.length > 0 || doctor.clinicLocation) && (
        <ul className="doctor-optional">
          {doctor.qualifications.length > 0 && (
            <li>
              <span className="doctor-optional-label">Qualifications:</span> {doctor.qualifications.join(', ')}
            </li>
          )}
          {doctor.languages.length > 0 && (
            <li>
              <span className="doctor-optional-label">Languages:</span> {doctor.languages.join(', ')}
            </li>
          )}
          {doctor.clinicLocation && (
            <li>
              <span className="doctor-optional-label">Clinic:</span> {doctor.clinicLocation}
            </li>
          )}
        </ul>
      )}

      <div className="doctor-availability">
        {onDate ? (
          onDate.availableSlots > 0 ? (
            <p className="availability-line availability-line-yes">
              <span className="status-icon" aria-hidden="true">
                ✓
              </span>
              <span>
                <strong>{onDate.availableSlots}</strong>{' '}
                {onDate.availableSlots === 1 ? 'slot' : 'slots'} available on {formatShortDate(onDate.date)}
              </span>
            </p>
          ) : (
            <p className="availability-line availability-line-no">
              <span className="status-icon" aria-hidden="true">
                ×
              </span>
              <span>No slots available on {formatShortDate(onDate.date)}</span>
            </p>
          )
        ) : weekSummary ? (
          <p className="availability-line">
            <span className="status-icon" aria-hidden="true">
              ✓
            </span>
            <span>Available {weekSummary}</span>
          </p>
        ) : (
          <p className="availability-line availability-line-muted">Weekly schedule not published yet</p>
        )}
      </div>

      <div className="doctor-card-footer">
        <Link
          className="btn btn-primary btn-block"
          to={doctorPath(doctor.id, selectedDate)}
          state={listSearch ? { fromSearch: listSearch } : undefined}
          aria-label={`View slots for ${doctor.name}`}
        >
          View Slots
        </Link>
      </div>
    </article>
  );
}
