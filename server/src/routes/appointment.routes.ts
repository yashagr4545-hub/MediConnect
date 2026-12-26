import { Router } from 'express';
import { ROLES } from '../constants/roles.js';
import { createAppointmentHandler } from '../controllers/booking.controller.js';
import {
  cancelAppointmentHandler,
  listMyAppointmentsHandler,
} from '../controllers/appointment.controller.js';
import { authenticate, requireActiveUser } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/authorize.js';
import { csrfProtection } from '../middleware/csrf.js';
import { appointmentRateLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { createAppointmentSchema } from '../validators/booking.validators.js';
import {
  appointmentIdParamsSchema,
  cancelAppointmentBodySchema,
  patientAppointmentsQuerySchema,
} from '../validators/appointment.validators.js';

const appointmentRouter = Router();

appointmentRouter.use(csrfProtection);

const patientOnly = [authenticate, requireActiveUser, authorizeRoles(ROLES.PATIENT)];

appointmentRouter.post(
  '/',
  ...patientOnly,
  appointmentRateLimiter,
  validate({ body: createAppointmentSchema }),
  createAppointmentHandler,
);

// Phase 07: patient history and cancellation. `/me` is registered before any
// parameter route so it is never parsed as an appointment ID.
appointmentRouter.get(
  '/me',
  ...patientOnly,
  validate({ query: patientAppointmentsQuerySchema }),
  listMyAppointmentsHandler,
);

appointmentRouter.patch(
  '/:appointmentId/cancel',
  ...patientOnly,
  appointmentRateLimiter,
  validate({ params: appointmentIdParamsSchema, body: cancelAppointmentBodySchema }),
  cancelAppointmentHandler,
);

export default appointmentRouter;
