import type { JSX } from 'react';
import { HomeIcon, LiveIcon, PersonIcon } from '../components/icons.js';
import { AppShell, type NavItem } from './AppShell.js';

/** Student area navigation; features add their sections here. */
const STUDENT_NAV: NavItem[] = [
  { to: '/', label: 'Home', icon: HomeIcon, kind: 'home', end: true },
  { to: '/live-classes', label: 'Live classes', icon: LiveIcon, kind: 'liveClass' },
  { to: '/profile', label: 'My profile', icon: PersonIcon, kind: 'profile' },
];

/** Layout shell for the student area. */
export function StudentLayout(): JSX.Element {
  return <AppShell area="Student" nav={STUDENT_NAV} />;
}
