import type { JSX } from 'react';
import { AppShell, type NavItem } from './AppShell.js';

/** Admin area navigation; features add their sections here. */
const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Home', end: true },
  { to: '/admin/students', label: 'Students' },
  { to: '/admin/teachers', label: 'Teachers' },
  { to: '/admin/courses', label: 'Courses' },
];

/** Layout shell for the admin area. */
export function AdminLayout(): JSX.Element {
  return <AppShell area="Admin" nav={ADMIN_NAV} />;
}
