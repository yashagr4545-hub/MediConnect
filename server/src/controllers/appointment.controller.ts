import type { Request, Response } from 'express';
import { resolvePatientForUser } from '../services/booking.service.js';
import {
  cancelAppointment,
  getCancellationCutoffMinutes,
  listAdminAppointments,
  listDoctorAppointments,
  listPatientAppointments,
} from '../services/appointmentManagement.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import type {
  AdminAppointmentsQuery,
  AppointmentIdParams,
  CancelAppointmentBody,
  DoctorAppointmentsQuery,
  PatientAppointmentsQuery,
} from '../validators/appointment.validators.js';

/** GET /api/appointments/me - patient's own appointment history. */
export async function listMyAppointmentsHandler(req: Request, res: Response): Promise<void> {
  await resolvePatientForUser(req.user!.id);
  const query = req.query as unknown as PatientAppointmentsQuery;
  const result = await listPatientAppointments(req.user!.id, query);
  sendSuccess(res, 200, 'Appointments loaded successfully', result);
}

/** PATCH /api/appointments/:appointmentId/cancel - cancel an eligible appointment. */
export async function cancelAppointmentHandler(req: Request, res: Response): Promise<void> {
  const { appointmentId } = req.params as unknown as AppointmentIdParams;
  const body = req.body as CancelAppointmentBody;
  const result = await cancelAppointment(req.user!.id, appointmentId, body);
  sendSuccess(
    res,
    200,
    result.waitlistOfferCreated
      ? 'Appointment cancelled. The released slot was offered to the next waitlisted patient.'
      : 'Appointment cancelled successfully',
    result,
  );
}

/** GET /api/doctor/appointments - the authenticated doctor's own schedule. */
export async function listDoctorAppointmentsHandler(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as DoctorAppointmentsQuery;
  const result = await listDoctorAppointments(req.user!.id, query);
  sendSuccess(res, 200, 'Doctor schedule loaded successfully', result);
}

/** GET /api/admin/appointments - platform-wide appointment management list. */
export async function listAdminAppointmentsHandler(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as AdminAppointmentsQuery;
  const result = await listAdminAppointments(query);
  sendSuccess(res, 200, 'Appointments loaded successfully', result);
}

/** Expose the configured cancellation policy for UI copy. */
export async function getCancellationPolicyHandler(_req: Request, res: Response): Promise<void> {
  sendSuccess(res, 200, 'Cancellation policy loaded successfully', {
    cutoffMinutes: getCancellationCutoffMinutes(),
  });
}
