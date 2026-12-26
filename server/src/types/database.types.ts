import type { HydratedDocument, Types } from 'mongoose';
import type { Role } from '../constants/roles.js';

/** Appointment type values stored in the `appointments` collection. */
export const APPOINTMENT_TYPES = {
  IN_PERSON: 'IN_PERSON',
  VIDEO: 'VIDEO',
} as const;

export type AppointmentType = (typeof APPOINTMENT_TYPES)[keyof typeof APPOINTMENT_TYPES];

/** Appointment status values stored in the `appointments` collection. */
export const APPOINTMENT_STATUSES = {
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  CANCELLED: 'CANCELLED',
  COMPLETED: 'COMPLETED',
  NO_SHOW: 'NO_SHOW',
} as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[keyof typeof APPOINTMENT_STATUSES];

/** Cancellation reasons accepted by PATCH /api/appointments/:id/cancel. */
export const CANCELLATION_REASONS = {
  SCHEDULE_CONFLICT: 'SCHEDULE_CONFLICT',
  PERSONAL_REASONS: 'PERSONAL_REASONS',
  FEELING_BETTER: 'FEELING_BETTER',
  FOUND_ANOTHER_DOCTOR: 'FOUND_ANOTHER_DOCTOR',
  OTHER: 'OTHER',
} as const;

export type CancellationReason = (typeof CANCELLATION_REASONS)[keyof typeof CANCELLATION_REASONS];

/** Waitlist status values stored in the `waitlist` collection. */
export const WAITLIST_STATUSES = {
  WAITING: 'WAITING',
  NOTIFIED: 'NOTIFIED',
  BOOKED: 'BOOKED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
} as const;

export type WaitlistStatus = (typeof WAITLIST_STATUSES)[keyof typeof WAITLIST_STATUSES];

/** A patient can have at most one active (WAITING or NOTIFIED) entry per doctor and date. */
export const ACTIVE_WAITLIST_STATUSES = [
  WAITLIST_STATUSES.WAITING,
  WAITLIST_STATUSES.NOTIFIED,
] as const satisfies readonly WaitlistStatus[];

/** Queue status values stored in the `queue` collection. */
export const QUEUE_STATUSES = {
  WAITING: 'WAITING',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  SKIPPED: 'SKIPPED',
  CANCELLED: 'CANCELLED',
} as const;

export type QueueStatus = (typeof QUEUE_STATUSES)[keyof typeof QUEUE_STATUSES];

/** Day of week for availability schedules: 0 = Sunday ... 6 = Saturday. */
export const DAYS_OF_WEEK = [0, 1, 2, 3, 4, 5, 6] as const;
export type DayOfWeek = (typeof DAYS_OF_WEEK)[number];

export interface Timestamps {
  createdAt: Date;
  updatedAt: Date;
}

/** One weekly availability schedule of a doctor. Times use 24-hour `HH:mm` format. */
export interface IDoctorAvailability {
  dayOfWeek: DayOfWeek;
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  isActive: boolean;
}

/** `users` collection. `passwordHash` and `tokenVersion` are `select: false` in the schema. */
export interface IUser extends Timestamps {
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  /** bcrypt hash of the password. Never returned by API responses. */
  passwordHash?: string;
  /** Incremented on logout to revoke all tokens issued before the logout. */
  tokenVersion?: number;
}

/** `doctors` collection. Additional profile fields are optional so older documents stay valid. */
export interface IDoctor extends Timestamps {
  userId: Types.ObjectId;
  specialty: string;
  experience: number;
  fees: number;
  availability: IDoctorAvailability[];
  biography?: string;
  qualifications?: string[];
  languages?: string[];
  profileImageUrl?: string;
  clinicLocation?: string;
}

/** `patients` collection. */
export interface IPatient extends Timestamps {
  userId: Types.ObjectId;
  name: string;
  contact: string;
}

/** `appointments` collection. Dates are stored in UTC. */
export interface IAppointment extends Timestamps {
  doctorId: Types.ObjectId;
  patientId: Types.ObjectId;
  startTime: Date;
  endTime: Date;
  type: AppointmentType;
  status: AppointmentStatus;
  /** Phase 07 cancellation audit fields. Null for appointments that are not cancelled. */
  cancelledAt?: Date | null;
  cancelledBy?: Types.ObjectId | null;
  cancellationReason?: CancellationReason | null;
  cancellationNote?: string | null;
}

/** `slotHolds` collection. Documents expire through a TTL index on `lockedUntil`. */
export interface ISlotHold extends Timestamps {
  doctorId: Types.ObjectId;
  patientId: Types.ObjectId;
  startTime: Date;
  endTime: Date;
  /** Server-side expiry timestamp. A hold is active only while `lockedUntil > now`. */
  lockedUntil: Date;
  /** True only while the hold can still be used. Released, expired and consumed holds set it to false. */
  active: boolean;
  /** Set when the hold was converted into an appointment. */
  consumedAt?: Date | null;
  /** Appointment created from this hold. */
  appointmentId?: Types.ObjectId | null;
  /** Idempotency key of the booking request that consumed the hold. */
  bookingKey?: string | null;
  /** Set when the hold was released or expired. */
  releasedAt?: Date | null;
}

export interface ISlotHoldMethods {
  /** Returns true when the hold is no longer valid at the given time (default: now). */
  isExpired(now?: Date): boolean;
}

/** `waitlist` collection. `date` is normalized to UTC midnight. */
export interface IWaitlistEntry extends Timestamps {
  patientId: Types.ObjectId;
  doctorId: Types.ObjectId;
  date: Date;
  joinedAt: Date;
  status: WaitlistStatus;
  /** Higher priority entries are offered a released slot first; ties use joinedAt. */
  priority?: number;
  /** Phase 07 released-slot offer details for NOTIFIED entries. */
  offeredSlotStart?: Date | null;
  offeredSlotEnd?: Date | null;
  offerExpiresAt?: Date | null;
  notifiedAt?: Date | null;
  processedAt?: Date | null;
}

/** `queue` collection. `appointmentDate` is normalized to UTC midnight. */
export interface IQueueEntry extends Timestamps {
  appointmentId: Types.ObjectId;
  doctorId: Types.ObjectId;
  appointmentDate: Date;
  tokenNumber: number;
  status: QueueStatus;
}

export type UserDocument = HydratedDocument<IUser>;
export type DoctorDocument = HydratedDocument<IDoctor>;
export type PatientDocument = HydratedDocument<IPatient>;
export type AppointmentDocument = HydratedDocument<IAppointment>;
export type SlotHoldDocument = HydratedDocument<ISlotHold, ISlotHoldMethods>;
export type WaitlistDocument = HydratedDocument<IWaitlistEntry>;
export type QueueDocument = HydratedDocument<IQueueEntry>;
