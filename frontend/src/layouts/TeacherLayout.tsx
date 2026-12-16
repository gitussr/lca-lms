import type { JSX } from 'react';
import { AppShell, type NavItem } from './AppShell.js';

/** Teacher area navigation; features add their sections here. */
const TEACHER_NAV: NavItem[] = [
  { to: '/teacher', label: 'Home', end: true },
  { to: '/teacher/profile', label: 'My profile' },
];

/** Layout shell for the teacher area. */
export function TeacherLayout(): JSX.Element {
  return <AppShell area="Teacher" nav={TEACHER_NAV} />;
}
