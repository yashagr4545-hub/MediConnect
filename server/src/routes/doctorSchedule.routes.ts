import { Router } from 'express';
import { ROLES } from '../constants/roles.js';
import { listDoctorAppointmentsHandler } from '../controllers/appointment.controller.js';
import { authenticate, requireActiveUser } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { doctorAppointmentsQuerySchema } from '../validators/appointment.validators.js';

const doctorScheduleRouter = Router();

/** GET /api/doctor/appointments - doctor-only own schedule. */
doctorScheduleRouter.get(
  '/appointments',
  authenticate,
  requireActiveUser,
  authorizeRoles(ROLES.DOCTOR),
  validate({ query: doctorAppointmentsQuerySchema }),
  listDoctorAppointmentsHandler,
);

export default doctorScheduleRouter;
