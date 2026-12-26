import { Router } from 'express';
import { ROLES } from '../constants/roles.js';
import { listAdminAppointmentsHandler } from '../controllers/appointment.controller.js';
import { authenticate, requireActiveUser } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { adminAppointmentsQuerySchema } from '../validators/appointment.validators.js';

const adminRouter = Router();

/** GET /api/admin/appointments - admin-only platform appointment management. */
adminRouter.get(
  '/appointments',
  authenticate,
  requireActiveUser,
  authorizeRoles(ROLES.ADMIN),
  validate({ query: adminAppointmentsQuerySchema }),
  listAdminAppointmentsHandler,
);

export default adminRouter;
