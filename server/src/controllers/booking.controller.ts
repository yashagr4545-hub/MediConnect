import type { Request, Response } from 'express';
import {
  bookAppointment,
  createSlotHold,
  getSlotHold,
  releaseSlotHold,
  resolvePatientForUser,
} from '../services/booking.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import type {
  CreateAppointmentBody,
  CreateSlotHoldBody,
  HoldIdParams,
} from '../validators/booking.validators.js';

function idempotencyKeyFromRequest(req: Request): string | undefined {
  const raw = req.headers['idempotency-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 100) : undefined;
}

/** POST /api/slots/hold - atomically hold one available slot for the patient. */
export async function createHoldHandler(req: Request, res: Response): Promise<void> {
  const patient = await resolvePatientForUser(req.user!.id);
  const body = req.body as CreateSlotHoldBody;
  const { hold, created } = await createSlotHold(patient.id, body);
  sendSuccess(
    res,
    created ? 201 : 200,
    created ? 'Slot held successfully. Complete the booking within five minutes.' : 'You already hold this slot.',
    { hold },
  );
}

/** GET /api/slots/hold/:holdId - current state of the patient's own hold. */
export async function getHoldHandler(req: Request, res: Response): Promise<void> {
  const patient = await resolvePatientForUser(req.user!.id);
  const { holdId } = req.params as unknown as HoldIdParams;
  const hold = await getSlotHold(patient.id, holdId);
  sendSuccess(res, 200, 'Slot hold loaded successfully', { hold });
}

/** DELETE /api/slots/hold/:holdId - voluntarily release a hold (idempotent). */
export async function releaseHoldHandler(req: Request, res: Response): Promise<void> {
  const patient = await resolvePatientForUser(req.user!.id);
  const { holdId } = req.params as unknown as HoldIdParams;
  const hold = await releaseSlotHold(patient.id, holdId);
  sendSuccess(res, 200, 'Slot hold released', { hold });
}

/** POST /api/appointments - convert the patient's valid hold into an appointment. */
export async function createAppointmentHandler(req: Request, res: Response): Promise<void> {
  const patient = await resolvePatientForUser(req.user!.id);
  const body = req.body as CreateAppointmentBody;
  const { appointment, created } = await bookAppointment(
    patient.id,
    body,
    idempotencyKeyFromRequest(req),
  );
  sendSuccess(
    res,
    created ? 201 : 200,
    created ? 'Appointment booked successfully' : 'Appointment was already booked',
    { appointment },
  );
}
