import type { JSX } from 'react';
import { teachersApi } from '../../api/teachers.js';
import { AccountsPage, type AccountKind } from './AccountsPage.js';

const TEACHERS: AccountKind = { api: teachersApi, singular: 'teacher', plural: 'teachers' };

/** Admin roster of teachers (F-202). */
export function TeachersPage(): JSX.Element {
  return <AccountsPage kind={TEACHERS} />;
}
