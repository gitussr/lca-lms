/** Stands in for LiveKit: records what the LMS asked of it. */
import type { CallPass, CallRole, CallServer } from '../modules/live-classes/call-server.js';

export class FakeCallServer implements CallServer {
  readonly asked: unknown[][] = [];

  async createPass(
    liveClassId: string,
    person: { id: string; name: string; role: CallRole },
  ): Promise<CallPass> {
    this.asked.push(['pass', liveClassId, person]);
    return { url: 'wss://calls.example', token: 'secret-pass' };
  }
  async setSpeaker(liveClassId: string, userId: string, allowed: boolean): Promise<void> {
    this.asked.push(['speaker', liveClassId, userId, allowed]);
  }
  async setHand(liveClassId: string, userId: string, raised: boolean): Promise<void> {
    this.asked.push(['hand', liveClassId, userId, raised]);
  }
  async closeRoom(liveClassId: string): Promise<void> {
    this.asked.push(['close', liveClassId]);
  }
}
