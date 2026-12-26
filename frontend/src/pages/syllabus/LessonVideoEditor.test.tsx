import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../api/client.js';
import { videosApi, type LessonVideo, type UploadOptions } from '../../api/videos.js';
import { LessonVideoEditor } from './LessonVideoEditor.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const VIDEO: LessonVideo = {
  id: 'v-1',
  filename: 'loops.mp4',
  sizeBytes: 42 * 1024 * 1024,
  uploadedAt: '2026-12-26T09:00:00.000Z',
};
const FILE = new File(['x'], 'loops.mp4', { type: 'video/mp4' });

function setup(video: LessonVideo | null = null, readOnly = false) {
  const onChange = vi.fn();
  const view = render(
    <LessonVideoEditor
      chapterId="ch-1"
      lessonId="l-1"
      lessonTitle="Loops"
      video={video}
      readOnly={readOnly}
      onChange={onChange}
    />,
  );
  return { onChange, user: userEvent.setup(), ...view };
}

/** An upload the test finishes by hand. */
function pendingUpload() {
  let options!: UploadOptions;
  let finish!: (video: LessonVideo) => void;
  const upload = vi.spyOn(videosApi, 'upload').mockImplementation(
    (_chapter, _lesson, _file, o) =>
      new Promise((resolve, reject) => {
        options = o;
        finish = resolve;
        o.signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
      }),
  );
  return {
    upload,
    signal: () => options.signal,
    progress: (n: number) => act(() => options.onProgress(n)),
    finish: (video: LessonVideo) => act(async () => finish(video)),
  };
}

describe('LessonVideoEditor', () => {
  it('uploads a file, showing how far it is', async () => {
    const pending = pendingUpload();
    const { onChange, user } = setup();
    await user.upload(screen.getByLabelText('Video file'), FILE);
    expect(pending.upload).toHaveBeenCalledWith('ch-1', 'l-1', FILE, expect.anything());
    pending.progress(0.426);
    expect(screen.getByText('Uploading loops.mp4: 42%')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42');
    pending.progress(1);
    expect(screen.getByText('Finishing loops.mp4…')).toBeInTheDocument();
    await pending.finish(VIDEO);
    expect(onChange).toHaveBeenCalledWith(VIDEO);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('an upload can be cancelled, and ends when the page is left', async () => {
    const pending = pendingUpload();
    const { onChange, user, unmount } = setup();
    await user.upload(screen.getByLabelText('Video file'), FILE);
    await user.click(screen.getByRole('button', { name: 'Cancel upload' }));
    expect(pending.signal().aborted).toBe(true);
    expect(await screen.findByRole('button', { name: 'Upload video' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.upload(screen.getByLabelText('Video file'), FILE);
    expect(pending.signal().aborted).toBe(false);
    unmount();
    expect(pending.signal().aborted).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiError(415, 'UNSUPPORTED_VIDEO', ''), /isn’t an MP4 or WebM video/],
    [
      new ApiError(413, 'PAYLOAD_TOO_LARGE', '', { details: { maxBytes: 2 * 1024 ** 3 } }),
      /The limit is 2 GB/,
    ],
    [new ApiError(409, 'STORAGE_FULL', ''), /enough space/],
  ])('explains a refused file: %#', async (err, message) => {
    vi.spyOn(videosApi, 'upload').mockRejectedValue(err);
    const { user } = setup();
    await user.upload(screen.getByLabelText('Video file'), FILE);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Upload video' })).toBeInTheDocument();
  });

  it('plays the video, and removes it after a confirmation', async () => {
    const remove = vi.spyOn(videosApi, 'remove').mockResolvedValue();
    const { onChange, user } = setup(VIDEO);
    expect(screen.getByLabelText('Video: Loops')).toHaveAttribute(
      'src',
      '/api/v1/chapters/ch-1/lessons/l-1/video?v=v-1',
    );
    expect(screen.getByText('loops.mp4 · 42 MB')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Replace video' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove video' }));
    expect(remove).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
    expect(remove).toHaveBeenCalledWith('ch-1', 'l-1');
  });

  it('a video that fails to play can be tried again', async () => {
    const { user } = setup(VIDEO);
    fireEvent.error(screen.getByLabelText('Video: Loops'));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByLabelText('Video: Loops')).toBeInTheDocument();
  });

  it('read-only: the video can only be watched', () => {
    setup(VIDEO, true);
    expect(screen.getByLabelText('Video: Loops')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
