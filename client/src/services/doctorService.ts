import { apiClient } from './apiClient';
import type { ApiResponse } from '../types/api';
import type {
  DoctorDetail,
  DoctorListParams,
  DoctorListResult,
  DoctorSlotsResult,
} from '../types/doctor';

const DOCTORS_BASE = '/doctors';

/** Remove empty values so the API receives only the filters that are in use. */
function cleanParams(params: DoctorListParams): Record<string, string | number> {
  const cleaned: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    cleaned[key] = value;
  }
  return cleaned;
}

/** GET /api/doctors - paginated public doctor listing. */
export async function listDoctors(
  params: DoctorListParams = {},
  signal?: AbortSignal,
): Promise<DoctorListResult> {
  const response = await apiClient.get<ApiResponse<DoctorListResult>>(DOCTORS_BASE, {
    params: cleanParams(params),
    signal,
  });
  return response.data.data!;
}

/** GET /api/doctors/:doctorId - public doctor profile. */
export async function getDoctor(doctorId: string, signal?: AbortSignal): Promise<DoctorDetail> {
  const response = await apiClient.get<ApiResponse<{ doctor: DoctorDetail }>>(
    `${DOCTORS_BASE}/${encodeURIComponent(doctorId)}`,
    { signal },
  );
  return response.data.data!.doctor;
}

/** GET /api/doctors/:doctorId/slots?date=YYYY-MM-DD - read-only slot availability. */
export async function getDoctorSlots(
  doctorId: string,
  date: string,
  signal?: AbortSignal,
): Promise<DoctorSlotsResult> {
  const response = await apiClient.get<ApiResponse<DoctorSlotsResult>>(
    `${DOCTORS_BASE}/${encodeURIComponent(doctorId)}/slots`,
    { params: { date }, signal },
  );
  return response.data.data!;
}
