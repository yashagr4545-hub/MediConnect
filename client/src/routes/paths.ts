import { ROLES, type Role } from '../types/auth';

/** Central route path constants. Add feature paths here in later phases. */
export const ROUTES = {
  HOME: '/',
  LOGIN: '/login',
  REGISTER: '/register',
  PATIENT_DASHBOARD: '/patient/dashboard',
  DOCTOR_DASHBOARD: '/doctor/dashboard',
  ADMIN_DASHBOARD: '/admin/dashboard',
  DOCTORS: '/doctors',
  DOCTOR_DETAILS: '/doctors/:doctorId',
  NOT_FOUND: '*',
} as const;

/** Link to one doctor's profile and slot availability page. */
export function doctorPath(doctorId: string, date?: string): string {
  const base = `${ROUTES.DOCTORS}/${encodeURIComponent(doctorId)}`;
  return date ? `${base}?date=${encodeURIComponent(date)}` : base;
}

/** The dashboard route that belongs to a role. */
export function dashboardPathForRole(role: Role): string {
  switch (role) {
    case ROLES.PATIENT:
      return ROUTES.PATIENT_DASHBOARD;
    case ROLES.DOCTOR:
      return ROUTES.DOCTOR_DASHBOARD;
    case ROLES.ADMIN:
      return ROUTES.ADMIN_DASHBOARD;
  }
}

/** Human-readable role label. */
export function roleLabel(role: Role): string {
  switch (role) {
    case ROLES.PATIENT:
      return 'Patient';
    case ROLES.DOCTOR:
      return 'Doctor';
    case ROLES.ADMIN:
      return 'Administrator';
  }
}
