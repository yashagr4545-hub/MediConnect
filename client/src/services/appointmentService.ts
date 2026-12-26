import { apiClient } from './apiClient';
import type { ApiResponse } from '../types/api';
import type {
  AdminAppointmentsResult,
  AdminAppointment,
  AppointmentStatus,
  AppointmentType,
  CancelAppointmentPayload,
  CancelAppointmentResult,
  DoctorScheduleFilter,
  DoctorScheduleResult,
  PatientAppointmentFilter,
  PatientAppointmentsResult,
} from '../types/appointment';

export interface PatientAppointmentsParams {
  filter?: PatientAppointmentFilter;
  type?: AppointmentType | '';
  search?: string;
  page?: number;
  limit?: number;
  sort?: 'asc' | 'desc';
}

export interface DoctorAppointmentsParams {
  filter?: DoctorScheduleFilter;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
  sortOrder?: 'asc' | 'desc';
}

export interface AdminAppointmentsParams {
  status?: AppointmentStatus | '';
  type?: AppointmentType | '';
  doctorId?: string;
  patientId?: string;
  specialty?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  page?: number;
  limit?: number;
  sortBy?: 'startTime' | 'createdAt' | 'status';
  sortOrder?: 'asc' | 'desc';
}

function cleanParams(params: Record<string, unknown>): Record<string, string | number> {
  const cleaned: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    cleaned[key] = value as string | number;
  }
  return cleaned;
}

/** GET /api/appointments/me - own appointment history. */
export async function getMyAppointments(
  params: PatientAppointmentsParams = {},
  signal?: AbortSignal,
): Promise<PatientAppointmentsResult> {
  const response = await apiClient.get<ApiResponse<PatientAppointmentsResult>>('/appointments/me', {
    params: cleanParams(params as unknown as Record<string, unknown>),
    signal,
  });
  return response.data.data!;
}

/** PATCH /api/appointments/:id/cancel - cancel an eligible appointment. */
export async function cancelAppointment(
  appointmentId: string,
  payload: CancelAppointmentPayload,
): Promise<CancelAppointmentResult> {
  const response = await apiClient.patch<ApiResponse<CancelAppointmentResult>>(
    `/appointments/${encodeURIComponent(appointmentId)}/cancel`,
    payload,
  );
  return response.data.data!;
}

/** GET /api/doctor/appointments - authenticated doctor's own schedule. */
export async function getDoctorAppointments(
  params: DoctorAppointmentsParams = {},
  signal?: AbortSignal,
): Promise<DoctorScheduleResult> {
  const response = await apiClient.get<ApiResponse<DoctorScheduleResult>>('/doctor/appointments', {
    params: cleanParams(params as unknown as Record<string, unknown>),
    signal,
  });
  return response.data.data!;
}

/** GET /api/admin/appointments - admin-only platform appointment management. */
export async function getAdminAppointments(
  params: AdminAppointmentsParams = {},
  signal?: AbortSignal,
): Promise<AdminAppointmentsResult> {
  const response = await apiClient.get<ApiResponse<AdminAppointmentsResult>>('/admin/appointments', {
    params: cleanParams(params as unknown as Record<string, unknown>),
    signal,
  });
  return response.data.data!;
}

export type { AdminAppointment };
