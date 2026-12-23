import type { JSX } from 'react';
import { AppShell, type NavItem } from './AppShell.js';

/** Student area navigation; features add their sections here. */
const STUDENT_NAV: NavItem[] = [
  { to: '/', label: 'Home', end: true },
  { to: '/live-classes', label: 'Live classes' },
  { to: '/profile', label: 'My profile' },
];

/** Layout shell for the student area. */
export function StudentLayout(): JSX.Element {
  return <AppShell area="Student" nav={STUDENT_NAV} />;
}
