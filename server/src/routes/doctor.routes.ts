import { Router } from 'express';
import {
  getDoctorAvailabilityHandler,
  getDoctorHandler,
  getDoctorSlotsHandler,
  listDoctorsHandler,
} from '../controllers/doctor.controller.js';
import { validate } from '../middleware/validate.js';
import {
  doctorAvailabilityQuerySchema,
  doctorIdParamsSchema,
  doctorListQuerySchema,
  doctorSlotsQuerySchema,
} from '../validators/doctor.validators.js';

const doctorRouter = Router();

doctorRouter.get('/', validate({ query: doctorListQuerySchema }), listDoctorsHandler);

doctorRouter.get(
  '/:doctorId/slots',
  validate({ params: doctorIdParamsSchema, query: doctorSlotsQuerySchema }),
  getDoctorSlotsHandler,
);

doctorRouter.get(
  '/:doctorId/availability',
  validate({ params: doctorIdParamsSchema, query: doctorAvailabilityQuerySchema }),
  getDoctorAvailabilityHandler,
);

doctorRouter.get('/:doctorId', validate({ params: doctorIdParamsSchema }), getDoctorHandler);

export default doctorRouter;
