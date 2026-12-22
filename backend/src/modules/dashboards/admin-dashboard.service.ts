/**
 * What the admin's home page shows (F-1102): four totals and the latest
 * changes.
 *
 * - Archived accounts and courses are left out of both, like in the admin
 *   lists. An enrollment goes with its student and its course.
 * - "Recent" is read from the rows' own timestamps (decision 2026-12-22): the
 *   last change of each entity, not a history, and not who made it. The audit
 *   log (F-1201) can add that. An account's own changes (e.g. a new password)
 *   count as an update too.
 * - Names only: no email or phone.
 */
import type { Pool } from 'pg';

export const RECENT_ACTIVITY_LIMIT = 10;

export const ACTIVITY_TYPES = ['student', 'teacher', 'course', 'enrollment'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export interface RecentActivity {
  type: ActivityType;
  action: 'created' | 'updated';
  /** The id of the student, teacher, course or enrollment. */
  id: string;
  /** A person's name or a course title; for an enrollment, the student's name. */
  name: string;
  /** Enrollments only: the course the student is enrolled in. */
  course: { id: string; title: string } | null;
  at: string;
}

export interface AdminDashboard {
  counts: { students: number; teachers: number; courses: number; activeEnrollments: number };
  recentActivity: RecentActivity[];
}

interface CountsRow {
  students: number;
  teachers: number;
  courses: number;
  active_enrollments: number;
}

interface ActivityRow {
  type: ActivityType;
  id: string;
  name: string;
  course_id: string | null;
  course_title: string | null;
  created_at: Date;
  updated_at: Date;
}

const COUNTS = `
  SELECT
    (SELECT count(*)::int FROM users WHERE role = 'student' AND deleted_at IS NULL) AS students,
    (SELECT count(*)::int FROM users WHERE role = 'teacher' AND deleted_at IS NULL) AS teachers,
    (SELECT count(*)::int FROM courses WHERE status <> 'archived') AS courses,
    (SELECT count(*)::int
       FROM enrollments e
       JOIN users u ON u.id = e.student_id AND u.deleted_at IS NULL
       JOIN courses c ON c.id = e.course_id AND c.status <> 'archived'
      WHERE e.status = 'active' AND e.deleted_at IS NULL) AS active_enrollments`;

// A phone number lives on the profile, so an account's last change is the
// later of the two rows. GREATEST ignores the NULL of the other role's profile.
const RECENT = `
  SELECT * FROM (
    SELECT u.role AS type, u.id, u.full_name AS name,
           NULL::uuid AS course_id, NULL::text AS course_title,
           u.created_at, GREATEST(u.updated_at, sp.updated_at, tp.updated_at) AS updated_at
      FROM users u
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      LEFT JOIN teacher_profiles tp ON tp.user_id = u.id
     WHERE u.role IN ('student', 'teacher') AND u.deleted_at IS NULL
    UNION ALL
    SELECT 'course', id, title, NULL, NULL, created_at, updated_at
      FROM courses
     WHERE status <> 'archived'
    UNION ALL
    SELECT 'enrollment', e.id, u.full_name, c.id, c.title, e.created_at, e.updated_at
      FROM enrollments e
      JOIN users u ON u.id = e.student_id AND u.deleted_at IS NULL
      JOIN courses c ON c.id = e.course_id AND c.status <> 'archived'
     WHERE e.deleted_at IS NULL
  ) activity
  ORDER BY updated_at DESC, id
  LIMIT $1`;

export async function getAdminDashboard(pool: Pool): Promise<AdminDashboard> {
  const [counts, recent] = await Promise.all([
    pool.query<CountsRow>(COUNTS),
    pool.query<ActivityRow>(RECENT, [RECENT_ACTIVITY_LIMIT]),
  ]);
  const row = counts.rows[0]!;
  return {
    counts: {
      students: row.students,
      teachers: row.teachers,
      courses: row.courses,
      activeEnrollments: row.active_enrollments,
    },
    recentActivity: recent.rows.map((r) => ({
      type: r.type,
      action: r.updated_at.getTime() === r.created_at.getTime() ? 'created' : 'updated',
      id: r.id,
      name: r.name,
      course:
        r.course_id !== null && r.course_title !== null
          ? { id: r.course_id, title: r.course_title }
          : null,
      at: r.updated_at.toISOString(),
    })),
  };
}
