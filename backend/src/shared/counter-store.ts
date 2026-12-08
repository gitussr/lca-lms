/**
 * Fixed-window counters (F-103 login throttle, F-1301 rate limits).
 *
 * `RedisCounterStore` is the production store: shared by every app instance,
 * so limits hold across a scaled-out deployment. `MemoryCounterStore` keeps
 * counters in this process only — used by tests, and as the rate-limit store
 * when `NODE_ENV=test` so tests that don't care about limits never need Redis.
 */
import type { Redis } from 'ioredis';

export interface CounterValue {
  count: number;
  /** Seconds until the window resets. */
  ttlSeconds: number;
}

/** Minimal counter backend so the throttle logic is testable without Redis. */
export interface CounterStore {
  /** Increments `key`, starting a `windowSeconds` window on the first hit. */
  increment(key: string, windowSeconds: number): Promise<CounterValue>;
  decrement(key: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * INCR, set the window on the first hit, return [count, ttl]. One script so
 * the counter can't be left without an expiry if the process dies mid-way.
 */
const INCREMENT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('TTL', KEYS[1])}
`;

/** Decrement without going below zero or creating a key that has expired. */
const DECREMENT_SCRIPT = `
if redis.call('GET', KEYS[1]) and tonumber(redis.call('GET', KEYS[1])) > 0 then
  redis.call('DECR', KEYS[1])
end
return 0
`;

export class RedisCounterStore implements CounterStore {
  constructor(private readonly redis: Redis) {}

  async increment(key: string, windowSeconds: number): Promise<CounterValue> {
    const [count, ttl] = (await this.redis.eval(INCREMENT_SCRIPT, 1, key, windowSeconds)) as [
      number,
      number,
    ];
    return { count, ttlSeconds: ttl > 0 ? ttl : windowSeconds };
  }

  async decrement(key: string): Promise<void> {
    await this.redis.eval(DECREMENT_SCRIPT, 1, key);
  }

  async delete(key: string): Promise<void> {
    await this.redis.del(key);
  }
}

/** In-process counters with the same semantics as `RedisCounterStore`. */
export class MemoryCounterStore implements CounterStore {
  private readonly counters = new Map<string, { count: number; expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  private live(key: string): { count: number; expiresAt: number } | undefined {
    const entry = this.counters.get(key);
    if (entry && entry.expiresAt <= this.now()) {
      this.counters.delete(key);
      return undefined;
    }
    return entry;
  }

  async increment(key: string, windowSeconds: number): Promise<CounterValue> {
    const entry = this.live(key) ?? { count: 0, expiresAt: this.now() + windowSeconds * 1000 };
    entry.count += 1;
    this.counters.set(key, entry);
    return { count: entry.count, ttlSeconds: Math.ceil((entry.expiresAt - this.now()) / 1000) };
  }

  async decrement(key: string): Promise<void> {
    const entry = this.live(key);
    if (entry && entry.count > 0) entry.count -= 1;
  }

  async delete(key: string): Promise<void> {
    this.counters.delete(key);
  }
}
