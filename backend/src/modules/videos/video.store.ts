/**
 * Where video files live (F-702): one private folder on the server, outside
 * anything the web server serves. Files are only ever read back through the
 * API, after its access checks.
 *
 * File names are generated here, never taken from a client. A file is written
 * as `<key>.part` and renamed when complete, so a file without that ending is
 * always whole. The rest of the app knows only this class: object storage
 * later means replacing it, nothing else.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, rename, rm, statfs, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import {
  BadRequestError,
  PayloadTooLargeError,
  StorageFullError,
  UnsupportedVideoError,
} from '../../shared/errors.js';
import { detectVideoType, HEAD_BYTES, type VideoContentType } from './video-file.js';

const GIB = 1024 ** 3;
const PART = '.part';
const KEY = /^[0-9a-f-]{36}$/;

export interface VideoStoreOptions {
  dir: string;
  maxBytes: number;
  /** Disk space uploads may never use: the database is on the same disk. */
  reserveBytes?: number;
  /** An upload that sends nothing for this long is dropped. */
  stallMs?: number;
}

export interface StoredVideo {
  key: string;
  contentType: VideoContentType;
  sizeBytes: number;
}

export class VideoStore {
  readonly maxBytes: number;
  private readonly dir: string;
  private readonly reserveBytes: number;
  private readonly stallMs: number;
  /** Bytes promised to uploads that are still running. */
  private pending = 0;

  constructor(options: VideoStoreOptions) {
    this.dir = options.dir;
    this.maxBytes = options.maxBytes;
    this.reserveBytes = options.reserveBytes ?? 2 * GIB;
    this.stallMs = options.stallMs ?? 2 * 60 * 1000;
  }

  private path(key: string): string {
    if (!KEY.test(key)) throw new Error('not a video storage key');
    return join(this.dir, key);
  }

  /** At startup: make the folder, and remove uploads a crash or restart cut short. */
  async prepare(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const parts = (await readdir(this.dir)).filter((name) => name.endsWith(PART));
    await Promise.all(parts.map((name) => rm(join(this.dir, name), { force: true })));
  }

  /**
   * Stores `source`, which must be a video of exactly `length` bytes. On any
   * failure nothing is left behind, and `source` is left open so that the
   * caller can still answer the request it belongs to.
   */
  async save(source: Readable, length: number): Promise<StoredVideo> {
    if (length > this.maxBytes) throw new PayloadTooLargeError(this.maxBytes);
    this.pending += length;
    try {
      const disk = await statfs(this.dir);
      if (disk.bavail * disk.bsize - this.pending < this.reserveBytes) throw new StorageFullError();

      const key = randomUUID();
      const part = this.path(key) + PART;
      try {
        const contentType = await this.receive(source, length, part);
        await rename(part, this.path(key));
        return { key, contentType, sizeBytes: length };
      } catch (err) {
        await rm(part, { force: true });
        throw (err as NodeJS.ErrnoException).code === 'ENOSPC' ? new StorageFullError() : err;
      }
    } finally {
      this.pending -= length;
    }
  }

  private async receive(source: Readable, length: number, path: string): Promise<VideoContentType> {
    const file = await open(path, 'wx', 0o600);
    const stall = setTimeout(() => source.destroy(new Error('upload stalled')), this.stallMs);
    try {
      let type: VideoContentType | null = null;
      let head: Buffer = Buffer.alloc(0);
      let received = 0;
      const chunks = source.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>;
      try {
        for await (const chunk of chunks) {
          stall.refresh();
          received += chunk.length;
          if (received > length) break;
          if (type === null) {
            head = Buffer.concat([head, chunk]);
            if (head.length < HEAD_BYTES && received < length) continue;
            type = detectVideoType(head);
            if (type === null) throw new UnsupportedVideoError();
            await file.writeFile(head);
          } else {
            await file.writeFile(chunk);
          }
        }
      } catch (err) {
        // The connection broke, rather than us refusing the file.
        if (source.destroyed && !(err instanceof UnsupportedVideoError)) {
          throw new BadRequestError('The upload was interrupted');
        }
        throw err;
      }
      if (received !== length) throw new BadRequestError('The upload was incomplete');
      if (type === null) throw new UnsupportedVideoError();
      await file.sync();
      return type;
    } finally {
      clearTimeout(stall);
      await file.close();
    }
  }

  /** The file, open for reading, or null if it is missing. The caller must close it. */
  async open(key: string): Promise<{ file: FileHandle; size: number } | null> {
    let file: FileHandle;
    try {
      file = await open(this.path(key), 'r');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
    try {
      return { file, size: (await file.stat()).size };
    } catch (err) {
      await file.close();
      throw err;
    }
  }

  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}
