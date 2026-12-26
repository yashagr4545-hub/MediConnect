import type { Request, Response } from 'express';
import {
  getDoctorAvailability,
  getDoctorById,
  getDoctorSlots,
  listDoctors,
} from '../services/doctor.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import type {
  DoctorAvailabilityQuery,
  DoctorListQuery,
  DoctorSlotsQuery,
} from '../validators/doctor.validators.js';

/** GET /api/doctors - paginated public doctor listing with search, filters and sorting. */
export async function listDoctorsHandler(req: Request, res: Response): Promise<void> {
  const result = await listDoctors(req.query as unknown as DoctorListQuery);
  sendSuccess(res, 200, 'Doctors loaded successfully', result);
}

/** GET /api/doctors/:doctorId - public profile of one active doctor. */
export async function getDoctorHandler(req: Request, res: Response): Promise<void> {
  const doctorId = String(req.params.doctorId);
  const doctor = await getDoctorById(doctorId);
  sendSuccess(res, 200, 'Doctor loaded successfully', { doctor });
}

/** GET /api/doctors/:doctorId/slots?date=YYYY-MM-DD - read-only slot availability. */
export async function getDoctorSlotsHandler(req: Request, res: Response): Promise<void> {
  const doctorId = String(req.params.doctorId);
  const { date } = req.query as unknown as DoctorSlotsQuery;
  const result = await getDoctorSlots(doctorId, date);
  sendSuccess(res, 200, 'Doctor slots loaded successfully', result);
}

/** GET /api/doctors/:doctorId/availability - detailed date or range availability. */
export async function getDoctorAvailabilityHandler(req: Request, res: Response): Promise<void> {
  const doctorId = String(req.params.doctorId);
  const query = req.query as unknown as DoctorAvailabilityQuery;
  const result = await getDoctorAvailability(doctorId, query);
  sendSuccess(res, 200, 'Doctor availability loaded successfully', result);
}
