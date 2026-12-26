import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { getAllowedOrigins } from './config/cors.js';
import { isProduction } from './config/env.js';
import { ApiError } from './utils/ApiError.js';
import { apiRateLimiter } from './middleware/rateLimit.js';
import { errorHandler } from './middleware/errorHandler.js';
import { notFoundHandler } from './middleware/notFound.js';
import apiRouter from './routes/index.js';

/** Maximum accepted JSON and form body size. */
export const REQUEST_BODY_LIMIT = '10kb';

/**
 * Build the Express application. The app is kept separate from server.ts so
 * that it can be imported by tests without opening a port.
 */
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');

  // Behind a reverse proxy in production, trust one proxy hop for correct client IPs.
  if (isProduction) {
    app.set('trust proxy', 1);
  }

  // Security headers. The API sends JSON only, so the default policy is enough.
  app.use(helmet());

  // CORS: only the origins listed in CLIENT_URL are allowed.
  app.use(
    cors({
      origin(origin, callback) {
        // Requests without an Origin header (curl, same-origin) are allowed.
        if (!origin) {
          callback(null, true);
          return;
        }
        if (getAllowedOrigins().includes(origin)) {
          callback(null, true);
          return;
        }
        callback(ApiError.forbidden('Origin is not allowed by the CORS policy'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'Idempotency-Key'],
      maxAge: 600,
    }),
  );

  // Request parsing with a size limit to reduce abuse.
  app.use(express.json({ limit: REQUEST_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: REQUEST_BODY_LIMIT }));

  // HTTP request logging. morgan does not log headers or bodies.
  app.use(morgan(isProduction ? 'combined' : 'dev'));

  // REST API with the global rate limiter.
  app.use('/api', apiRateLimiter, apiRouter);

  // 404 handler and central error handler must be registered last.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
