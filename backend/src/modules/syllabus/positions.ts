/**
 * Explicit ordering shared by every syllabus level (F-601 subjects, F-602
 * chapters, F-603 lessons). Each level is a table whose live rows
 * (`deleted_at IS NULL`) under one parent hold positions 1..n, kept unique by
 * a partial unique index on (parent, position).
 */
import type { PoolClient } from 'pg';

import { ValidationError } from '../../shared/errors.js';

/**
 * The tables and their parent columns. A fixed list: names are interpolated
 * into SQL, so nothing outside it can reach a query.
 */
export const LEVELS = {
  subjects: { table: 'subjects', parent: 'course_id' },
  chapters: { table: 'chapters', parent: 'subject_id' },
  lessons: { table: 'lessons', parent: 'chapter_id' },
} as const;

export type Level = (typeof LEVELS)[keyof typeof LEVELS];

/** How many live rows `parentId` has, and the highest position among them. */
export async function countLive(
  client: PoolClient,
  { table, parent }: Level,
  parentId: string,
): Promise<{ n: number; last: number }> {
  const { rows } = await client.query<{ n: number; last: number }>(
    `SELECT count(*)::int AS n, coalesce(max(position), 0)::int AS last
       FROM ${table} WHERE ${parent} = $1 AND deleted_at IS NULL`,
    [parentId],
  );
  return rows[0]!;
}

/**
 * Give live rows the positions in `target` (a query yielding `id, pos`; `$1`
 * is the parent id, `params` follow). Two passes, because the unique index
 * on (parent, position) is checked row by row: rows that move first go to
 * their negated target — distinct from each other and from every row that
 * stays — then flip back.
 */
export async function applyPositions(
  client: PoolClient,
  { table, parent }: Level,
  parentId: string,
  target: string,
  params: unknown[] = [],
): Promise<void> {
  await client.query(
    `WITH target AS (${target})
     UPDATE ${table} r SET position = -t.pos
       FROM target t
      WHERE r.id = t.id AND r.${parent} = $1 AND r.deleted_at IS NULL AND r.position <> t.pos`,
    [parentId, ...params],
  );
  await client.query(
    `UPDATE ${table} SET position = -position
      WHERE ${parent} = $1 AND deleted_at IS NULL AND position < 0`,
    [parentId],
  );
}

/** Number the parent's live rows 1..n again, keeping their order (after a delete). */
export function closeGap(client: PoolClient, level: Level, parentId: string): Promise<void> {
  return applyPositions(
    client,
    level,
    parentId,
    `SELECT id, row_number() OVER (ORDER BY position)::int AS pos
       FROM ${level.table} WHERE ${level.parent} = $1 AND deleted_at IS NULL`,
  );
}

/**
 * Put the parent's live rows in the order of `ids`, which must name each of
 * `currentIds` exactly once (else 400: `message` on `field`).
 */
export async function reorder(
  client: PoolClient,
  level: Level,
  parentId: string,
  currentIds: string[],
  ids: string[],
  { field, message }: { field: string; message: string },
): Promise<void> {
  const current = new Set(currentIds);
  const wanted = new Set(ids);
  if (
    wanted.size !== ids.length ||
    wanted.size !== current.size ||
    ids.some((id) => !current.has(id))
  ) {
    throw new ValidationError([{ location: 'body', path: field, message }]);
  }
  await applyPositions(
    client,
    level,
    parentId,
    `SELECT u.id, u.ord::int AS pos FROM unnest($2::uuid[]) WITH ORDINALITY AS u(id, ord)`,
    [ids],
  );
}
