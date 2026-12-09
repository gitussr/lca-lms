/**
 * The global error and not-found handlers: the only code that writes an
 * error response (contract in `errors.ts`, F-1303).
 *
 * - Schema validation failure → 400 `VALIDATION_ERROR` with
 *   `details.fields` (location + dotted field path + message per field).
 * - `AppError` → its own status/code/message/details; `TooManyRequestsError`
 *   also sets `Retry-After`.
 * - Any other 4xx (Fastify's own: malformed JSON, body too large, wrong
 *   content type…) → a code and message chosen here from the status alone
 *   (a status with no catalogue code becomes 400 `BAD_REQUEST`).
 *   The framework's message is logged but never sent: it names internals.
 * - Everything else, and any `AppError` ≥ 500 → 500 `INTERNAL` with a generic
 *   message; the full error is logged server-side only.
 *
 * Every error response is `Cache-Control: no-store`.
 */
import type {
  FastifyError,
  FastifyInstance,
  FastifyReply,
  FastifySchemaValidationError,
} from 'fastify';

import {
  AppError,
  TooManyRequestsError,
  type ErrorCode,
  type FieldError,
  type FieldLocation,
} from './errors.js';

/** Standard error response body. */
export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
  requestId: string;
}

function send(
  reply: FastifyReply,
  statusCode: number,
  code: ErrorCode,
  message: string,
  details?: unknown,
): void {
  const error: ErrorBody['error'] = { code, message };
  if (details !== undefined) error.details = details;
  void reply
    .status(statusCode)
    .header('cache-control', 'no-store')
    .send({ error, requestId: reply.request.id } satisfies ErrorBody);
}

/** Client errors raised by the framework itself, by status. */
const CLIENT_ERRORS: Record<number, { code: ErrorCode; message: string }> = {
  400: { code: 'BAD_REQUEST', message: 'The request could not be understood' },
  404: { code: 'NOT_FOUND', message: 'Resource not found' },
  405: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported content type' },
  429: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Try again later.' },
};

const LOCATIONS: readonly FieldLocation[] = ['body', 'querystring', 'params', 'headers'];

/** `/items/0/title` → `items.0.title` (JSON Pointer escapes undone). */
function pointerToPath(pointer: string): string[] {
  if (pointer === '') return [];
  return pointer
    .split('/')
    .slice(1)
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/**
 * One Ajv error → one `FieldError`. `required` and `additionalProperties`
 * report the parent object, so the offending property name is appended.
 * Ajv's `schemaPath` is never used: it describes our schema, not the input.
 */
export function toFieldError(
  issue: FastifySchemaValidationError,
  context: string | undefined,
): FieldError {
  const location: FieldLocation = LOCATIONS.includes(context as FieldLocation)
    ? (context as FieldLocation)
    : 'body';
  const segments = pointerToPath(issue.instancePath);
  const params = issue.params as Record<string, unknown>;
  let message = issue.message ?? 'is invalid';

  if (issue.keyword === 'required' && typeof params.missingProperty === 'string') {
    segments.push(params.missingProperty);
    message = 'is required';
  } else if (
    issue.keyword === 'additionalProperties' &&
    typeof params.additionalProperty === 'string'
  ) {
    segments.push(params.additionalProperty);
    message = 'is not allowed';
  }

  return { location, path: segments.join('.'), message };
}

export function registerErrorHandler(app: FastifyInstance): void {
  // The path isn't echoed back: it can carry a query string (tokens) and
  // reflecting request input in a response is never needed here.
  app.setNotFoundHandler((_request, reply) => {
    send(reply, 404, 'NOT_FOUND', 'Route not found');
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error.validation) {
      request.log.info({ err: error }, 'request validation failed');
      const fields = error.validation.map((issue) => toFieldError(issue, error.validationContext));
      send(reply, 400, 'VALIDATION_ERROR', 'Request validation failed', { fields });
      return;
    }

    if (error instanceof AppError && error.statusCode < 500) {
      request.log.info({ err: error }, error.message);
      if (error instanceof TooManyRequestsError) {
        void reply.header('retry-after', String(error.retryAfterSeconds));
      }
      send(reply, error.statusCode, error.code, error.message, error.details);
      return;
    }

    const statusCode = error.statusCode ?? 500;
    if (statusCode >= 400 && statusCode < 500) {
      request.log.info({ err: error }, 'client error');
      const known = CLIENT_ERRORS[statusCode];
      if (known) send(reply, statusCode, known.code, known.message);
      // A status the catalogue doesn't name is still the client's fault.
      else send(reply, 400, 'BAD_REQUEST', 'The request could not be understood');
      return;
    }

    request.log.error({ err: error }, 'unhandled error');
    send(reply, 500, 'INTERNAL', 'Internal server error');
  });
}
