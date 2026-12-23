import type { JSX } from 'react';
import { CourseIcon, HomeIcon, StudentsIcon, TeacherIcon } from '../components/icons.js';
import { AppShell, type NavItem } from './AppShell.js';

/** Admin area navigation; features add their sections here. */
const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Home', icon: HomeIcon, kind: 'home', end: true },
  { to: '/admin/students', label: 'Students', icon: StudentsIcon, kind: 'student' },
  { to: '/admin/teachers', label: 'Teachers', icon: TeacherIcon, kind: 'teacher' },
  { to: '/admin/courses', label: 'Courses', icon: CourseIcon, kind: 'course' },
];

/** Layout shell for the admin area. */
export function AdminLayout(): JSX.Element {
  return <AppShell area="Admin" nav={ADMIN_NAV} />;
}
