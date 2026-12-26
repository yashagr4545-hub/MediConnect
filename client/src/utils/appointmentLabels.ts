import type {
  AppointmentStatus,
  AppointmentType,
  CancellationReason,
  WaitlistStatus,
} from '../types/appointment';

export const APPOINTMENT_STATUS_LABEL: Record<AppointmentStatus, string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
  NO_SHOW: 'No show',
};

export const APPOINTMENT_TYPE_LABEL: Record<AppointmentType, string> = {
  IN_PERSON: 'In person',
  VIDEO: 'Video consultation',
};

export const CANCELLATION_REASON_OPTIONS: Array<{ value: CancellationReason; label: string }> = [
  { value: 'SCHEDULE_CONFLICT', label: 'Schedule conflict' },
  { value: 'PERSONAL_REASONS', label: 'Personal reasons' },
  { value: 'FEELING_BETTER', label: 'Feeling better' },
  { value: 'FOUND_ANOTHER_DOCTOR', label: 'Found another doctor' },
  { value: 'OTHER', label: 'Other' },
];

export const CANCELLATION_REASON_LABEL: Record<CancellationReason, string> = {
  SCHEDULE_CONFLICT: 'Schedule conflict',
  PERSONAL_REASONS: 'Personal reasons',
  FEELING_BETTER: 'Feeling better',
  FOUND_ANOTHER_DOCTOR: 'Found another doctor',
  OTHER: 'Other',
};

export const WAITLIST_STATUS_LABEL: Record<WaitlistStatus, string> = {
  WAITING: 'Waiting',
  NOTIFIED: 'Offer open',
  BOOKED: 'Booked',
  CANCELLED: 'Declined',
  EXPIRED: 'Expired',
};

/** CSS tone suffix for status badges. */
export function statusTone(status: AppointmentStatus | WaitlistStatus): string {
  switch (status) {
    case 'CONFIRMED':
    case 'BOOKED':
      return 'success';
    case 'PENDING':
    case 'WAITING':
    case 'NOTIFIED':
      return 'info';
    case 'CANCELLED':
    case 'NO_SHOW':
    case 'EXPIRED':
      return 'danger';
    case 'COMPLETED':
      return 'neutral';
    default:
      return 'neutral';
  }
}

export function cancellationPolicyText(cutoffMinutes: number): string {
  if (cutoffMinutes <= 0) {
    return 'You can cancel an appointment until its scheduled start time.';
  }
  const unit = cutoffMinutes === 1 ? 'minute' : 'minutes';
  return `You can cancel an appointment until ${cutoffMinutes} ${unit} before its scheduled start time. Appointments that start sooner cannot be cancelled online.`;
}
