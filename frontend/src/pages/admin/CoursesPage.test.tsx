import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { ApiError } from '../../api/client.js';
import {
  courseListPath,
  coursesApi,
  slugify,
  type Course,
  type CoursePage,
  type CourseTeacher,
} from '../../api/courses.js';
import { enrollmentsApi, type Enrollment } from '../../api/enrollments.js';
import { studentsApi, type Student } from '../../api/students.js';
import { teachersApi, type Teacher } from '../../api/teachers.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { CoursesPage } from './CoursesPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

function course(overrides: Partial<Course> = {}): Course {
  return {
    id: 'c-1',
    title: 'Python Basics',
    slug: 'python-basics',
    description: null,
    status: 'draft',
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt: '2026-12-09T09:00:00.000Z',
    archivedAt: null,
    teachers: [],
    ...overrides,
  };
}

function assigned(id: string, fullName: string, isPrimary = true): CourseTeacher {
  return { id, fullName, email: `${id}@example.test`, status: 'active', isPrimary };
}

function listTeachers(...names: [string, string][]) {
  const items: Teacher[] = names.map(([id, fullName]) => ({
    id,
    fullName,
    email: `${id}@example.test`,
    phone: null,
    status: 'active',
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt: '2026-12-09T09:00:00.000Z',
    archivedAt: null,
  }));
  return vi
    .spyOn(teachersApi, 'list')
    .mockResolvedValue({ items, page: 1, pageSize: 20, total: items.length });
}

function listStudents(...students: [string, string, Student['status']?][]) {
  const items: Student[] = students.map(([id, fullName, status = 'active']) => ({
    id,
    fullName,
    email: `${id}@example.test`,
    phone: null,
    status,
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt: '2026-12-09T09:00:00.000Z',
    archivedAt: null,
  }));
  return vi
    .spyOn(studentsApi, 'list')
    .mockResolvedValue({ items, page: 1, pageSize: 20, total: items.length });
}

function page(items: Course[], total = items.length): CoursePage {
  return { items, page: 1, pageSize: 20, total };
}

function setup(initial: CoursePage = page([course()])) {
  const list = vi.spyOn(coursesApi, 'list').mockResolvedValue(initial);
  const user = userEvent.setup();
  renderWithAuth(<CoursesPage />, { auth: authedAs({ role: 'admin' }), route: '/admin/courses' });
  return { list, user };
}

describe('slugify / courseListPath', () => {
  it('suggests a URL-safe slug from a title', () => {
    expect(slugify('Python Basics')).toBe('python-basics');
    expect(slugify('  C++ & Data  Structures! ')).toBe('c-data-structures');
    expect(slugify('Café Résumé 101')).toBe('cafe-resume-101');
    expect(slugify('বাংলা')).toBe('');
    expect(slugify('a'.repeat(79) + ' b')).toBe('a'.repeat(79));
  });

  it('only sends the filters that are set', () => {
    expect(courseListPath({ page: 1, pageSize: 20 })).toBe('/admin/courses?page=1&pageSize=20');
    expect(courseListPath({ q: ' py ', status: 'archived', page: 2, pageSize: 10 })).toBe(
      '/admin/courses?q=py&status=archived&page=2&pageSize=10',
    );
  });
});

/** Opens the course's "More actions" menu. */
async function openActions(user: UserEvent): Promise<void> {
  await user.click(await screen.findByRole('button', { name: 'More actions for Python Basics' }));
  await screen.findByRole('menu');
}

/** Picks an action from that menu. */
async function courseAction(user: UserEvent, name: string): Promise<void> {
  await openActions(user);
  await user.click(screen.getByRole('menuitem', { name }));
}

