import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import { ApiError } from '../../api/client.js';
import { myLiveClassesApi, type StudentLiveClass } from '../../api/live-classes.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { StudentLiveClassesPage } from './StudentLiveClassesPage.js';

const NOW = Date.parse('2027-01-10T09:30:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const liveClass = (overrides: Partial<StudentLiveClass> = {}): StudentLiveClass => ({
  id: 'lc-1',
  title: 'Loops, live',
  course: { id: 'c-1', title: 'Python Basics' },
  lesson: { id: 'l-1', title: 'Range' },
  hostName: 'Meera Sen',
  startsAt: '2027-01-10T10:00:00.000Z',
  endsAt: '2027-01-10T11:00:00.000Z',
  status: 'scheduled',
  joinOpensAt: '2027-01-10T09:45:00.000Z',
  canJoin: false,
  inApp: false,
  meetingUrl: null,
  ...overrides,
});

const minutes = (n: number) => act(() => vi.advanceTimersByTimeAsync(n * 60_000));

async function render(): Promise<void> {
  renderWithAuth(<StudentLiveClassesPage />, {
    auth: authedAs({ role: 'student' }),
    route: '/live-classes',
  });
  await act(() => vi.advanceTimersByTimeAsync(0));
}

describe('StudentLiveClassesPage', () => {
  it('says when joining opens while the server holds the link back', async () => {
    vi.spyOn(myLiveClassesApi, 'list').mockResolvedValue([liveClass()]);
    await render();
    const item = within(screen.getByRole('listitem'));
    expect(item.getByText(/you can join from/i)).toBeInTheDocument();
    expect(item.queryByRole('link', { name: /join/i })).not.toBeInTheDocument();
    expect(item.getByRole('link', { name: 'Python Basics' })).toHaveAttribute(
      'href',
      '/courses/c-1',
    );
    expect(item.getByRole('link', { name: 'Range' })).toHaveAttribute('href', '/lessons/l-1');
  });

  it('shows Join by itself once the server sends the link, then stops asking', async () => {
    const list = vi.spyOn(myLiveClassesApi, 'list').mockResolvedValue([liveClass()]);
    await render();
    list.mockResolvedValue([liveClass({ canJoin: true, meetingUrl: 'https://meet.example/abc' })]);
    await minutes(1);
    const join = screen.getByRole('link', { name: /^join: loops, live/i });
    expect(join).toHaveAttribute('href', 'https://meet.example/abc');
    expect(join).toHaveAttribute('target', '_blank');
    expect(join).toHaveAttribute('rel', 'noopener noreferrer');
    await minutes(10);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('sends nothing while no class is near, and drops one that has ended', async () => {
    const list = vi
      .spyOn(myLiveClassesApi, 'list')
      .mockResolvedValue([
        liveClass({ joinOpensAt: '2027-01-10T12:00:00.000Z', endsAt: '2027-01-10T14:00:00.000Z' }),
      ]);
    await render();
    await minutes(60);
    expect(list).toHaveBeenCalledTimes(1);
    list.mockResolvedValue([]);
    await minutes(240);
    expect(screen.getByText(/no live classes are planned/i)).toBeInTheDocument();
  });

  it('keeps the list when a background refresh fails', async () => {
    const list = vi.spyOn(myLiveClassesApi, 'list').mockResolvedValue([liveClass()]);
    await render();
    list.mockRejectedValue(new ApiError(500, 'INTERNAL', 'Internal server error'));
    await minutes(1);
    expect(list).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Loops, live')).toBeInTheDocument();
  });

  it('marks a cancelled class and offers no way to join', async () => {
    vi.spyOn(myLiveClassesApi, 'list').mockResolvedValue([liveClass({ status: 'cancelled' })]);
    await render();
    const item = within(screen.getByRole('listitem'));
    expect(item.getByText('Cancelled')).toBeInTheDocument();
    expect(item.queryByText(/join/i)).not.toBeInTheDocument();
  });

  it('offers a retry when the first load fails', async () => {
    vi.spyOn(myLiveClassesApi, 'list').mockRejectedValue(
      new ApiError(500, 'INTERNAL', 'Internal server error'),
    );
    await render();
    expect(screen.getByText(/could not load your live classes/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
