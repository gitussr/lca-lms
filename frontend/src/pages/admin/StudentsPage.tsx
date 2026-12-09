import type { JSX } from 'react';
import { studentsApi } from '../../api/students.js';
import { AccountsPage, type AccountKind } from './AccountsPage.js';

const STUDENTS: AccountKind = { api: studentsApi, singular: 'student', plural: 'students' };

/** Admin roster of students (F-201). */
export function StudentsPage(): JSX.Element {
  return <AccountsPage kind={STUDENTS} />;
}
