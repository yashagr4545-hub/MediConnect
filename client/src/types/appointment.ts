import type { AppointmentStatus, AppointmentType } from './booking';

export type { AppointmentStatus, AppointmentType };

export type CancellationReason =
  | 'SCHEDULE_CONFLICT'
  | 'PERSONAL_REASONS'
  | 'FEELING_BETTER'
  | 'FOUND_ANOTHER_DOCTOR'
  | 'OTHER';

export interface AppointmentPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface PatientAppointmentDoctor {
  id: string;
  name: string;
  specialty: string;
  profileImageUrl: string | null;
  clinicLocation: string | null;
  fees: number;
}

/** One appointment in GET /api/appointments/me. */
export interface PatientAppointment {
  id: string;
  reference: string;
  doctorId: string;
  startTime: string;
  endTime: string;
  type: AppointmentType;
  status: AppointmentStatus;
  createdAt: string;
  cancelledAt: string | null;
  cancellationReason: CancellationReason | null;
  cancellationNote: string | null;
  doctor: PatientAppointmentDoctor | null;
  canCancel: boolean;
  cancellationBlockedReason: string | null;
}

export type PatientAppointmentFilter = 'upcoming' | 'past' | 'cancelled' | 'all';

export interface PatientAppointmentsResult {
  appointments: PatientAppointment[];
  pagination: AppointmentPagination;
  summary: { total: number; upcoming: number; past: number; cancelled: number; completed: number };
  policy: { cutoffMinutes: number };
  filters: {
    filter: PatientAppointmentFilter;
    type: AppointmentType | null;
    search: string | null;
    sort: 'asc' | 'desc';
  };
}

export interface CancelAppointmentPayload {
  reason?: CancellationReason;
  note?: string;
}

export interface CancelAppointmentResult {
  appointment: PatientAppointment;
  slotReleased: boolean;
  waitlistOfferCreated: boolean;
  policy: { cutoffMinutes: number };
}

/** One appointment in GET /api/doctor/appointments. */
export interface DoctorScheduleAppointment {
  id: string;
  reference: string;
  doctorId: string;
  patientId: string;
  patient: { id: string; name: string } | null;
  startTime: string;
  endTime: string;
  type: AppointmentType;
  status: AppointmentStatus;
  createdAt: string;
  cancelledAt: string | null;
  cancellationReason: CancellationReason | null;
}

export type DoctorScheduleFilter = 'today' | 'upcoming' | 'past' | 'cancelled' | 'all';

export interface DoctorScheduleResult {
  appointments: DoctorScheduleAppointment[];
  pagination: AppointmentPagination;
  summary: {
    total: number;
    today: number;
    upcoming: number;
    past: number;
    completed: number;
    cancelled: number;
  };
  filters: {
    filter: DoctorScheduleFilter;
    dateFrom: string | null;
    dateTo: string | null;
    sortOrder: 'asc' | 'desc';
  };
}

/** One appointment in GET /api/admin/appointments. */
export interface AdminAppointment {
  id: string;
  reference: string;
  doctorId: string;
  patientId: string;
  startTime: string;
  endTime: string;
  type: AppointmentType;
  status: AppointmentStatus;
  createdAt: string;
  cancelledAt: string | null;
  cancellationReason: CancellationReason | null;
  doctor: {
    id: string;
    name: string;
    specialty: string;
    profileImageUrl: string | null;
    clinicLocation: string | null;
  } | null;
  patient: { id: string; name: string } | null;
}

export interface AdminAppointmentsResult {
  appointments: AdminAppointment[];
  pagination: AppointmentPagination;
  summary: {
    total: number;
    pending: number;
    confirmed: number;
    cancelled: number;
    completed: number;
    today: number;
  };
  filters: {
    status: AppointmentStatus | null;
    type: AppointmentType | null;
    doctorId: string | null;
    patientId: string | null;
    specialty: string | null;
    dateFrom: string | null;
    dateTo: string | null;
    search: string | null;
    sortBy: 'startTime' | 'createdAt' | 'status';
    sortOrder: 'asc' | 'desc';
  };
}

export interface WaitlistDoctor {
  id: string;
  name: string;
  specialty: string;
  profileImageUrl: string | null;
  clinicLocation: string | null;
  fees: number;
}

export type WaitlistStatus = 'WAITING' | 'NOTIFIED' | 'BOOKED' | 'CANCELLED' | 'EXPIRED';

export interface WaitlistEntry {
  id: string;
  doctorId: string;
  date: string;
  status: WaitlistStatus;
  priority: number;
  joinedAt: string;
  notifiedAt: string | null;
  processedAt: string | null;
  offerStartTime: string | null;
  offerEndTime: string | null;
  offerExpiresAt: string | null;
  doctor: WaitlistDoctor | null;
}

export interface WaitlistResult {
  entries: WaitlistEntry[];
  offerWindowMinutes: number;
}
