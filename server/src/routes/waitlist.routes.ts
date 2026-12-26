import { Router } from 'express';
import { ROLES } from '../constants/roles.js';
import {
  declineWaitlistOfferHandler,
  joinWaitlistHandler,
  listMyWaitlistHandler,
} from '../controllers/waitlist.controller.js';
import { authenticate, requireActiveUser } from '../middleware/auth.js';
import { authorizeRoles } from '../middleware/authorize.js';
import { csrfProtection } from '../middleware/csrf.js';
import { appointmentRateLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { joinWaitlistBodySchema, waitlistEntryIdParamsSchema } from '../validators/waitlist.validators.js';

const waitlistRouter = Router();

waitlistRouter.use(csrfProtection);

const patientOnly = [authenticate, requireActiveUser, authorizeRoles(ROLES.PATIENT)];

waitlistRouter.post(
  '/',
  ...patientOnly,
  appointmentRateLimiter,
  validate({ body: joinWaitlistBodySchema }),
  joinWaitlistHandler,
);

waitlistRouter.get('/me', ...patientOnly, listMyWaitlistHandler);

waitlistRouter.patch(
  '/entries/:entryId/decline',
  ...patientOnly,
  appointmentRateLimiter,
  validate({ params: waitlistEntryIdParamsSchema }),
  declineWaitlistOfferHandler,
);

export default waitlistRouter;
