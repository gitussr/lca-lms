import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../api/client.js';
import {
  courseListPath,
  coursesApi,
  slugify,
  type Course,
  type CoursePage,
} from '../../api/courses.js';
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
    ...overrides,
  };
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
    await user.click(await screen.findByRole('button', { name: 'Edit Python Basics' }));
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
      await screen.findByRole('button', { name: 'Archive Python Basics' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Old' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Archive Python Basics' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive course?' });
    expect(archive).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(archive).toHaveBeenCalledWith('c-1');
    expect(await screen.findByText(/was archived/i)).toBeInTheDocument();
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
