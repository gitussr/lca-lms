import type { JSX } from 'react';
import { HomeIcon, PersonIcon } from '../components/icons.js';
import { AppShell, type NavItem } from './AppShell.js';

/** Teacher area navigation; features add their sections here. */
const TEACHER_NAV: NavItem[] = [
  { to: '/teacher', label: 'Home', icon: HomeIcon, kind: 'home', end: true },
  { to: '/teacher/profile', label: 'My profile', icon: PersonIcon, kind: 'profile' },
];

/** Layout shell for the teacher area. */
export function TeacherLayout(): JSX.Element {
  return <AppShell area="Teacher" nav={TEACHER_NAV} />;
}
