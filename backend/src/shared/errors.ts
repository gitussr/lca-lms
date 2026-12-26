/**
 * Application error hierarchy and the error contract (F-002, F-1303).
 *
 * Throw these from route handlers and services; the global error handler
 * (src/shared/error-handler.ts) turns them — and every framework error — into
 * the one response shape the API ever uses for a failure:
 *
 *   { "error": { "code": ErrorCode, "message": string, "details"?: ... },
 *     "requestId": string }
 *
 * - `code` is stable and machine-readable: clients branch on it, never on
 *   `message`. Every code the API can send is listed in `ERROR_CODES`.
 * - `message` is a short, human-readable English sentence.
 * - `details` is only ever sent for 4xx errors, and only what the client may
 *   see. A `VALIDATION_ERROR` always carries `{ fields: FieldError[] }`.
 * - 4xx = the client's fault, 5xx = ours. 401 = not signed in (or the session
 *   is gone); 403 = signed in, or the request is recognized, but not allowed.
 *
 * 5xx responses are always the generic `INTERNAL` body: no message, details,
 * identifiers, SQL or stack traces leave the server (Master Prompt §19 Q10).
 */

/** Every `error.code` the API can send, with its HTTP status. */
export const ERROR_CODES = {
  BAD_REQUEST: 400,
  VALIDATION_ERROR: 400,
  INVALID_CURRENT_PASSWORD: 400,
  INVALID_SET_PASSWORD_LINK: 400,
  UNAUTHORIZED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  CANNOT_CHANGE_OWN_STATUS: 403,
  CANNOT_RESET_OWN_PASSWORD: 403,
  ORIGIN_NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  CONFLICT: 409,
  EMAIL_TAKEN: 409,
  SLUG_TAKEN: 409,
  ENROLLMENT_EXISTS: 409,
  SUBJECT_TITLE_TAKEN: 409,
  CHAPTER_TITLE_TAKEN: 409,
  LESSON_TITLE_TAKEN: 409,
  STORAGE_FULL: 409,
  CALLS_UNAVAILABLE: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  UNSUPPORTED_VIDEO: 415,
  TOO_MANY_REQUESTS: 429,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** Where a field error was found. */
export type FieldLocation = 'body' | 'querystring' | 'params' | 'headers';

/**
 * One invalid input. `path` is the dotted path of the field inside
 * `location` (`"email"`, `"items.0.title"`), or `""` for the whole value.
 */
export interface FieldError {
  location: FieldLocation;
  path: string;
  message: string;
}

export type ErrorDetails = unknown;

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details?: ErrorDetails;

  constructor(statusCode: number, code: ErrorCode, message: string, details?: ErrorDetails) {
    super(message);
    // The catalogue fixes each code's status; a mismatch is a programming error.
    if (ERROR_CODES[code] !== statusCode) {
      throw new TypeError(`${code} must be sent with HTTP ${ERROR_CODES[code]}, not ${statusCode}`);
    }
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

/**
 * Input that is well-formed but invalid. Schema failures are converted to
 * this shape by the error handler; services throw it for rules a schema
 * can't express (e.g. the password policy), with the same `fields` list.
 */
export class ValidationError extends AppError {
  readonly fields: FieldError[];

  constructor(fields: FieldError[], message = 'Request validation failed') {
    super(400, 'VALIDATION_ERROR', message, { fields });
    this.fields = fields;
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

/** F-702: a video over the size limit. `details.maxBytes` lets the client say what the limit is. */
export class PayloadTooLargeError extends AppError {
  constructor(maxBytes: number) {
    super(413, 'PAYLOAD_TOO_LARGE', 'This file is too large', { maxBytes });
  }
}

/** F-702: judged by its content, the uploaded file isn't an MP4 or WebM video. */
export class UnsupportedVideoError extends AppError {
  constructor() {
    super(415, 'UNSUPPORTED_VIDEO', 'This file is not an MP4 or WebM video');
  }
}

/** F-702: storing the video would leave the server too little free disk space. */
export class StorageFullError extends AppError {
  constructor() {
    super(409, 'STORAGE_FULL', 'There is not enough storage space for this video');
  }
}

/** In-app live classes need a media server (`LIVEKIT_*`), and none is set up. */
export class CallsUnavailableError extends AppError {
  constructor() {
    super(409, 'CALLS_UNAVAILABLE', 'Video calls are not set up on this server');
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

/**
 * F-110 lockout guard: an admin can't change their own account status. With
 * it, the admin doing a deactivation always stays active, so the last active
 * admin can never be switched off.
 */
export class CannotChangeOwnStatusError extends AppError {
  constructor() {
    super(403, 'CANNOT_CHANGE_OWN_STATUS', 'You cannot change the status of your own account');
  }
}

/**
 * F-201/F-202: the email belongs to another account — including an archived
 * one, whose address is never reused (F-101). Carries a field error so a form
 * can show it under the email input.
 */
export class EmailTakenError extends AppError {
  constructor() {
    super(409, 'EMAIL_TAKEN', 'An account with this email already exists', {
      fields: [{ location: 'body', path: 'email', message: 'is already in use' }],
    });
  }
}

/**
 * F-109: the set-password link is unknown, used, replaced by a newer one,
 * expired, or its account can no longer use it. One message for every cause,
 * so the response never tells a guesser anything about accounts or links.
 */
export class InvalidSetPasswordLinkError extends AppError {
  constructor() {
    super(
      400,
      'INVALID_SET_PASSWORD_LINK',
      'This link is invalid or has expired. Ask your administrator for a new one.',
    );
  }
}

/**
 * F-109: an admin can't issue a set-password link for their own account —
 * change-password (F-108), which needs the current password, is the way.
 */
export class CannotResetOwnPasswordError extends AppError {
  constructor() {
    super(403, 'CANNOT_RESET_OWN_PASSWORD', 'Use "Change password" to change your own password');
  }
}

/**
 * F-301: another course — archived ones included — already uses this slug.
 * Carries a field error so a form can show it under the slug input.
 */
export class SlugTakenError extends AppError {
  constructor() {
    super(409, 'SLUG_TAKEN', 'Another course already uses this slug', {
      fields: [{ location: 'body', path: 'slug', message: 'is already in use' }],
    });
  }
}

/**
 * F-501: the student already has an enrollment in this course, whatever its
 * status. Changing that enrollment's status (F-502) is the way to re-enroll.
 * Carries a field error so a form can show it under the student input.
 */
export class EnrollmentExistsError extends AppError {
  constructor() {
    super(409, 'ENROLLMENT_EXISTS', 'This student is already enrolled in this course', {
      fields: [
        { location: 'body', path: 'studentId', message: 'is already enrolled in this course' },
      ],
    });
  }
}

/**
 * F-601: another live subject in the same course already has this title
 * (case-insensitive). Carries a field error for the title input.
 */
export class SubjectTitleTakenError extends AppError {
  constructor() {
    super(409, 'SUBJECT_TITLE_TAKEN', 'This course already has a subject with this title', {
      fields: [{ location: 'body', path: 'title', message: 'is already used in this course' }],
    });
  }
}

/**
 * F-602: another live chapter in the same subject already has this title
 * (case-insensitive). Carries a field error for the title input.
 */
export class ChapterTitleTakenError extends AppError {
  constructor() {
    super(409, 'CHAPTER_TITLE_TAKEN', 'This subject already has a chapter with this title', {
      fields: [{ location: 'body', path: 'title', message: 'is already used in this subject' }],
    });
  }
}

/**
 * F-603: another live lesson in the same chapter already has this title
 * (case-insensitive). Carries a field error for the title input.
 */
export class LessonTitleTakenError extends AppError {
  constructor() {
    super(409, 'LESSON_TITLE_TAKEN', 'This chapter already has a lesson with this title', {
      fields: [{ location: 'body', path: 'title', message: 'is already used in this chapter' }],
    });
  }
}
