import assert from 'node:assert/strict';
import test from 'node:test';

import { fakeMp4, fakeWebm } from '../../test/video.js';
import { detectVideoType, parseRange } from './video-file.js';

const container = (brand: string) =>
  Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(80)]);

test('MP4 and WebM are recognized by content', () => {
  assert.equal(detectVideoType(fakeMp4(100)), 'video/mp4');
  assert.equal(detectVideoType(fakeWebm(100)), 'video/webm');
  assert.equal(detectVideoType(container('mp42')), 'video/mp4');
  assert.equal(detectVideoType(container('M4V ')), 'video/mp4');
});

test('anything else is refused, look-alikes included', () => {
  const matroska = Buffer.concat([
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x93, 0x42, 0x82, 0x88]),
    Buffer.from('matroska'),
  ]);
  for (const [name, head] of Object.entries({
    empty: Buffer.alloc(0),
    short: Buffer.from('ftyp'),
    html: Buffer.from('<!doctype html><script>alert(1)</script>'.padEnd(100)),
    exe: Buffer.from('MZ'.padEnd(100)),
    quicktime: container('qt  '),
    audio: container('M4A '),
    heic: container('heic'),
    matroska,
  })) {
    assert.equal(detectVideoType(head), null, name);
  }
});

test('Range headers', () => {
  for (const [header, wanted] of [
    [undefined, 'full'],
    ['bytes=0-', { start: 0, end: 99 }],
    ['bytes=10-19', { start: 10, end: 19 }],
    ['bytes=90-500', { start: 90, end: 99 }],
    ['bytes=-10', { start: 90, end: 99 }],
    ['bytes=-500', { start: 0, end: 99 }],
    ['bytes=100-', 'unsatisfiable'],
    ['bytes=-0', 'unsatisfiable'],
    // Not one plain range: ignored.
    ['bytes=-', 'full'],
    ['bytes=20-10', 'full'],
    ['bytes=0-1,5-6', 'full'],
    ['items=0-1', 'full'],
  ] as const) {
    assert.deepEqual(parseRange(header, 100), wanted, String(header));
  }
});
