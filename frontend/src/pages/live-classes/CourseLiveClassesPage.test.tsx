import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { ApiError } from '../../api/client.js';
import { liveClassesApi, type CourseLiveClasses, type LiveClass } from '../../api/live-classes.js';
import { toLocalInput } from '../../components/live-class-time.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { CourseLiveClassesPage } from './CourseLiveClassesPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const liveClass = (overrides: Partial<LiveClass> = {}): LiveClass => ({
  id: 'lc-1',
  title: 'Loops, live',
  startsAt: '2099-01-10T10:00:30.000Z',
  endsAt: '2099-01-10T10:45:30.000Z',
  status: 'scheduled',
  hostName: 'Meera Sen',
  lesson: null,
  inApp: false,
  meetingUrl: 'https://meet.example/abc',
  ...overrides,
});

const page = (overrides: Partial<CourseLiveClasses> = {}): CourseLiveClasses => ({
  course: { id: 'c-1', title: 'Python Basics', status: 'published' },
  upcoming: [liveClass()],
  past: [],
  lessons: [{ id: 'l-1', title: 'Range' }],
  callsAvailable: false,
  ...overrides,
});

async function render(data: CourseLiveClasses, role: 'admin' | 'teacher' = 'teacher') {
  vi.spyOn(liveClassesApi, 'list').mockResolvedValue(data);
  renderWithAuth(
    <Routes>
      <Route path="/:area/courses/:id/live-classes" element={<CourseLiveClassesPage />} />
    </Routes>,
    { auth: authedAs({ role }), route: `/${role}/courses/c-1/live-classes` },
  );
  await screen.findByRole('heading', { level: 1 });
  return userEvent.setup();
}

describe('CourseLiveClassesPage', () => {
  it('schedules a class, sending the local time as UTC', async () => {
    const schedule = vi.spyOn(liveClassesApi, 'schedule').mockResolvedValue(liveClass());
    const user = await render(page({ upcoming: [] }));
    expect(screen.getByText('No upcoming live classes.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Schedule live class' }));

    const form = within(await screen.findByRole('form', { name: 'Schedule live class' }));
    const submit = form.getByRole('button', { name: 'Schedule' });
    expect(submit).toBeDisabled();
    fireEvent.change(form.getByLabelText(/title/i), { target: { value: 'Loops' } });
    fireEvent.change(form.getByLabelText(/starts/i), { target: { value: '2099-01-10T10:00' } });
    fireEvent.change(form.getByLabelText(/meeting link/i), {
      target: { value: ' https://meet.example/abc ' },
    });
    await user.click(submit);
    await waitFor(() =>
      expect(schedule).toHaveBeenCalledWith('c-1', {
        title: 'Loops',
        startsAt: new Date(2099, 0, 10, 10, 0).toISOString(),
        durationMinutes: 60,
        meetingUrl: 'https://meet.example/abc',
        lessonId: null,
      }),
    );
    expect(await screen.findByText('Live class scheduled.')).toBeInTheDocument();
  });

  it('schedules in the app by default, or with a link', async () => {
    const schedule = vi.spyOn(liveClassesApi, 'schedule').mockResolvedValue(liveClass());
    const user = await render(page({ upcoming: [], callsAvailable: true }));
    await user.click(screen.getByRole('button', { name: 'Schedule live class' }));
    const form = within(await screen.findByRole('form', { name: 'Schedule live class' }));
    fireEvent.change(form.getByLabelText(/title/i), { target: { value: 'Loops' } });
    fireEvent.change(form.getByLabelText(/starts/i), { target: { value: '2099-01-10T10:00' } });
    expect(form.queryByLabelText(/meeting link/i)).not.toBeInTheDocument();

    await user.click(form.getByRole('combobox', { name: 'Where' }));
    await user.click(await screen.findByRole('option', { name: /another service/i }));
    expect(form.getByLabelText(/meeting link/i)).toBeInTheDocument();
    expect(form.getByRole('button', { name: 'Schedule' })).toBeDisabled();

    await user.click(form.getByRole('combobox', { name: 'Where' }));
    await user.click(await screen.findByRole('option', { name: 'In LCA LMS' }));
    await user.click(form.getByRole('button', { name: 'Schedule' }));
    await waitFor(() =>
      expect(schedule).toHaveBeenCalledWith('c-1', expect.objectContaining({ meetingUrl: null })),
    );
  });

  it('links to the class: here for one in the app, elsewhere for the rest', async () => {
    await render(
      page({
        upcoming: [
          liveClass(),
          liveClass({ id: 'lc-2', title: 'Here', inApp: true, meetingUrl: null }),
        ],
      }),
    );
    expect(screen.getByRole('link', { name: 'Join class: Here' })).toHaveAttribute(
      'href',
      '/teacher/courses/c-1/live-classes/lc-2/call',
    );
    expect(screen.getByRole('link', { name: /open meeting: loops/i })).toHaveAttribute(
      'href',
      'https://meet.example/abc',
    );
  });

  it('edits with the current values, leaving an untouched start exactly as it was', async () => {
    const update = vi.spyOn(liveClassesApi, 'update').mockResolvedValue(liveClass());
    const user = await render(page());
    await user.click(screen.getByRole('button', { name: 'Edit Loops, live' }));
    const form = within(await screen.findByRole('form', { name: 'Edit live class' }));
    expect(form.getByLabelText(/starts/i)).toHaveValue(toLocalInput(liveClass().startsAt));
    expect(form.getByLabelText(/length/i)).toHaveValue(45);
    fireEvent.change(form.getByLabelText(/length/i), { target: { value: '90' } });
    await user.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        'c-1',
        'lc-1',
        expect.objectContaining({ startsAt: '2099-01-10T10:00:30.000Z', durationMinutes: 90 }),
      ),
    );
  });

  it('shows the server’s field errors under the field', async () => {
    vi.spyOn(liveClassesApi, 'update').mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', {
        details: {
          fields: [{ location: 'body', path: 'startsAt', message: 'is in the past' }],
        },
      }),
    );
    const user = await render(page());
    await user.click(screen.getByRole('button', { name: 'Edit Loops, live' }));
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Is in the past.')).toBeInTheDocument();
  });

  it('asks before cancelling a class', async () => {
    const cancel = vi
      .spyOn(liveClassesApi, 'cancel')
      .mockResolvedValue(liveClass({ status: 'cancelled' }));
    const user = await render(page());
    await user.click(screen.getByRole('button', { name: 'Cancel Loops, live' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(cancel).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Cancel class' }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith('c-1', 'lc-1'));
    expect(await screen.findByText('Loops, live is cancelled.')).toBeInTheDocument();
  });

  it('offers no changes for cancelled and past classes, or in an archived course', async () => {
    await render(
      page({
        upcoming: [liveClass({ status: 'cancelled' })],
        past: [liveClass({ id: 'lc-0', title: 'Older' })],
      }),
    );
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.getByText('Older')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(edit|cancel) /i })).not.toBeInTheDocument();
  });

  it('is read-only for an archived course', async () => {
    await render(
      page({ course: { id: 'c-1', title: 'Python Basics', status: 'archived' } }),
      'admin',
    );
    expect(screen.getByText(/this course is archived/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /schedule|edit|cancel/i })).not.toBeInTheDocument();
  });
});
