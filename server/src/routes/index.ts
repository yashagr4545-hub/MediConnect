import { Router } from 'express';
import healthRouter from './health.routes.js';
import authRouter from './auth.routes.js';
import doctorRouter from './doctor.routes.js';
import slotRouter from './slot.routes.js';
import appointmentRouter from './appointment.routes.js';
import doctorScheduleRouter from './doctorSchedule.routes.js';
import adminRouter from './admin.routes.js';
import waitlistRouter from './waitlist.routes.js';

/**
 * Central API router. Mount future feature routers here:
 *   apiRouter.use('/auth', authRouter);
 *   apiRouter.use('/doctors', doctorRouter);
 *   apiRouter.use('/slots', slotRouter);
 *   apiRouter.use('/appointments', appointmentRouter);
 */
const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/doctors', doctorRouter);
apiRouter.use('/slots', slotRouter);
apiRouter.use('/appointments', appointmentRouter);
apiRouter.use('/doctor', doctorScheduleRouter);
apiRouter.use('/admin', adminRouter);
apiRouter.use('/waitlist', waitlistRouter);

export default apiRouter;
