/**
 * In-memory stand-ins for the Redis-backed auth stores (F-103), so route
 * tests run without a Redis server. They implement the same interfaces as the
 * production classes and reuse their ID/key/data helpers; the Redis versions
 * have their own integration test (`modules/auth/redis-stores.integration.test.ts`).
 */
import {
  newSessionData,
  newSessionId,
  SESSION_IDLE_TIMEOUT_SECONDS,
  sessionKey,
  sessionTtlSeconds,
  type CreatedSession,
  type SessionData,
  type SessionStore,
} from '../modules/auth/session.store.js';
import type { UserRole } from '../shared/auth-context.js';

export class MemorySessionStore implements SessionStore {
  /** Keyed like Redis: by the session ID's hash, never the raw ID. */
  readonly entries = new Map<string, { data: SessionData; expiresAt: number }>();

  /** `now` should be the same clock the app uses, so idle expiry can be simulated. */
  constructor(private readonly now: () => Date = () => new Date()) {}

  private live(id: string): { data: SessionData; expiresAt: number } | undefined {
    const key = sessionKey(id);
    const entry = this.entries.get(key);
    if (entry && entry.expiresAt <= this.now().getTime()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  async create(
    user: { userId: string; role: UserRole },
    now: Date = this.now(),
  ): Promise<CreatedSession> {
    const id = newSessionId();
    const data = newSessionData(user, now);
    this.entries.set(sessionKey(id), {
      data,
      expiresAt: now.getTime() + SESSION_IDLE_TIMEOUT_SECONDS * 1000,
    });
    return { id, data };
  }

  async get(id: string): Promise<SessionData | null> {
    return this.live(id)?.data ?? null;
  }

  async touch(id: string, data: SessionData, now: Date = this.now()): Promise<void> {
    if (!this.live(id)) return;
    const ttl = sessionTtlSeconds(data, now);
    if (ttl <= 0) {
      await this.destroy(id);
      return;
    }
    this.entries.set(sessionKey(id), {
      data: { ...data, lastSeenAt: now.toISOString() },
      expiresAt: now.getTime() + ttl * 1000,
    });
  }

  async destroy(id: string): Promise<void> {
    this.entries.delete(sessionKey(id));
  }
}

export { MemoryCounterStore } from '../shared/counter-store.js';
