export interface ErrorDetail {
  field?: string;
  message: string;
}

/**
 * Operational error that carries an HTTP status code and safe public details.
 * The error handler turns it into the standard API error response.
 */
export class ApiError extends Error {
  readonly statusCode: number;
  readonly details?: ErrorDetail[];
  readonly isOperational = true;

  constructor(statusCode: number, message: string, details?: ErrorDetail[]) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.details = details;
    Object.setPrototypeOf(this, ApiError.prototype);
  }

  static badRequest(message = 'Bad request', details?: ErrorDetail[]): ApiError {
    return new ApiError(400, message, details);
  }

  static unauthorized(message = 'Authentication is required'): ApiError {
    return new ApiError(401, message);
  }

  static forbidden(message = 'You do not have permission to access this resource'): ApiError {
    return new ApiError(403, message);
  }

  static notFound(message = 'Resource not found'): ApiError {
    return new ApiError(404, message);
  }

  static conflict(message = 'Resource already exists', details?: ErrorDetail[]): ApiError {
    return new ApiError(409, message, details);
  }

  static unprocessable(message = 'Validation failed', details?: ErrorDetail[]): ApiError {
    return new ApiError(422, message, details);
  }

  static tooManyRequests(message = 'Too many requests, please try again later'): ApiError {
    return new ApiError(429, message);
  }

  static serviceUnavailable(message = 'Service is unavailable'): ApiError {
    return new ApiError(503, message);
  }

  static internal(message = 'An unexpected error occurred'): ApiError {
    return new ApiError(500, message);
  }
}
