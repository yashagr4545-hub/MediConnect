import { Router } from 'express';
import { ROLES } from '../constants/roles.js';
import {
  createHoldHandler,
  getHoldHandler,
  releaseHoldHandler,
} from '../controllers/booking.controller.js';
import { authenticate, requireActiveUser } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/authorize.js';
import { csrfProtection } from '../middleware/csrf.js';
import { holdRateLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { createSlotHoldSchema, holdIdParamsSchema } from '../validators/booking.validators.js';

const slotRouter = Router();

slotRouter.use(csrfProtection);

const patientOnly = [authenticate, requireActiveUser, authorizeRoles(ROLES.PATIENT)];

slotRouter.post(
  '/hold',
  ...patientOnly,
  holdRateLimiter,
  validate({ body: createSlotHoldSchema }),
  createHoldHandler,
);

slotRouter.get(
  '/hold/:holdId',
  ...patientOnly,
  validate({ params: holdIdParamsSchema }),
  getHoldHandler,
);

slotRouter.delete(
  '/hold/:holdId',
  ...patientOnly,
  validate({ params: holdIdParamsSchema }),
  releaseHoldHandler,
);

export default slotRouter;
