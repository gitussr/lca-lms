/**
 * Current-user lookup for `GET /api/v1/auth/me` (F-107).
 *
 * Reads only the caller's own row, by the id `resolveSession` put on the
 * request; the route takes no input that could point it at anyone else.
 * The SELECT lists columns explicitly, so `password_hash` is never even
 * fetched, and the response is built from allow-lists (`toPublicUser`).
 */
import type { Pool } from 'pg';

import { toPublicUser, type PublicUser, type UserRow } from '../users/users.model.js';

/** Role-specific profile data. Admins have no profile, so theirs is `null`. */
export interface MeProfile {
  phone: string | null;
}

export interface MeResponse {
  user: PublicUser;
  profile: MeProfile | null;
}

type MeRow = Pick<
  UserRow,
  'id' | 'email' | 'full_name' | 'role' | 'status' | 'created_at' | 'updated_at'
> & {
  profile_id: string | null;
  profile_phone: string | null;
};

/** The caller's own profile, or `null` if the row vanished since the session check. */
export async function getMe(pool: Pool, userId: string): Promise<MeResponse | null> {
  const { rows } = await pool.query<MeRow>(
    `SELECT u.id, u.email, u.full_name, u.role, u.status, u.created_at, u.updated_at,
            COALESCE(sp.id, tp.id)       AS profile_id,
            COALESCE(sp.phone, tp.phone) AS profile_phone
       FROM users u
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN teacher_profiles tp ON tp.user_id = u.id
      WHERE u.id = $1 AND u.deleted_at IS NULL`,
    [userId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    user: toPublicUser(row),
    profile: row.profile_id === null ? null : { phone: row.profile_phone },
  };
}
