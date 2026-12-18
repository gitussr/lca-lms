import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';

import { NotFoundError } from '../../shared/errors.js';
import { ROLES, USER_STATUSES } from '../users/users.model.js';
import { COURSE_STATUSES } from '../courses/courses.service.js';
import {
  COURSE_ACCESS_DENY_REASONS,
  decideCourseAccess,
  requireStudentCourseAccess,
  type CourseAccessDenyReason,
  type CourseAccessFacts,
} from './access.service.js';
import { ENROLLMENT_STATUSES } from './enrollment.service.js';

/**
 * F-504: every branch of the access rule, without a database. The real
 * queries are in `access.integration.test.ts`.
 */

const ALLOWED: CourseAccessFacts = {
  user: { role: 'student', status: 'active', archived: false },
  enrollmentStatus: 'active',
  courseStatus: 'published',
};

const with_ = (changes: Partial<CourseAccessFacts>): CourseAccessFacts => ({
  ...ALLOWED,
  ...changes,
});

test('allows an active student with an active enrollment in a published course', () => {
  assert.deepEqual(decideCourseAccess(ALLOWED), { allowed: true });
});

test('each deny branch, one broken link at a time', () => {
  const cases: [string, CourseAccessFacts, CourseAccessDenyReason][] = [
    ['no such user', with_({ user: null }), 'USER_NOT_FOUND'],
    [
      'archived user',
      with_({ user: { role: 'student', status: 'active', archived: true } }),
      'USER_NOT_FOUND',
    ],
    [
      'inactive user',
      with_({ user: { role: 'student', status: 'inactive', archived: false } }),
      'USER_NOT_ACTIVE',
    ],
    [
      'pending user',
      with_({ user: { role: 'student', status: 'pending', archived: false } }),
      'USER_NOT_ACTIVE',
    ],
    [
      'teacher',
      with_({ user: { role: 'teacher', status: 'active', archived: false } }),
      'NOT_A_STUDENT',
    ],
    [
      'admin',
      with_({ user: { role: 'admin', status: 'active', archived: false } }),
      'NOT_A_STUDENT',
    ],
    ['no enrollment', with_({ enrollmentStatus: null }), 'NOT_ENROLLED'],
    ['suspended', with_({ enrollmentStatus: 'suspended' }), 'ENROLLMENT_NOT_ACTIVE'],
    ['withdrawn', with_({ enrollmentStatus: 'withdrawn' }), 'ENROLLMENT_NOT_ACTIVE'],
    ['completed', with_({ enrollmentStatus: 'completed' }), 'ENROLLMENT_NOT_ACTIVE'],
    ['no such course', with_({ courseStatus: null }), 'COURSE_NOT_FOUND'],
    ['draft course', with_({ courseStatus: 'draft' }), 'COURSE_NOT_PUBLISHED'],
    ['archived course', with_({ courseStatus: 'archived' }), 'COURSE_NOT_PUBLISHED'],
  ];
  for (const [name, facts, reason] of cases) {
    assert.deepEqual(decideCourseAccess(facts), { allowed: false, reason }, name);
  }
  const covered = new Set(cases.map(([, , r]) => r));
  assert.deepEqual([...covered].sort(), [...COURSE_ACCESS_DENY_REASONS].sort(), 'every reason');
});

test('exhaustive: allowed exactly for the one combination; first broken link wins', () => {
  const users: CourseAccessFacts['user'][] = [null];
  for (const role of ROLES)
    for (const status of USER_STATUSES)
      for (const archived of [false, true]) users.push({ role, status, archived });
  const enrollments = [null, ...ENROLLMENT_STATUSES];
  const courses = [null, ...COURSE_STATUSES];

  let allowed = 0;
  let total = 0;
  for (const user of users)
    for (const enrollmentStatus of enrollments)
      for (const courseStatus of courses) {
        total++;
        const decision = decideCourseAccess({ user, enrollmentStatus, courseStatus });
        // Reference, written independently: the list of broken links in order.
        const broken: CourseAccessDenyReason[] = [];
        if (!user || user.archived) broken.push('USER_NOT_FOUND');
        else {
          if (user.status !== 'active') broken.push('USER_NOT_ACTIVE');
          if (user.role !== 'student') broken.push('NOT_A_STUDENT');
        }
        if (enrollmentStatus === null) broken.push('NOT_ENROLLED');
        else if (enrollmentStatus !== 'active') broken.push('ENROLLMENT_NOT_ACTIVE');
        if (courseStatus === null) broken.push('COURSE_NOT_FOUND');
        else if (courseStatus !== 'published') broken.push('COURSE_NOT_PUBLISHED');

        const label = JSON.stringify({ user, enrollmentStatus, courseStatus });
        if (broken.length === 0) {
          allowed++;
          assert.deepEqual(decision, { allowed: true }, label);
        } else {
          assert.deepEqual(decision, { allowed: false, reason: broken[0] }, label);
        }
      }
  assert.equal(allowed, 1, `exactly one of ${total} combinations is allowed`);
});

function fakeDb(row: Record<string, unknown> | undefined): Pool {
  return { query: async () => ({ rows: row ? [row] : [] }) } as unknown as Pool;
}

function captureLog(): { log: FastifyBaseLogger; lines: unknown[] } {
  const lines: unknown[] = [];
  const log = { info: (obj: unknown) => lines.push(obj) } as unknown as FastifyBaseLogger;
  return { log, lines };
}

const STUDENT = '00000000-0000-4000-a000-000000000504';
const COURSE = '00000000-0000-4000-a000-000000000505';

test('requireStudentCourseAccess: allowed resolves and logs nothing', async () => {
  const { log, lines } = captureLog();
  const db = fakeDb({
    role: 'student',
    user_status: 'active',
    user_archived: false,
    enrollment_status: 'active',
    course_status: 'published',
  });
  await requireStudentCourseAccess(db, STUDENT, COURSE, log);
  assert.equal(lines.length, 0);
});

test('requireStudentCourseAccess: denied → the 404 a missing course gets; reason only in the log', async () => {
  const { log, lines } = captureLog();
  const db = fakeDb({
    role: 'student',
    user_status: 'active',
    user_archived: false,
    enrollment_status: 'suspended',
    course_status: 'published',
  });
  await assert.rejects(requireStudentCourseAccess(db, STUDENT, COURSE, log), (err) => {
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.message, 'Course not found');
    assert.equal(err.details, undefined, 'no reason leaves the server');
    return true;
  });
  assert.deepEqual(lines, [
    {
      event: 'access.course.denied',
      studentId: STUDENT,
      courseId: COURSE,
      reason: 'ENROLLMENT_NOT_ACTIVE',
    },
  ]);
});

test('a query that finds nothing at all is USER_NOT_FOUND, never allowed', async () => {
  const { log, lines } = captureLog();
  const db = fakeDb({
    role: null,
    user_status: null,
    user_archived: null,
    enrollment_status: null,
    course_status: null,
  });
  await assert.rejects(requireStudentCourseAccess(db, STUDENT, COURSE, log), NotFoundError);
  assert.equal((lines[0] as { reason: string }).reason, 'USER_NOT_FOUND');
  await assert.rejects(requireStudentCourseAccess(fakeDb(undefined), STUDENT, COURSE, log));
});
