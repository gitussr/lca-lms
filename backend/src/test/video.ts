/** Stand-ins for video files: a real container's first bytes, then filler that differs by offset. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { VideoStore, type VideoStoreOptions } from '../modules/videos/video.store.js';

function withHead(head: Buffer, size: number): Buffer {
  const file = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) file[i] = (i * 31 + (i >> 8)) & 255;
  head.copy(file);
  return file;
}

export const fakeMp4 = (size: number): Buffer =>
  withHead(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom')]), size);

export const fakeWebm = (size: number): Buffer =>
  withHead(
    Buffer.concat([
      Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0x82, 0x84]),
      Buffer.from('webm'),
    ]),
    size,
  );

/** A store in a new temporary folder. Call `cleanUp` afterwards. */
export async function createTestVideoStore(
  options: Partial<VideoStoreOptions> = {},
): Promise<{ dir: string; store: VideoStore; cleanUp: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'lca-lms-videos-'));
  const store = new VideoStore({
    dir,
    maxBytes: 5 * 1024 * 1024,
    reserveBytes: 0,
    ...options,
  });
  return { dir, store, cleanUp: () => rm(dir, { recursive: true, force: true }) };
}
