import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addMinutes,
  isJoinOpen,
  normalizeMeetingUrl,
  startTimeProblem,
} from './live-classes.rules.js';

const NOW = new Date('2027-01-10T10:00:00.000Z');

test('meeting links: https only, without credentials', () => {
  assert.equal(
    normalizeMeetingUrl('  https://meet.google.com/abc-defg-hij '),
    'https://meet.google.com/abc-defg-hij',
  );
  assert.equal(
    normalizeMeetingUrl('https://us02web.zoom.us/j/123?pwd=aBc#x'),
    'https://us02web.zoom.us/j/123?pwd=aBc#x',
  );
  for (const bad of [
    '',
    'meet.google.com/abc',
    'http://meet.google.com/abc',
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    'https://',
    'https://zoom.us@evil.example/j/1',
    'https://user:pw@zoom.us/j/1',
    `https://zoom.us/${'a'.repeat(2000)}`,
    // Fits as typed, too long once encoded for storage.
    `https://zoom.us/${'न'.repeat(1000)}`,
  ]) {
    assert.equal(normalizeMeetingUrl(bad), null, bad.slice(0, 40));
  }
});

test('start time: up to 10 minutes late and up to a year ahead', () => {
  assert.equal(startTimeProblem(addMinutes(NOW, -10), NOW), null);
  assert.equal(startTimeProblem(addMinutes(NOW, 60), NOW), null);
  assert.match(startTimeProblem(addMinutes(NOW, -11), NOW)!, /past/);
  assert.match(startTimeProblem(addMinutes(NOW, 367 * 24 * 60), NOW)!, /year/);
  assert.match(startTimeProblem(new Date('nonsense'), NOW)!, /not a valid/);
});

test('the join window is [start − N minutes, end), and never for a cancelled class', () => {
  const startsAt = NOW;
  const endsAt = addMinutes(NOW, 60);
  const open = (now: Date, status: 'scheduled' | 'cancelled' = 'scheduled', minutes = 15) =>
    isJoinOpen({ status, startsAt, endsAt }, now, minutes);
  const ms = (date: Date, n: number) => new Date(date.getTime() + n);

  assert.equal(open(ms(addMinutes(NOW, -15), -1)), false);
  assert.equal(open(addMinutes(NOW, -15)), true);
  assert.equal(open(addMinutes(NOW, 30)), true);
  assert.equal(open(ms(endsAt, -1)), true);
  assert.equal(open(endsAt), false);
  assert.equal(open(ms(NOW, -1), 'scheduled', 0), false);
  assert.equal(open(NOW, 'scheduled', 0), true);
  assert.equal(open(addMinutes(NOW, 30), 'cancelled'), false);
});
