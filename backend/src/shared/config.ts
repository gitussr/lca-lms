/**
 * Central, schema-validated environment configuration (F-004).
 *
 * `buildConfig()` is the pure, unit-testable core: it validates `process.env`
 * (or any env-shaped object) against a schema and either returns a typed
 * `AppConfig` or throws a `ConfigError` listing every problem found — never
 * just the first one, and never the raw value of a variable (so a bad secret
 * can't end up in a thrown error message or a log line, Master Prompt §19 Q10).
 *
 * The module's default export, `config`, is what the rest of the app imports.
 * It calls `buildConfig(process.env)` and, on failure, prints the aggregated
 * error and exits — "the app refuses to start with missing/invalid required
 * config" has to be a real, unrecoverable boot failure, not a thrown
 * exception some caller could catch and ignore.
 */
import { isAbsolute } from 'node:path';

import { z } from 'zod';

const NODE_ENVS = ['development', 'test', 'staging', 'production'] as const;
export type NodeEnvName = (typeof NODE_ENVS)[number];

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** argon2id cost parameters (F-102). */
export interface PasswordHashConfig {
  /** Memory cost in KiB. */
  memoryCost: number;
  /** Iterations. */
  timeCost: number;
  /** Lanes. */
  parallelism: number;
}

/**
 * OWASP Password Storage Cheat Sheet's minimum argon2id profile
 * (m=19 MiB, t=2, p=1). Used as the default everywhere and enforced as a
 * floor in staging/production, so a typo can't silently weaken real hashes.
 */
export const PASSWORD_HASH_FLOOR: PasswordHashConfig = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

export interface AppConfig {
  nodeEnv: NodeEnvName;
  isDevelopment: boolean;
  isTest: boolean;
  isStaging: boolean;
  isProduction: boolean;
  host: string;
  port: number;
  logLevel: LogLevel;
  corsOrigin: string[];
  databaseUrl: string;
  redisUrl: string;
  passwordHash: PasswordHashConfig;
  /**
   * Whether the session cookie carries `Secure` (and the `__Host-` name
   * prefix). Always true in staging/production; development/test may turn it
   * off for plain-http setups other than localhost.
   */
  sessionCookieSecure: boolean;
  /**
   * Fastify `trustProxy`: which hops' `X-Forwarded-For` to believe when
   * deriving `request.ip` (the login throttle keys on it). `false` = use the
   * socket address; a number = trust that many hops; a list = trust only those
   * proxy addresses/CIDRs. Never `true`, which would let any client pick its IP.
   */
  trustProxy: false | number | string[];
  /** How long before a live class starts its students get the link (F-803). */
  liveClassJoinMinutes: number;
  /** The media server for in-app live classes, or null: then a class needs an outside link. */
  liveKit: { url: string; apiKey: string; apiSecret: string } | null;
  /** Folder for uploaded videos (F-702). Must never be served by a web server. */
  videoDir: string;
  /** Largest video a teacher can upload, in MiB. */
  videoMaxMb: number;
}

