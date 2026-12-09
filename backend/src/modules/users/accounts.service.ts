/**
 * Admin-managed accounts with a profile: students (F-201), and teachers
 * (F-202) through the same code with `role: 'teacher'`.
 *
 * An account is a `users` row plus its 1:1 profile row; the two are always
 * written in one transaction. Its public id is the user id.
 *
 * - Create → `pending`, no password (D1: the person sets one through the
 *   F-109 link). Email is normalized (trim + lower case); a duplicate —
 *   including an archived account's address, which is never reused — is
 *   409 `EMAIL_TAKEN`.
 * - List → paginated, newest first, optional search over name and email
 *   (`ILIKE`, wildcards in the term escaped), optional status filter.
 *   Archived accounts are left out unless asked for.
 * - Get → any account of the role, archived ones included (marked).
 * - Update → name / email / phone; archived accounts are read-only (409).
 * - Archive → soft delete (`deleted_at`, D7), never a hard delete. The
 *   session middleware rejects deleted users at once; `sessions_revoked_at`
 *   is set too so a future restore can't revive old sessions. Idempotent.
 *
 * Each change is logged (`admin.account.*`, ids only, no PII) until the
 * F-1201 audit table exists.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';

import { ConflictError, EmailTakenError, NotFoundError } from '../../shared/errors.js';
import { normalizeEmail, type UserStatus } from './users.model.js';

export type ProfileRole = 'student' | 'teacher';

const PROFILE_TABLE: Record<ProfileRole, string> = {
  student: 'student_profiles',
  teacher: 'teacher_profiles',
};

/** What the admin API returns for a student or teacher. */
export interface ManagedAccount {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
  /** Set when the account is archived (soft-deleted). */
  archivedAt: string | null;
}

interface AccountRow {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  status: UserStatus;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

/** Allow-list serializer: nothing else from either row can leave. */
function toManagedAccount(row: AccountRow): ManagedAccount {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    archivedAt: row.deleted_at ? row.deleted_at.toISOString() : null,
  };
}

/** Columns for `AccountRow`; `u` = users, `p` = the profile table. */
const SELECT_ACCOUNT = `
  SELECT u.id, u.email, u.full_name, p.phone, u.status, u.created_at,
         GREATEST(u.updated_at, p.updated_at) AS updated_at, u.deleted_at`;

export interface AccountDeps {
  pool: Pool;
  clock: () => Date;
  log: FastifyBaseLogger;
}

export interface AccountInput {
  fullName: string;
  email: string;
  phone?: string | null;
}

/** Trim; an empty phone means "none". */
function cleanPhone(phone: string | null | undefined): string | null | undefined {
  if (phone === undefined) return undefined;
  if (phone === null) return null;
  const trimmed = phone.trim();
  return trimmed === '' ? null : trimmed;
}

function isEmailConflict(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23505' && e.constraint === 'users_email_lower_key';
}

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function fetchAccount(
  db: Pool | PoolClient,
  role: ProfileRole,
  id: string,
  lock = false,
): Promise<AccountRow | null> {
  const { rows } = await db.query<AccountRow>(
    `${SELECT_ACCOUNT}
       FROM users u JOIN ${PROFILE_TABLE[role]} p ON p.user_id = u.id
      WHERE u.id = $1 AND u.role = $2
      ${lock ? 'FOR UPDATE OF u, p' : ''}`,
    [id, role],
  );
  return rows[0] ?? null;
}

export async function createAccount(
  role: ProfileRole,
  input: AccountInput,
  actorId: string,
  { pool, log }: AccountDeps,
): Promise<ManagedAccount> {
  try {
    const account = await inTransaction(pool, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO users (email, full_name, role, status)
         VALUES ($1, $2, $3, 'pending') RETURNING id`,
        [normalizeEmail(input.email), input.fullName.trim(), role],
      );
      const id = rows[0]!.id;
      await client.query(`INSERT INTO ${PROFILE_TABLE[role]} (user_id, phone) VALUES ($1, $2)`, [
        id,
        cleanPhone(input.phone) ?? null,
      ]);
      return (await fetchAccount(client, role, id))!;
    });
    log.info(
      { event: 'admin.account.created', actorId, targetUserId: account.id, targetRole: role },
      'account created',
    );
    return toManagedAccount(account);
  } catch (err) {
    if (isEmailConflict(err)) throw new EmailTakenError();
    throw err;
  }
}

export interface ListQuery {
  q?: string;
  status?: UserStatus;
  includeArchived?: boolean;
  page: number;
  pageSize: number;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

/** Escape `%`, `_` and `\` so a search term matches literally. */
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export async function listAccounts(
  role: ProfileRole,
  query: ListQuery,
  { pool }: Pick<AccountDeps, 'pool'>,
): Promise<Page<ManagedAccount>> {
  const where = ['u.role = $1'];
  const params: unknown[] = [role];
  if (!query.includeArchived) where.push('u.deleted_at IS NULL');
  if (query.status) {
    params.push(query.status);
    where.push(`u.status = $${params.length}`);
  }
  const term = query.q?.trim();
  if (term) {
    params.push(likePattern(term));
    where.push(
      `(u.full_name ILIKE $${params.length} ESCAPE '\\' OR u.email ILIKE $${params.length} ESCAPE '\\')`,
    );
  }
  const from = `FROM users u JOIN ${PROFILE_TABLE[role]} p ON p.user_id = u.id
               WHERE ${where.join(' AND ')}`;

  const [{ rows: countRows }, { rows }] = await Promise.all([
    pool.query<{ total: string }>(`SELECT count(*) AS total ${from}`, params),
    pool.query<AccountRow>(
      `${SELECT_ACCOUNT} ${from}
       ORDER BY u.created_at DESC, u.id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.pageSize, (query.page - 1) * query.pageSize],
    ),
  ]);

  return {
    items: rows.map(toManagedAccount),
    page: query.page,
    pageSize: query.pageSize,
    total: Number(countRows[0]?.total ?? 0),
  };
}

