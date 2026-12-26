import type { AppointmentStatus, WaitlistStatus } from '../types/appointment';
import {
  APPOINTMENT_STATUS_LABEL,
  WAITLIST_STATUS_LABEL,
  statusTone,
} from '../utils/appointmentLabels';

interface StatusBadgeProps {
  status: AppointmentStatus | WaitlistStatus;
  kind?: 'appointment' | 'waitlist';
}

/** Text + icon status badge, so status never depends on colour alone. */
export default function StatusBadge({ status, kind = 'appointment' }: StatusBadgeProps) {
  const label =
    kind === 'waitlist'
      ? WAITLIST_STATUS_LABEL[status as WaitlistStatus]
      : APPOINTMENT_STATUS_LABEL[status as AppointmentStatus];
  const tone = statusTone(status);
  const icon =
    tone === 'success' ? '✓' : tone === 'danger' ? '×' : tone === 'info' ? '●' : '•';
  return (
    <span className={`status-badge status-badge-${tone}`}>
      <span className="status-badge-icon" aria-hidden="true">
        {icon}
      </span>
      {label}
    </span>
  );
}
