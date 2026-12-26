/** Application roles. Keep in sync with server/src/constants/roles.ts. */
export const ROLES = {
  PATIENT: 'PATIENT',
  DOCTOR: 'DOCTOR',
  ADMIN: 'ADMIN',
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

export interface PatientProfile {
  id: string;
  name: string;
  contact: string;
}

export interface DoctorAvailability {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  isActive: boolean;
}

export interface DoctorProfile {
  id: string;
  specialty: string;
  experience: number;
  fees: number;
  availability: DoctorAvailability[];
}

export type UserProfile = PatientProfile | DoctorProfile;

/** Authenticated user returned by /api/auth/login and /api/auth/me. */
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  profile: UserProfile | null;
}

export interface AuthResult {
  user: AuthUser;
  profile: UserProfile | null;
}

/** Roles a visitor can choose on the public registration page. */
export const REGISTRATION_ROLES = [ROLES.PATIENT, ROLES.DOCTOR] as const;
export type RegistrationRole = (typeof REGISTRATION_ROLES)[number];

export interface RegisterInput {
  name: string;
  email: string;
  contact: string;
  password: string;
  confirmPassword: string;
  role: RegistrationRole;
  specialty?: string;
  experience?: number;
  fees?: number;
  termsAccepted: boolean;
}

export interface LoginInput {
  email: string;
  password: string;
}
