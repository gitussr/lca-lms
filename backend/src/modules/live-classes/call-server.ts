/**
 * The media server that carries in-app live classes: LiveKit (open source,
 * WebRTC). Browsers send video and sound to it directly; the LMS only decides
 * who gets in and what they may do, by signing a token for one person and one
 * room. Everything LiveKit-specific on the server is in this file.
 *
 * - One room per class, `class-<id>`. LiveKit makes it when the first person
 *   connects and drops it when it has been empty for a while.
 * - A person's identity in the room is their user id, so nobody can pose as
 *   someone else, and a second tab replaces the first.
 * - Teachers may show themselves, speak and share a screen. Students start as
 *   listeners who can chat; a teacher lets them speak one by one.
 * - `role` and `hand` are participant attributes. Only this server can set
 *   them: no token carries `canUpdateOwnMetadata`.
 */
import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  TwirpError,
  type VideoGrant,
} from 'livekit-server-sdk';

import { ConflictError } from '../../shared/errors.js';

export type CallRole = 'teacher' | 'student';

export interface CallPass {
  url: string;
  token: string;
}

export interface CallServer {
  /** What a browser needs to enter the class's room. */
  createPass(
    liveClassId: string,
    person: { id: string; name: string; role: CallRole },
  ): Promise<CallPass>;
  /** Lets a student in the room use microphone and camera, or stops it. Lowers their hand. */
  setSpeaker(liveClassId: string, userId: string, allowed: boolean): Promise<void>;
  setHand(liveClassId: string, userId: string, raised: boolean): Promise<void>;
  /** Sends everyone out. Fine when nobody is there. */
  closeRoom(liveClassId: string): Promise<void>;
}

/** Only to connect with: LiveKit renews the token of a connected browser itself. */
const PASS_TTL = '5m';

const roomName = (liveClassId: string): string => `class-${liveClassId}`;

const isNotFound = (err: unknown): boolean =>
  err instanceof TwirpError && (err.code === 'not_found' || err.status === 404);

export class LiveKitCallServer implements CallServer {
  private readonly rooms: RoomServiceClient;

  constructor(private readonly options: { url: string; apiKey: string; apiSecret: string }) {
    this.rooms = new RoomServiceClient(
      // Same address, over http(s): LiveKit serves both on one port.
      options.url.replace(/^ws/, 'http'),
      options.apiKey,
      options.apiSecret,
      { requestTimeout: 10 },
    );
  }

  async createPass(
    liveClassId: string,
    person: { id: string; name: string; role: CallRole },
  ): Promise<CallPass> {
    const token = new AccessToken(this.options.apiKey, this.options.apiSecret, {
      identity: person.id,
      name: person.name,
      attributes: { role: person.role },
      ttl: PASS_TTL,
    });
    const grant: VideoGrant = {
      room: roomName(liveClassId),
      roomJoin: true,
      canSubscribe: true,
      canPublish: person.role === 'teacher',
      canPublishData: true,
      canUpdateOwnMetadata: false,
    };
    token.addGrant(grant);
    return { url: this.options.url, token: await token.toJwt() };
  }

  async setSpeaker(liveClassId: string, userId: string, allowed: boolean): Promise<void> {
    await this.inRoom(() =>
      this.rooms.updateParticipant(roomName(liveClassId), userId, {
        attributes: { hand: '' },
        // Replaces every permission, so all of them are listed.
        permission: {
          canSubscribe: true,
          canPublishData: true,
          canPublish: allowed,
          canPublishSources: allowed ? [TrackSource.MICROPHONE, TrackSource.CAMERA] : [],
          canUpdateMetadata: false,
        },
      }),
    );
  }

  async setHand(liveClassId: string, userId: string, raised: boolean): Promise<void> {
    await this.inRoom(() =>
      this.rooms.updateParticipant(roomName(liveClassId), userId, {
        attributes: { hand: raised ? 'up' : '' },
      }),
    );
  }

  async closeRoom(liveClassId: string): Promise<void> {
    try {
      await this.rooms.deleteRoom(roomName(liveClassId));
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }

  private async inRoom(work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (err) {
      if (isNotFound(err)) throw new ConflictError('This person is not in the class right now');
      throw err;
    }
  }
}
