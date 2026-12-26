import { Router } from 'express';
import { login, logout, me, register } from '../controllers/auth.controller.js';
import { authenticate, requireActiveUser } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import { loginRateLimiter, registerRateLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { loginSchema, registerSchema } from '../validators/auth.validators.js';

const authRouter = Router();

authRouter.use(csrfProtection);

authRouter.post('/register', registerRateLimiter, validate({ body: registerSchema }), register);
authRouter.post('/login', loginRateLimiter, validate({ body: loginSchema }), login);
authRouter.post('/logout', logout);
authRouter.get('/me', authenticate, requireActiveUser, me);

export default authRouter;