export class ConfigError extends Error {
  constructor(issues: string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/**
 * Loosely-typed shape + defaults for the variables every profile shares.
 * Cross-field and per-profile rules (below) decide what's actually required.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(NODE_ENVS).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().max(65535).default(3000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).optional(),
  SESSION_COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
  TRUST_PROXY: z.string().default('false'),
  LIVE_CLASS_JOIN_MINUTES: z.coerce.number().int().min(0).max(120).default(15),
  LIVEKIT_URL: z.string().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),
  VIDEO_DIR: z.string().optional(),
  VIDEO_MAX_MB: z.coerce.number().int().min(1).max(10240).default(2048),
  PASSWORD_HASH_MEMORY_KIB: z.coerce
    .number()
    .int()
    .min(1024)
    .max(1048576)
    .default(PASSWORD_HASH_FLOOR.memoryCost),
  PASSWORD_HASH_TIME_COST: z.coerce
    .number()
    .int()
    .min(1)
    .max(10)
    .default(PASSWORD_HASH_FLOOR.timeCost),
  PASSWORD_HASH_PARALLELISM: z.coerce
    .number()
    .int()
    .min(1)
    .max(16)
    .default(PASSWORD_HASH_FLOOR.parallelism),
});

// Local placeholder credentials — not secrets, documented in `.env.example`.
// F-008's Docker Compose setup provisions a database matching these.
const DEV_DATABASE_URL = 'postgresql://lca_lms:lca_lms_dev@localhost:5432/lca_lms_dev';
const TEST_DATABASE_URL = 'postgresql://lca_lms:lca_lms_dev@localhost:5432/lca_lms_test';
// F-008's Compose Redis: loopback-only, no password.
const DEV_REDIS_URL = 'redis://localhost:6379';
// Relative to backend/; git-ignored.
const DEV_VIDEO_DIR = 'var/videos';

function validateRedisUrl(value: string, issues: string[]): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    issues.push('REDIS_URL: not a valid URL');
    return;
  }
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    issues.push(
      `REDIS_URL: unsupported protocol "${parsed.protocol}" (expected redis:// or rediss://)`,
    );
  }
}

/**
 * Why `value` can't be an allowed origin, or `null` if it can. An origin is
 * exactly what `new URL(value).origin` serializes to: scheme, host and a
 * non-default port — no path, query, wildcard or trailing slash.
 */
function originProblem(value: string, strict: boolean): string | null {
  // `new URL('https://*.example.com')` parses, so wildcards need their own check.
  if (value.includes('*')) return 'must not contain a wildcard';
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return 'is not a valid origin (expected scheme://host[:port])';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'must use http:// or https://';
  }
  if (parsed.origin !== value) {
    return 'must be a bare origin: scheme://host[:port], no path, wildcard or trailing slash';
  }
  if (strict && parsed.protocol !== 'https:') {
    return 'must use https:// outside development/test';
  }
  return null;
}

function parseTrustProxy(value: string, issues: string[]): AppConfig['trustProxy'] {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed === 'false') return false;
  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (hops >= 1 && hops <= 10) return hops;
    issues.push('TRUST_PROXY: hop count must be between 1 and 10');
    return false;
  }
  if (trimmed === 'true') {
    issues.push(
      'TRUST_PROXY: "true" trusts any client-supplied X-Forwarded-For; use a hop count or proxy addresses',
    );
    return false;
  }
  const entries = trimmed
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (entries.some((entry) => !/^[0-9a-fA-F:.]+(?:\/\d{1,3})?$/.test(entry))) {
    issues.push('TRUST_PROXY: expected false, a hop count, or comma-separated IPs/CIDRs');
    return false;
  }
  return entries;
}

/** All three `LIVEKIT_*` variables, or none. */
function parseLiveKit(
  env: { LIVEKIT_URL?: string; LIVEKIT_API_KEY?: string; LIVEKIT_API_SECRET?: string },
  strict: boolean,
  issues: string[],
): AppConfig['liveKit'] {
  const url = env.LIVEKIT_URL?.trim() ?? '';
  const apiKey = env.LIVEKIT_API_KEY?.trim() ?? '';
  const apiSecret = env.LIVEKIT_API_SECRET?.trim() ?? '';
  if (!url && !apiKey && !apiSecret) return null;
  if (!url || !apiKey || !apiSecret) {
    issues.push('LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET: set all three or none');
    return null;
  }
  if (!(strict ? /^wss:\/\/[^/?#\s]+$/ : /^wss?:\/\/[^/?#\s]+$/).test(url)) {
    issues.push(
      `LIVEKIT_URL: must be ${strict ? 'wss://' : 'ws:// or wss://'}host, without a path`,
    );
  }
  if (strict && apiSecret.length < 32) {
    issues.push('LIVEKIT_API_SECRET: must be at least 32 characters');
  }
  return { url, apiKey, apiSecret };
}

function validateDatabaseUrl(value: string, issues: string[]): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    issues.push('DATABASE_URL: not a valid URL');
    return;
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    issues.push(
      `DATABASE_URL: unsupported protocol "${parsed.protocol}" (expected postgres:// or postgresql://)`,
    );
  }
}

/**
 * Validates `env` against the schema and applies the profile-specific rules
 * that make development/test/staging/production genuinely distinct (§33):
 * staging and production get no database or CORS defaults — both must be
 * supplied explicitly, and the well-known local placeholder DB is rejected
 * even if a real value happens to match it.
 */
