import assert from 'node:assert/strict';
import test from 'node:test';

import { buildConfig, ConfigError, PASSWORD_HASH_FLOOR } from './config.js';

function env(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return { ...overrides } as NodeJS.ProcessEnv;
}

test('defaults to the development profile with local placeholder values', () => {
  const config = buildConfig(env());
  assert.equal(config.nodeEnv, 'development');
  assert.equal(config.isDevelopment, true);
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.port, 3000);
  assert.equal(config.logLevel, 'info');
  assert.deepEqual(config.corsOrigin, ['http://localhost:5173']);
  assert.equal(config.databaseUrl, 'postgresql://lca_lms:lca_lms_dev@localhost:5432/lca_lms_dev');
});

test('test profile defaults to a separate local placeholder database', () => {
  const config = buildConfig(env({ NODE_ENV: 'test' }));
  assert.equal(config.isTest, true);
  assert.equal(config.databaseUrl, 'postgresql://lca_lms:lca_lms_dev@localhost:5432/lca_lms_test');
});

test('rejects an unknown NODE_ENV', () => {
  assert.throws(() => buildConfig(env({ NODE_ENV: 'qa' })), ConfigError);
});

test('coerces and validates PORT', () => {
  assert.equal(buildConfig(env({ PORT: '8080' })).port, 8080);
  assert.throws(() => buildConfig(env({ PORT: 'not-a-number' })), ConfigError);
  assert.throws(() => buildConfig(env({ PORT: '0' })), ConfigError);
  assert.throws(() => buildConfig(env({ PORT: '70000' })), ConfigError);
});

test('rejects an unknown LOG_LEVEL', () => {
  assert.throws(() => buildConfig(env({ LOG_LEVEL: 'verbose' })), ConfigError);
});

test('splits and trims CORS_ORIGIN into a list', () => {
  const config = buildConfig(env({ CORS_ORIGIN: 'https://a.example, https://b.example ,' }));
  assert.deepEqual(config.corsOrigin, ['https://a.example', 'https://b.example']);
});

test('CORS_ORIGIN entries must be bare origins (F-1302: also the CSRF allow-list)', () => {
  for (const bad of [
    '*',
    'https://*.example.com',
    'https://app.example/',
    'https://app.example/path',
    'app.example',
    'ftp://app.example',
  ]) {
    assert.throws(
      () => buildConfig(env({ CORS_ORIGIN: `https://ok.example,${bad}` })),
      (err: Error) => /CORS_ORIGIN: entry 2 /.test(err.message) && !err.message.includes(bad),
      bad,
    );
  }
  // http is fine for local development.
  assert.deepEqual(buildConfig(env({ CORS_ORIGIN: 'http://localhost:5173' })).corsOrigin, [
    'http://localhost:5173',
  ]);
});

