/** JSON schemas for the video routes. Response schemas double as allow-lists. */

/** What an editor sees: never the storage key. */
export const lessonVideoSchema = {
  type: 'object',
  required: ['id', 'filename', 'sizeBytes', 'uploadedAt'],
  properties: {
    id: { type: 'string' },
    filename: { type: 'string' },
    sizeBytes: { type: 'integer' },
    uploadedAt: { type: 'string' },
  },
} as const;

export const uploadVideoQuerySchema = {
  type: 'object',
  required: ['filename'],
  additionalProperties: false,
  properties: {
    // Only ever shown to editors as text. Never part of a path.
    filename: { type: 'string', minLength: 1, maxLength: 255, pattern: '^[^\\u0000]+$' },
  },
} as const;

export const uploadVideoResponse = {
  type: 'object',
  required: ['video'],
  properties: { video: lessonVideoSchema },
} as const;
