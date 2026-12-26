/** Booking types. Keep in sync with server/src/services/booking.service.ts. */

export type HoldStatus = 'ACTIVE' | 'CONSUMED' | 'RELEASED' | 'EXPIRED';

export interface SlotHold {
  id: string;
  doctorId: string;
  /** ISO-8601 UTC timestamp. */
  startTime: string;
  /** ISO-8601 UTC timestamp. */
  endTime: string;
  /** Server-side expiry timestamp. The countdown is calculated from this value. */
  lockedUntil: string;
  createdAt: string;
  status: HoldStatus;
  appointmentId: string | null;
}

export type AppointmentType = 'IN_PERSON' | 'VIDEO';

/** Patient confirmation details sent with a booking request. */
export interface BookingPatientDetails {
  name: string;
  email: string;
  contact: string;
}

export type AppointmentStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';

export interface AppointmentDoctor {
  id: string;
  name: string;
  specialty: string;
  clinicLocation: string | null;
  fees: number;
}

export interface Appointment {
  id: string;
  doctorId: string;
  patientId: string;
  startTime: string;
  endTime: string;
  type: AppointmentType;
  status: AppointmentStatus;
  createdAt: string;
  doctor: AppointmentDoctor | null;
}