for (const nodeEnv of ['staging', 'production']) {
  test(`${nodeEnv} requires an https CORS_ORIGIN`, () => {
    assert.throws(
      () => buildConfig(env({ NODE_ENV: nodeEnv, CORS_ORIGIN: 'http://app.example' })),
      /CORS_ORIGIN: entry 1 must use https:\/\//,
    );
  });

  test(`${nodeEnv} requires an explicit DATABASE_URL`, () => {
    assert.throws(
      () => buildConfig(env({ NODE_ENV: nodeEnv, CORS_ORIGIN: 'https://app.example' })),
      /DATABASE_URL: required in/,
    );
  });

  test(`${nodeEnv} rejects the local development placeholder DATABASE_URL`, () => {
    assert.throws(
      () =>
        buildConfig(
          env({
            NODE_ENV: nodeEnv,
            CORS_ORIGIN: 'https://app.example',
            DATABASE_URL: 'postgresql://lca_lms:lca_lms_dev@localhost:5432/lca_lms_dev',
          }),
        ),
      /local development placeholder/,
    );
  });

  test(`${nodeEnv} requires an explicit CORS_ORIGIN`, () => {
    assert.throws(
      () =>
        buildConfig(
          env({
            NODE_ENV: nodeEnv,
            DATABASE_URL: 'postgresql://real:pass@db.example.com:5432/lca_lms',
          }),
        ),
      /CORS_ORIGIN: required in/,
    );
  });

  test(`${nodeEnv} accepts a fully-specified config`, () => {
    const config = buildConfig(
      env({
        NODE_ENV: nodeEnv,
        DATABASE_URL: 'postgresql://real:pass@db.example.com:5432/lca_lms',
        CORS_ORIGIN: 'https://app.example',
        REDIS_URL: 'rediss://:secret@cache.example.com:6380',
        VIDEO_DIR: '/data/videos',
      }),
    );
    assert.equal(config.databaseUrl, 'postgresql://real:pass@db.example.com:5432/lca_lms');
    assert.deepEqual(config.corsOrigin, ['https://app.example']);
    assert.equal(config.redisUrl, 'rediss://:secret@cache.example.com:6380');
    assert.equal(config.sessionCookieSecure, true);
  });

  test(`${nodeEnv} requires an explicit REDIS_URL`, () => {
    assert.throws(
      () =>
        buildConfig(
          env({
            NODE_ENV: nodeEnv,
            DATABASE_URL: 'postgresql://real:pass@db.example.com:5432/lca_lms',
            CORS_ORIGIN: 'https://app.example',
          }),
        ),
      /REDIS_URL: required in/,
    );
  });

  test(`${nodeEnv} requires an absolute VIDEO_DIR`, () => {
    for (const VIDEO_DIR of [undefined, '', 'var/videos']) {
      assert.throws(
        () => buildConfig(env({ NODE_ENV: nodeEnv, VIDEO_DIR })),
        /VIDEO_DIR: an absolute path is required/,
      );
    }
  });

  test(`${nodeEnv} refuses SESSION_COOKIE_SECURE=false`, () => {
    assert.throws(
      () =>
        buildConfig(
          env({
            NODE_ENV: nodeEnv,
            DATABASE_URL: 'postgresql://real:pass@db.example.com:5432/lca_lms',
            CORS_ORIGIN: 'https://app.example',
            REDIS_URL: 'redis://cache.example.com:6379',
            SESSION_COOKIE_SECURE: 'false',
          }),
        ),
      /SESSION_COOKIE_SECURE: must not be false/,
    );
  });
}

test('Redis defaults to the local Compose instance and the session cookie to Secure', () => {
  const config = buildConfig(env());
  assert.equal(config.redisUrl, 'redis://localhost:6379');
  assert.equal(config.sessionCookieSecure, true);
});

test('development may turn SESSION_COOKIE_SECURE off', () => {
  assert.equal(buildConfig(env({ SESSION_COOKIE_SECURE: 'false' })).sessionCookieSecure, false);
});

test('rejects a REDIS_URL with an unsupported protocol', () => {
  assert.throws(
    () => buildConfig(env({ REDIS_URL: 'http://localhost:6379' })),
    /REDIS_URL: unsupported protocol/,
  );
});

test('rejects a malformed DATABASE_URL', () => {
  assert.throws(
    () => buildConfig(env({ DATABASE_URL: 'not-a-url' })),
    /DATABASE_URL: not a valid URL/,
  );
});

test('rejects a DATABASE_URL with an unsupported protocol', () => {
  assert.throws(
    () => buildConfig(env({ DATABASE_URL: 'mysql://user:pass@localhost:3306/db' })),
    /unsupported protocol/,
  );
});

test('accepts the postgres: scheme alias', () => {
  const url = 'postgres://user:pass@localhost:5432/lca_lms';
  assert.equal(buildConfig(env({ DATABASE_URL: url })).databaseUrl, url);
});

test('ConfigError aggregates every problem, not just the first', () => {
  try {
    buildConfig(env({ NODE_ENV: 'production' }));
    assert.fail('expected buildConfig to throw');
  } catch (err) {
    assert.ok(err instanceof ConfigError);
    assert.match(err.message, /DATABASE_URL: required in production/);
    assert.match(err.message, /CORS_ORIGIN: required in production/);
  }
});

test('ConfigError never includes the raw value of an invalid variable', () => {
  // Wrong protocol (mysql, not postgres) — must fail, and the credentials in
  // the URL must never appear in the resulting error message.
  const url = 'mysql://admin:sup3r-secret-pw@prod-db.internal:3306/lca_lms_bad';
  try {
    buildConfig(env({ DATABASE_URL: url }));
    assert.fail('expected buildConfig to throw');
  } catch (err) {
    assert.ok(err instanceof ConfigError);
    assert.doesNotMatch(err.message, /sup3r-secret-pw/);
  }
});

test('password hashing defaults to the OWASP argon2id floor', () => {
  assert.deepEqual(buildConfig(env()).passwordHash, PASSWORD_HASH_FLOOR);
});

