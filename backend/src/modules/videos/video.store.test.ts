import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';

import { createTestVideoStore, fakeMp4, fakeWebm } from '../../test/video.js';

const code = (wanted: string) => (err: unknown) => (err as { code?: string }).code === wanted;

/** A stream of `data` in pieces of `size` bytes. */
function pieces(data: Buffer, size: number): Readable {
  const chunks: Buffer[] = [];
  for (let i = 0; i < data.length; i += size) chunks.push(data.subarray(i, i + size));
  return Readable.from(chunks, { objectMode: false });
}

test('a video is stored whole under a generated name, however it arrives', async (t) => {
  const { dir, store, cleanUp } = await createTestVideoStore();
  t.after(cleanUp);
  const video = fakeMp4(5000);
  // In tiny pieces, the type is only known after several of them.
  for (const size of [5, 1000, 5000]) {
    const saved = await store.save(pieces(video, size), video.length);
    assert.match(saved.key, /^[0-9a-f-]{36}$/);
    assert.deepEqual([saved.contentType, saved.sizeBytes], ['video/mp4', 5000]);
    assert.ok((await readFile(join(dir, saved.key))).equals(video));
  }
  const webm = await store.save(pieces(fakeWebm(20), 20), 20);
  assert.equal(webm.contentType, 'video/webm', 'shorter than the inspected head');
});

test('a refused or broken upload leaves nothing behind', async (t) => {
  const { dir, store, cleanUp } = await createTestVideoStore({ maxBytes: 5000, stallMs: 50 });
  t.after(cleanUp);
  const html = Buffer.from('<script>'.padEnd(3000));
  const source = pieces(html, 100);
  await assert.rejects(store.save(source, 3000), code('UNSUPPORTED_VIDEO'));
  assert.equal(source.destroyed, false, 'the request can still be answered');

  await assert.rejects(store.save(pieces(fakeMp4(6000), 100), 6000), code('PAYLOAD_TOO_LARGE'));
  await assert.rejects(store.save(pieces(fakeMp4(100), 50), 200), /incomplete/);
  await assert.rejects(store.save(pieces(fakeMp4(200), 50), 100), /incomplete/);

  const broken = new Readable({ read() {} });
  broken.push(fakeMp4(100));
  setTimeout(() => broken.destroy(new Error('aborted')), 10);
  await assert.rejects(store.save(broken, 200), /interrupted/);

  const stalled = new Readable({ read() {} });
  stalled.push(fakeMp4(100));
  await assert.rejects(store.save(stalled, 200), /interrupted/);

  assert.deepEqual(await readdir(dir), []);
});

test('uploads stop before the disk is full', async (t) => {
  const { dir, store, cleanUp } = await createTestVideoStore({
    reserveBytes: Number.MAX_SAFE_INTEGER,
  });
  t.after(cleanUp);
  await assert.rejects(store.save(pieces(fakeMp4(100), 100), 100), code('STORAGE_FULL'));
  assert.deepEqual(await readdir(dir), []);
});

test('startup removes unfinished uploads only', async (t) => {
  const { dir, store, cleanUp } = await createTestVideoStore();
  t.after(cleanUp);
  const { key } = await store.save(pieces(fakeMp4(100), 100), 100);
  await writeFile(join(dir, 'cut-short.part'), 'x');
  await store.prepare();
  assert.deepEqual(await readdir(dir), [key]);
});

test('a key can never be a path', async (t) => {
  const { store, cleanUp } = await createTestVideoStore();
  t.after(cleanUp);
  await assert.rejects(store.open('../../etc/passwd'), /not a video storage key/);
  await assert.rejects(store.remove('..'), /not a video storage key/);
  assert.equal(await store.open('00000000-0000-4000-a000-000000000000'), null);
});
