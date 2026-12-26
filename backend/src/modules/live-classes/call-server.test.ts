import assert from 'node:assert/strict';
import test from 'node:test';

import { TokenVerifier } from 'livekit-server-sdk';

import { LiveKitCallServer } from './call-server.js';

const KEY = 'key';
const SECRET = 'a-secret-long-enough-for-hs256-signing';
const server = new LiveKitCallServer({
  url: 'wss://calls.example',
  apiKey: KEY,
  apiSecret: SECRET,
});

async function grants(role: 'teacher' | 'student') {
  const { url, token } = await server.createPass('c1', { id: 'u1', name: 'Riya Das', role });
  assert.equal(url, 'wss://calls.example');
  return new TokenVerifier(KEY, SECRET).verify(token);
}

test('a pass is for one person and one room, for minutes', async () => {
  const claims = await grants('teacher');
  assert.equal(claims.sub, 'u1');
  assert.equal(claims.name, 'Riya Das');
  assert.equal(claims.video?.room, 'class-c1');
  assert.ok(claims.exp! - Date.now() / 1000 <= 300);
});

test('teachers can publish; students only listen and chat, and nobody edits their own role', async () => {
  for (const role of ['teacher', 'student'] as const) {
    const { video, attributes } = await grants(role);
    assert.deepEqual(attributes, { role });
    assert.equal(video?.canPublish, role === 'teacher');
    assert.equal(video?.canPublishData, true);
    assert.equal(video?.canUpdateOwnMetadata, false);
    for (const power of ['roomAdmin', 'roomCreate', 'roomList', 'roomRecord'] as const) {
      assert.ok(!video?.[power], power);
    }
  }
});
