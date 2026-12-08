/**
 * Application error hierarchy.
 *
 * Throw these from route handlers and services; the global error handler
 * (src/shared/error-handler.ts) turns them into the standard response shape:
 *
 *   { "error": { "code": string, "message": string, "details"?: unknown },
 *     "requestId": string }
 *
 * Never put internal identifiers, SQL, or stack traces in `message`/`details`
 * for 5xx errors (Master Prompt §19 Q10).
 */

export type ErrorDetails = unknown;

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: ErrorDetails;

  constructor(statusCode: number, code: string, message: string, details?: ErrorDetails) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, new.target);
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'Bad request', details?: ErrorDetails) {
    super(400, 'BAD_REQUEST', message, details);
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Request validation failed', details?: ErrorDetails) {
    super(400, 'VALIDATION_ERROR', message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(401, 'UNAUTHORIZED', message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action') {
    super(403, 'FORBIDDEN', message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(404, 'NOT_FOUND', message);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict', details?: ErrorDetails) {
    super(409, 'CONFLICT', message, details);
  }
}

/**
 * Login failure. Deliberately one message for every cause — unknown email,
 * wrong password, inactive/pending/deleted account — so the response can't be
 * used to discover which accounts exist (F-103).
 */
export class InvalidCredentialsError extends AppError {
  constructor() {
    super(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }
}

/**
 * Change password (F-108): the current password didn't verify. A 400, not a
 * 401 — the caller *is* authenticated; this is a wrong value in the request.
 */
export class InvalidCurrentPasswordError extends AppError {
  constructor() {
    super(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
  }
}

/** Throttled. The error handler sends `retryAfterSeconds` as `Retry-After`. */
export class TooManyRequestsError extends AppError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = 'Too many attempts. Try again later.') {
    super(429, 'TOO_MANY_REQUESTS', message);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