describe('CoursesPage', () => {
  it('lists courses with their status', async () => {
    setup(page([course(), course({ id: 'c-2', title: 'Web', slug: 'web', status: 'published' })]));
    const table = await screen.findByRole('table', { name: 'Courses' });
    expect(within(table).getByText('Python Basics')).toBeInTheDocument();
    expect(within(table).getByText('python-basics')).toBeInTheDocument();
    expect(within(table).getByText('Draft')).toBeInTheDocument();
    expect(within(table).getByText('Published')).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    setup(page([]));
    expect(await screen.findByText(/no courses yet/i)).toBeInTheDocument();
  });

  it('creates a course, suggesting the slug from the title', async () => {
    const { list, user } = setup(page([]));
    const create = vi.spyOn(coursesApi, 'create').mockResolvedValue(course());
    await screen.findByText(/no courses yet/i);

    await user.click(screen.getByRole('button', { name: 'Add course' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^title/i), 'Python Basics');
    expect(within(dialog).getByLabelText(/^slug/i)).toHaveValue('python-basics');
    await user.click(within(dialog).getByRole('button', { name: 'Add course' }));

    expect(create).toHaveBeenCalledWith({
      title: 'Python Basics',
      slug: 'python-basics',
      description: null,
    });
    expect(await screen.findByText(/added as a draft/i)).toBeInTheDocument();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('stops following the title once the slug is edited', async () => {
    const { user } = setup(page([]));
    await screen.findByText(/no courses yet/i);
    await user.click(screen.getByRole('button', { name: 'Add course' }));
    const dialog = await screen.findByRole('dialog');
    const slug = within(dialog).getByLabelText(/^slug/i);
    await user.type(slug, 'py');
    await user.type(within(dialog).getByLabelText(/^title/i), 'Python');
    expect(slug).toHaveValue('py');
  });

  it('shows a taken slug under the slug field', async () => {
    const { user } = setup(page([]));
    vi.spyOn(coursesApi, 'create').mockRejectedValue(
      new ApiError(409, 'SLUG_TAKEN', 'Another course already uses this slug', {
        details: { fields: [{ location: 'body', path: 'slug', message: 'is already in use' }] },
      }),
    );
    await screen.findByText(/no courses yet/i);
    await user.click(screen.getByRole('button', { name: 'Add course' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^title/i), 'Python');
    await user.click(within(dialog).getByRole('button', { name: 'Add course' }));
    expect(await within(dialog).findByText(/already used by another course/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^slug/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('edits a course with the form prefilled', async () => {
    const { user } = setup(page([course({ description: 'Intro' })]));
    const update = vi.spyOn(coursesApi, 'update').mockResolvedValue(course());
    await courseAction(user, 'Edit Python Basics');
    const dialog = await screen.findByRole('dialog');
    const title = within(dialog).getByLabelText(/^title/i);
    expect(title).toHaveValue('Python Basics');
    await user.clear(title);
    await user.type(title, 'Python 101');
    expect(within(dialog).getByLabelText(/^slug/i)).toHaveValue('python-basics');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(update).toHaveBeenCalledWith('c-1', {
      title: 'Python 101',
      slug: 'python-basics',
      description: 'Intro',
    });
  });

  it('archives only after confirmation; archived rows have no actions', async () => {
    const { user } = setup(
      page([course(), course({ id: 'c-2', title: 'Old', slug: 'old', status: 'archived' })]),
    );
    const archive = vi.spyOn(coursesApi, 'archive').mockResolvedValue(course());
    expect(
      await screen.findByRole('button', { name: 'More actions for Python Basics' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More actions for Old' })).not.toBeInTheDocument();

    await courseAction(user, 'Archive Python Basics');
    const dialog = await screen.findByRole('dialog', { name: 'Archive course?' });
    expect(archive).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(archive).toHaveBeenCalledWith('c-1');
    expect(await screen.findByText(/was archived/i)).toBeInTheDocument();
  });

  it('publishes a draft in one click', async () => {
    const { user } = setup();
    const publish = vi
      .spyOn(coursesApi, 'publish')
      .mockResolvedValue(course({ status: 'published' }));
    await openActions(user);
    expect(
      screen.queryByRole('menuitem', { name: 'Unpublish Python Basics' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Publish Python Basics' }));
    expect(publish).toHaveBeenCalledWith('c-1');
    expect(await screen.findByText('Python Basics is published.')).toBeInTheDocument();
  });

  it('unpublishes only after confirmation', async () => {
    const { user } = setup(page([course({ status: 'published' })]));
    const unpublish = vi.spyOn(coursesApi, 'unpublish').mockResolvedValue(course());
    await openActions(user);
    expect(
      screen.queryByRole('menuitem', { name: 'Publish Python Basics' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Unpublish Python Basics' }));
    const dialog = await screen.findByRole('dialog', { name: 'Unpublish course?' });
    expect(unpublish).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Unpublish' }));
    expect(unpublish).toHaveBeenCalledWith('c-1');
    expect(await screen.findByText(/back to draft/i)).toBeInTheDocument();
  });

  it('shows a refused publish as an error', async () => {
    const { user } = setup();
    vi.spyOn(coursesApi, 'publish').mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'Archived courses cannot be published'),
    );
    await courseAction(user, 'Publish Python Basics');
    expect(await screen.findByText('Archived courses cannot be published')).toBeInTheDocument();
  });

  it('shows the primary teacher and how many others', async () => {
    setup(
      page([
        course({ teachers: [assigned('t-1', 'Meera Sen'), assigned('t-2', 'Amit Roy', false)] }),
        course({ id: 'c-2', title: 'Web', slug: 'web', teachers: [assigned('t-2', 'Amit Roy')] }),
      ]),
    );
    expect(await screen.findByText('Meera Sen +1')).toBeInTheDocument();
    expect(screen.getByText('Amit Roy')).toBeInTheDocument();
  });

  it('assigns a teacher found by a server-side search', async () => {
    const { list, user } = setup();
    const teachers = listTeachers(['t-1', 'Meera Sen']);
    const setTeachers = vi
      .spyOn(coursesApi, 'setTeachers')
      .mockResolvedValue(course({ teachers: [assigned('t-1', 'Meera Sen')] }));
    await courseAction(user, 'Set teacher for Python Basics');
    const dialog = await screen.findByRole('dialog', { name: 'Course teacher' });
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.type(within(dialog).getByRole('combobox', { name: 'Teacher' }), 'meera');
    await waitFor(() =>
      expect(teachers).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'meera' }),
        expect.anything(),
      ),
    );
    await user.click(await screen.findByRole('option', { name: /Meera Sen/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(setTeachers).toHaveBeenCalledWith('c-1', {
      teacherIds: ['t-1'],
      primaryTeacherId: 't-1',
    });
    expect(await screen.findByText('Meera Sen now teaches Python Basics.')).toBeInTheDocument();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('replaces the primary teacher and keeps co-teachers', async () => {
    const { user } = setup(
      page([
        course({ teachers: [assigned('t-1', 'Meera Sen'), assigned('t-2', 'Amit Roy', false)] }),
      ]),
    );
    listTeachers(['t-3', 'Zoe Das']);
    const setTeachers = vi.spyOn(coursesApi, 'setTeachers').mockResolvedValue(course());
    await courseAction(user, 'Set teacher for Python Basics');
    const dialog = await screen.findByRole('dialog', { name: 'Course teacher' });
    const input = within(dialog).getByRole('combobox', { name: 'Teacher' });
    expect(input).toHaveValue('Meera Sen (t-1@example.test)');
    expect(within(dialog).getByText(/also assigned: amit roy/i)).toBeInTheDocument();
    await user.click(input);
    await user.click(await screen.findByRole('option', { name: /Zoe Das/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(setTeachers).toHaveBeenCalledWith('c-1', {
      teacherIds: ['t-3', 't-2'],
      primaryTeacherId: 't-3',
    });
  });

  it('removes the teacher; a refusal stays in the dialog', async () => {
    const { user } = setup(page([course({ teachers: [assigned('t-1', 'Meera Sen')] })]));
    listTeachers(['t-1', 'Meera Sen']);
    const setTeachers = vi
      .spyOn(coursesApi, 'setTeachers')
      .mockRejectedValueOnce(new ApiError(409, 'CONFLICT', 'Archived courses cannot be edited'))
      .mockResolvedValueOnce(course());
    await courseAction(user, 'Set teacher for Python Basics');
    const dialog = await screen.findByRole('dialog', { name: 'Course teacher' });
    await user.clear(within(dialog).getByRole('combobox', { name: 'Teacher' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(setTeachers).toHaveBeenCalledWith('c-1', { teacherIds: [] });
    expect(await within(dialog).findByText(/could not save the teacher/i)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Python Basics has no teacher now.')).toBeInTheDocument();
  });

  it('enrolls a student found by a server-side search', async () => {
    const { user } = setup();
    const students = listStudents(['s-1', 'Riya Das'], ['s-2', 'Old Kid', 'inactive']);
    const enroll = vi.spyOn(enrollmentsApi, 'enroll').mockResolvedValue({} as Enrollment);
    await courseAction(user, 'Enroll a student in Python Basics');
    const dialog = await screen.findByRole('dialog', { name: 'Enroll student' });
    expect(within(dialog).getByText(/once the course is published/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Enroll' })).toBeDisabled();

    await user.type(within(dialog).getByRole('combobox', { name: 'Student' }), 'riya');
    await waitFor(() =>
      expect(students).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'riya' }),
        expect.anything(),
      ),
    );
    expect(await screen.findByRole('option', { name: /Old Kid/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.click(screen.getByRole('option', { name: /Riya Das/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Enroll' }));

    expect(enroll).toHaveBeenCalledWith({ studentId: 's-1', courseId: 'c-1' });
    expect(await screen.findByText('Riya Das is enrolled in Python Basics.')).toBeInTheDocument();
  });

  it('shows a duplicate enrollment under the student field', async () => {
    const { user } = setup(page([course({ status: 'published' })]));
    listStudents(['s-1', 'Riya Das']);
    vi.spyOn(enrollmentsApi, 'enroll').mockRejectedValue(
      new ApiError(409, 'ENROLLMENT_EXISTS', 'This student is already enrolled in this course', {
        details: {
          fields: [
            { location: 'body', path: 'studentId', message: 'is already enrolled in this course' },
          ],
        },
      }),
    );
    await courseAction(user, 'Enroll a student in Python Basics');
    const dialog = await screen.findByRole('dialog', { name: 'Enroll student' });
    expect(within(dialog).queryByText(/once the course is published/i)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('combobox', { name: 'Student' }));
    await user.click(await screen.findByRole('option', { name: /Riya Das/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Enroll' }));

    expect(
      await within(dialog).findByText('This student is already enrolled in this course.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Student' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });

  it('shows a refused enrollment (archived course) in the dialog', async () => {
    const { user } = setup();
    listStudents(['s-1', 'Riya Das']);
    vi.spyOn(enrollmentsApi, 'enroll').mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'Archived courses cannot take new enrollments'),
    );
    await courseAction(user, 'Enroll a student in Python Basics');
    const dialog = await screen.findByRole('dialog', { name: 'Enroll student' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Student' }));
    await user.click(await screen.findByRole('option', { name: /Riya Das/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Enroll' }));
    expect(
      await within(dialog).findByText('Archived courses cannot take new enrollments'),
    ).toBeInTheDocument();
  });

  it('filters by status from page 1', async () => {
    const { list, user } = setup();
    await screen.findByText('Python Basics');
    await user.click(screen.getByLabelText('Status'));
    await user.click(await screen.findByRole('option', { name: 'Archived' }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'archived', page: 1 }),
        expect.anything(),
      ),
    );
  });

  it('shows a load error with a retry', async () => {
    vi.spyOn(coursesApi, 'list').mockRejectedValue(
      new ApiError(500, 'INTERNAL', 'Internal server error'),
    );
    renderWithAuth(<CoursesPage />, { auth: authedAs({ role: 'admin' }) });
    expect(await screen.findByText(/could not load courses/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
