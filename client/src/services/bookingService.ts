import { apiClient } from './apiClient';
import type { ApiResponse } from '../types/api';
import type {
  Appointment,
  AppointmentType,
  BookingPatientDetails,
  SlotHold,
} from '../types/booking';

/** POST /api/slots/hold - atomically hold an available slot for the signed-in patient. */
export async function createSlotHold(doctorId: string, startTime: string): Promise<SlotHold> {
  const response = await apiClient.post<ApiResponse<{ hold: SlotHold }>>('/slots/hold', {
    doctorId,
    startTime,
  });
  return response.data.data!.hold;
}

/** GET /api/slots/hold/:holdId - current state of the patient's own hold. */
export async function getSlotHold(holdId: string, signal?: AbortSignal): Promise<SlotHold> {
  const response = await apiClient.get<ApiResponse<{ hold: SlotHold }>>(
    `/slots/hold/${encodeURIComponent(holdId)}`,
    { signal },
  );
  return response.data.data!.hold;
}

/** DELETE /api/slots/hold/:holdId - release a hold voluntarily (idempotent). */
export async function releaseSlotHold(holdId: string): Promise<SlotHold> {
  const response = await apiClient.delete<ApiResponse<{ hold: SlotHold }>>(
    `/slots/hold/${encodeURIComponent(holdId)}`,
  );
  return response.data.data!.hold;
}

export interface CreateAppointmentInput {
  holdId: string;
  doctorId: string;
  appointmentDate: string;
  type: AppointmentType;
  patient: BookingPatientDetails;
}

/**
 * POST /api/appointments - convert the active hold into an appointment.
 * The Idempotency-Key header makes network retries and double clicks safe:
 * the server returns the original appointment instead of creating a duplicate.
 */
export async function createAppointment(
  input: CreateAppointmentInput,
  idempotencyKey: string,
): Promise<Appointment> {
  const response = await apiClient.post<ApiResponse<{ appointment: Appointment }>>(
    '/appointments',
    input,
    { headers: { 'Idempotency-Key': idempotencyKey } },
  );
  return response.data.data!.appointment;
}