export async function getAccount(
  role: ProfileRole,
  id: string,
  { pool }: Pick<AccountDeps, 'pool'>,
): Promise<ManagedAccount> {
  const row = await fetchAccount(pool, role, id);
  if (!row) throw new NotFoundError(`${role === 'student' ? 'Student' : 'Teacher'} not found`);
  return toManagedAccount(row);
}

export async function updateAccount(
  role: ProfileRole,
  id: string,
  changes: Partial<AccountInput>,
  actorId: string,
  { pool, log }: AccountDeps,
): Promise<ManagedAccount> {
  try {
    const account = await inTransaction(pool, async (client) => {
      const current = await fetchAccount(client, role, id, true);
      if (!current) {
        throw new NotFoundError(`${role === 'student' ? 'Student' : 'Teacher'} not found`);
      }
      if (current.deleted_at) throw new ConflictError('Archived accounts cannot be edited');

      if (changes.fullName !== undefined || changes.email !== undefined) {
        await client.query(
          `UPDATE users
              SET full_name = COALESCE($2, full_name), email = COALESCE($3, email)
            WHERE id = $1`,
          [
            id,
            changes.fullName?.trim() ?? null,
            changes.email !== undefined ? normalizeEmail(changes.email) : null,
          ],
        );
      }
      const phone = cleanPhone(changes.phone);
      if (phone !== undefined) {
        await client.query(`UPDATE ${PROFILE_TABLE[role]} SET phone = $2 WHERE user_id = $1`, [
          id,
          phone,
        ]);
      }
      return (await fetchAccount(client, role, id))!;
    });
    log.info(
      {
        event: 'admin.account.updated',
        actorId,
        targetUserId: id,
        targetRole: role,
        fields: Object.keys(changes).sort(),
      },
      'account updated',
    );
    return toManagedAccount(account);
  } catch (err) {
    if (isEmailConflict(err)) throw new EmailTakenError();
    throw err;
  }
}

export async function archiveAccount(
  role: ProfileRole,
  id: string,
  actorId: string,
  { pool, clock, log }: AccountDeps,
): Promise<ManagedAccount> {
  const { account, changed } = await inTransaction(pool, async (client) => {
    const current = await fetchAccount(client, role, id, true);
    if (!current) {
      throw new NotFoundError(`${role === 'student' ? 'Student' : 'Teacher'} not found`);
    }
    if (current.deleted_at) return { account: current, changed: false };
    const now = clock();
    await client.query('UPDATE users SET deleted_at = $2, sessions_revoked_at = $2 WHERE id = $1', [
      id,
      now,
    ]);
    return { account: (await fetchAccount(client, role, id))!, changed: true };
  });
  if (changed) {
    log.info(
      { event: 'admin.account.archived', actorId, targetUserId: id, targetRole: role },
      'account archived',
    );
  }
  return toManagedAccount(account);
}

/**
 * The caller's own profile (F-203 students; F-204 teachers): the admin view
 * minus `archivedAt` — an archived account has no session to ask with.
 */
export type OwnProfile = Omit<ManagedAccount, 'archivedAt'>;

/**
 * What a user may change about themselves: an explicit allow-list. Email (the
 * sign-in identity), role, status and enrollments stay admin-only.
 */
export interface OwnProfileChanges {
  fullName?: string;
  phone?: string | null;
}

function toOwnProfile(row: AccountRow): OwnProfile {
  const { archivedAt: _archived, ...profile } = toManagedAccount(row);
  return profile;
}

/**
 * The caller's own account. `userId` always comes from the session, never
 * from the request (object-level check, invariant 5). Missing or archived
 * (the session raced an archive) → 404.
 */
export async function getOwnProfile(
  role: ProfileRole,
  userId: string,
  { pool }: Pick<AccountDeps, 'pool'>,
): Promise<OwnProfile> {
  const row = await fetchAccount(pool, role, userId);
  if (!row || row.deleted_at) throw new NotFoundError('Profile not found');
  return toOwnProfile(row);
}

export async function updateOwnProfile(
  role: ProfileRole,
  userId: string,
  changes: OwnProfileChanges,
  { pool, log }: Pick<AccountDeps, 'pool' | 'log'>,
): Promise<OwnProfile> {
  const row = await inTransaction(pool, async (client) => {
    const current = await fetchAccount(client, role, userId, true);
    if (!current || current.deleted_at) throw new NotFoundError('Profile not found');
    if (changes.fullName !== undefined) {
      await client.query('UPDATE users SET full_name = $2 WHERE id = $1', [
        userId,
        changes.fullName.trim(),
      ]);
    }
    const phone = cleanPhone(changes.phone);
    if (phone !== undefined) {
      await client.query(`UPDATE ${PROFILE_TABLE[role]} SET phone = $2 WHERE user_id = $1`, [
        userId,
        phone,
      ]);
    }
    return (await fetchAccount(client, role, userId))!;
  });
  // Field names only — never the values (PII).
  log.info(
    { event: 'me.profile.updated', userId, role, fields: Object.keys(changes).sort() },
    'own profile updated',
  );
  return toOwnProfile(row);
}