test('password hashing costs are configurable and range-checked', () => {
  const config = buildConfig(
    env({
      PASSWORD_HASH_MEMORY_KIB: '65536',
      PASSWORD_HASH_TIME_COST: '3',
      PASSWORD_HASH_PARALLELISM: '2',
    }),
  );
  assert.deepEqual(config.passwordHash, { memoryCost: 65536, timeCost: 3, parallelism: 2 });
  assert.throws(() => buildConfig(env({ PASSWORD_HASH_MEMORY_KIB: '512' })), ConfigError);
  assert.throws(() => buildConfig(env({ PASSWORD_HASH_TIME_COST: '0' })), ConfigError);
  assert.throws(() => buildConfig(env({ PASSWORD_HASH_PARALLELISM: 'lots' })), ConfigError);
});

test('development may lower hashing costs below the floor', () => {
  const config = buildConfig(
    env({ PASSWORD_HASH_MEMORY_KIB: '4096', PASSWORD_HASH_TIME_COST: '1' }),
  );
  assert.equal(config.passwordHash.memoryCost, 4096);
});

for (const nodeEnv of ['staging', 'production']) {
  test(`${nodeEnv} refuses hashing costs below the OWASP floor`, () => {
    assert.throws(
      () =>
        buildConfig(
          env({
            NODE_ENV: nodeEnv,
            DATABASE_URL: 'postgresql://app:secret@db.internal:5432/lca_lms',
            CORS_ORIGIN: 'https://app.example',
            PASSWORD_HASH_MEMORY_KIB: '4096',
            PASSWORD_HASH_TIME_COST: '1',
          }),
        ),
      /PASSWORD_HASH_MEMORY_KIB: must be at least[\s\S]*PASSWORD_HASH_TIME_COST: must be at least/,
    );
  });
}

test('TRUST_PROXY defaults to off and accepts a hop count or proxy addresses', () => {
  assert.equal(buildConfig(env()).trustProxy, false);
  assert.equal(buildConfig(env({ TRUST_PROXY: '1' })).trustProxy, 1);
  assert.deepEqual(buildConfig(env({ TRUST_PROXY: '10.0.0.0/8, 127.0.0.1' })).trustProxy, [
    '10.0.0.0/8',
    '127.0.0.1',
  ]);
});

test('TRUST_PROXY refuses "true" and malformed values', () => {
  assert.throws(() => buildConfig(env({ TRUST_PROXY: 'true' })), /TRUST_PROXY: "true" trusts/);
  assert.throws(() => buildConfig(env({ TRUST_PROXY: 'proxy.example' })), /TRUST_PROXY: expected/);
  assert.throws(() => buildConfig(env({ TRUST_PROXY: '0' })), /TRUST_PROXY: hop count/);
});

test('LIVEKIT_* must be set together, and safely in production', () => {
  const all = {
    LIVEKIT_URL: 'ws://localhost:7880',
    LIVEKIT_API_KEY: 'devkey',
    LIVEKIT_API_SECRET: 'secret',
  };
  assert.equal(buildConfig(env({})).liveKit, null);
  assert.deepEqual(buildConfig(env(all)).liveKit, {
    url: 'ws://localhost:7880',
    apiKey: 'devkey',
    apiSecret: 'secret',
  });
  assert.throws(
    () => buildConfig(env({ ...all, LIVEKIT_API_SECRET: '' })),
    /set all three or none/,
  );
  assert.throws(
    () => buildConfig(env({ ...all, LIVEKIT_URL: 'https://x.example' })),
    /LIVEKIT_URL/,
  );
  assert.throws(
    () => buildConfig(env({ ...all, NODE_ENV: 'production' })),
    (err: Error) =>
      /LIVEKIT_URL: must be wss/.test(err.message) &&
      /LIVEKIT_API_SECRET: must be at least 32/.test(err.message),
  );
});

test('LIVE_CLASS_JOIN_MINUTES defaults to 15 and accepts 0 to 120', () => {
  assert.equal(buildConfig(env({})).liveClassJoinMinutes, 15);
  assert.equal(buildConfig(env({ LIVE_CLASS_JOIN_MINUTES: '0' })).liveClassJoinMinutes, 0);
  for (const bad of ['-1', '121', 'soon', '1.5']) {
    assert.throws(
      () => buildConfig(env({ LIVE_CLASS_JOIN_MINUTES: bad })),
      /LIVE_CLASS_JOIN_MINUTES/,
    );
  }
});