export function buildConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  const { NODE_ENV: nodeEnv, HOST: host, PORT: port, LOG_LEVEL: logLevel } = parsed.data;

  const isDevelopment = nodeEnv === 'development';
  const isTest = nodeEnv === 'test';
  const isStaging = nodeEnv === 'staging';
  const isProduction = nodeEnv === 'production';
  const strict = isStaging || isProduction;

  const issues: string[] = [];

  let databaseUrl = parsed.data.DATABASE_URL?.trim();
  if (!databaseUrl) {
    if (strict) {
      issues.push(`DATABASE_URL: required in ${nodeEnv}`);
    } else {
      databaseUrl = isTest ? TEST_DATABASE_URL : DEV_DATABASE_URL;
    }
  } else {
    validateDatabaseUrl(databaseUrl, issues);
    if (strict && (databaseUrl === DEV_DATABASE_URL || databaseUrl === TEST_DATABASE_URL)) {
      issues.push(`DATABASE_URL: the local development placeholder must not be used in ${nodeEnv}`);
    }
  }

  let redisUrl = parsed.data.REDIS_URL?.trim();
  if (!redisUrl) {
    if (strict) {
      issues.push(`REDIS_URL: required in ${nodeEnv}`);
    } else {
      redisUrl = DEV_REDIS_URL;
    }
  } else {
    validateRedisUrl(redisUrl, issues);
  }

  const videoDir = parsed.data.VIDEO_DIR?.trim() || DEV_VIDEO_DIR;
  if (strict && !isAbsolute(parsed.data.VIDEO_DIR?.trim() ?? '')) {
    issues.push(`VIDEO_DIR: an absolute path is required in ${nodeEnv}`);
  }

  const liveKit = parseLiveKit(parsed.data, strict, issues);

  const sessionCookieSecure = parsed.data.SESSION_COOKIE_SECURE === 'true';
  if (strict && !sessionCookieSecure) {
    issues.push(`SESSION_COOKIE_SECURE: must not be false in ${nodeEnv}`);
  }

  const trustProxy = parseTrustProxy(parsed.data.TRUST_PROXY, issues);

  if (strict && !env.CORS_ORIGIN?.trim()) {
    issues.push(
      `CORS_ORIGIN: required in ${nodeEnv} (no localhost default outside development/test)`,
    );
  }
  const corsOrigin = parsed.data.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  if (corsOrigin.length === 0) {
    issues.push('CORS_ORIGIN: must list at least one allowed origin');
  }
  // F-1302: this list is also the CSRF Origin allow-list, compared exactly
  // against the browser's `Origin` header — so each entry must be a bare
  // origin (no wildcard, path or trailing slash), and https outside dev/test.
  // Entries are named by position, not echoed (config errors never print values).
  corsOrigin.forEach((origin, index) => {
    const problem = originProblem(origin, strict);
    if (problem) issues.push(`CORS_ORIGIN: entry ${index + 1} ${problem}`);
  });

  const passwordHash: PasswordHashConfig = {
    memoryCost: parsed.data.PASSWORD_HASH_MEMORY_KIB,
    timeCost: parsed.data.PASSWORD_HASH_TIME_COST,
    parallelism: parsed.data.PASSWORD_HASH_PARALLELISM,
  };
  if (strict && passwordHash.memoryCost < PASSWORD_HASH_FLOOR.memoryCost) {
    issues.push(
      `PASSWORD_HASH_MEMORY_KIB: must be at least ${PASSWORD_HASH_FLOOR.memoryCost} in ${nodeEnv}`,
    );
  }
  if (strict && passwordHash.timeCost < PASSWORD_HASH_FLOOR.timeCost) {
    issues.push(
      `PASSWORD_HASH_TIME_COST: must be at least ${PASSWORD_HASH_FLOOR.timeCost} in ${nodeEnv}`,
    );
  }

  if (issues.length > 0) {
    throw new ConfigError(issues);
  }

  return {
    nodeEnv,
    isDevelopment,
    isTest,
    isStaging,
    isProduction,
    host,
    port,
    logLevel,
    corsOrigin,
    // Non-null: every path above either sets it or throws.
    databaseUrl: databaseUrl as string,
    redisUrl: redisUrl as string,
    passwordHash,
    sessionCookieSecure,
    trustProxy,
    liveClassJoinMinutes: parsed.data.LIVE_CLASS_JOIN_MINUTES,
    liveKit,
    videoDir,
    videoMaxMb: parsed.data.VIDEO_MAX_MB,
  };
}

function loadConfigOrExit(): AppConfig {
  try {
    return buildConfig(process.env);
  } catch (err) {
    const message =
      err instanceof ConfigError ? err.message : `Failed to load configuration: ${String(err)}`;
    console.error(message);
    process.exit(1);
  }
}

export const config = loadConfigOrExit();
