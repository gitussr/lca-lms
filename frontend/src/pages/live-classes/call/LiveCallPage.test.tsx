import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { api, ApiError } from '../../../api/client.js';
import { authedAs, renderWithAuth } from '../../../test/renderWithAuth.js';
import type { CallRoomProps } from './CallRoom.js';
import { LiveCallPage } from './LiveCallPage.js';

// The room itself needs WebRTC, which jsdom doesn't have.
let room: CallRoomProps | null = null;
vi.mock('./CallRoom.js', () => ({
  CallRoom: (props: CallRoomProps) => {
    room = props;
    return <p>In the room</p>;
  },
}));

const JOINED = { url: 'wss://x', token: 't', title: 'Loops', endsAt: '2099-01-10T11:00:00.000Z' };

beforeEach(() => {
  room = null;
  vi.restoreAllMocks();
});

function render(role: 'student' | 'teacher') {
  renderWithAuth(
    <Routes>
      <Route path="/live-classes/:liveClassId/call" element={<LiveCallPage />} />
      <Route
        path="/teacher/courses/:id/live-classes/:liveClassId/call"
        element={<LiveCallPage />}
      />
    </Routes>,
    {
      auth: authedAs({ role }),
      route: role === 'student' ? '/live-classes/x/call' : '/teacher/courses/c/live-classes/x/call',
    },
  );
  return userEvent.setup();
}

describe('LiveCallPage', () => {
  it('a student joins with a click, and can come back after leaving', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(JOINED);
    const user = render('student');
    expect(screen.getByText(/you join as a listener/i)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Join class' }));
    expect(await screen.findByText('In the room')).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/me/live-classes/x/join');
    expect(room?.teacher).toBeNull();

    act(() => room!.onEnd('left'));
    expect(screen.getByText('You left the class.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Join again' }));
    expect(await screen.findByText('In the room')).toBeInTheDocument();
    act(() => room!.onEnd('ended'));
    expect(screen.queryByRole('button', { name: /join/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to live classes' })).toHaveAttribute(
      'href',
      '/live-classes',
    );
  });

  it('a teacher joins through the course', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(JOINED);
    const user = render('teacher');
    expect(screen.getByRole('link', { name: 'Back to live classes' })).toHaveAttribute(
      'href',
      '/teacher/courses/c/live-classes',
    );
    await user.click(screen.getByRole('button', { name: 'Join class' }));
    expect(post).toHaveBeenCalledWith('/courses/c/live-classes/x/join');
    expect(room?.teacher).not.toBeNull();
  });

  it('says why a class can’t be joined', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'This class is not open yet'),
    );
    const user = render('student');
    await user.click(screen.getByRole('button', { name: 'Join class' }));
    expect(await screen.findByText('This class is not open yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join class' })).toBeEnabled();
  });
});
