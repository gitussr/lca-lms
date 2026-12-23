# backend/src/test/

Shared test harness (F-006): one runner for unit + integration tests, a
disposable-database-per-file helper, and a fake-authenticated-user helper for
role-gated routes. Domain fixture seeders land alongside the schema they seed
(`seed.ts`) — `seedUser()` with F-101; course/enrollment seeders are still
deferred — see "What's deferred" below.

## Running tests

```bash
npm test              # unit + integration, from backend/
npm run test:coverage # same, with a coverage report (no gate — see below)
```

`src/test/setup.ts` runs first (via `node --import`) and forces
`NODE_ENV=test`. Every `*.test.ts` under `src/` runs in one pass — unit tests
alongside integration tests. Integration tests self-skip (not fail) when no
Postgres server is reachable, so `npm test` stays green on a machine without
one running; F-008 automates a local one via Docker Compose. CI (F-009) sets
`REQUIRE_TEST_DATABASE=true`, which turns that skip into a hard failure — a
pipeline whose database is missing must not go green with every integration
test skipped.

## Database harness (`db.ts`)

```ts
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../test/db.js';

const reachable = await isServerReachable();
test(
  '...',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase(); // uniquely named, already migrated up
    t.after(() => db.drop()); // closes the pool, drops the database

    // ...use db.pool for queries...
    await db.reset(); // truncates every application table between tests (fast — no re-migrate)
  },
);
```

One disposable database per test _file_ (not per `test()` — creating and
migrating a database is comparatively slow), reset with `.reset()` between
individual tests within a file. See `db/pool.integration.test.ts` and
`test/db.integration.test.ts` for complete examples — the latter proves
`.reset()` actually truncates data, using a throwaway table it creates itself
(there are no real application tables to exercise it against yet).

## Fake-authenticated-user helper (`auth.ts`)

```ts
import { actAs, fakeAuthenticatedUser } from '../test/auth.js';

const app = await buildApp();
actAs(app, fakeAuthenticatedUser('teacher')); // or actAs(app, null) for "unauthenticated"
const res = await app.inject({ method: 'GET', url: '/api/v1/teacher/...' });
```

There's no session store or `users` table yet (F-105/F-101), so this doesn't
authenticate against real data — it sets `request.user` directly, the same
field F-105's session middleware will populate from a real session lookup.
That's enough to test role-gated routes (F-106+) today; nothing here needs to
change once F-105 lands, since only the _production_ path (real session →
real user) gets built then. `fakeAuthenticatedUser()` ids are obviously fake
(`00000000-0000-4000-a000-…`), never real identifiers.

## Domain seeders (`seed.ts`)

```ts
import { seedUser } from '../test/seed.js';

const { user, profileId } = await seedUser(db.pool); // active student + student_profile
await seedUser(db.pool, { role: 'teacher', status: 'inactive' });
await seedUser(db.pool, { role: 'admin' }); // admins have no profile → profileId null
await seedUser(db.pool, { status: 'pending' }); // password_hash defaults to null
await seedUser(db.pool, { password: 'a real passphrase' }); // real argon2id hash (for login tests)
```

`seedUser()` inserts the user and its role profile in one transaction, with a
unique `@example.test` email by default. Unless you pass `password`, the stored
hash is the placeholder `FAKE_PASSWORD_HASH`, which is not a valid hash in any
scheme and can never verify. Skipping the real argon2id work keeps fixtures fast.

## Authorization matrix (F-1304)

`authorization-matrix.integration.test.ts` tries every route as six callers: `anonymous`,
`student`, `otherStudent`, `teacher`, `otherTeacher` and `admin`. `student` is enrolled in
`world.courseId` and `teacher` is assigned to it. The two "others" have the same roles but only
a claim on `world.other`: they stand for someone changing an id in the URL.

**Adding an endpoint.** The suite fails until a new route is in `MATRIX`:

```ts
'PATCH /courses/:courseId/subjects/:subjectId': {
  expect: access.courseEditors(), // who gets in, and the success status (default 200)
  request: (w) => ({
    params: { courseId: w.courseId, subjectId: w.subjectId },
    payload: { title: 'Renamed' }, // must be valid, or callers get a 400 instead of a refusal
  }),
},
```

1. Pick the rule from `access` in `authorization-matrix.ts`. Decide it from the backlog, not from
   what the route returns. For a one-off, spread one: `{ ...access.signedIn(), admin: 403 }`.
2. Point `request` at `w`'s own rows (`w.courseId`, `w.users.student.id`), never at `w.other`.
3. A new kind of thing (a video, a batch)? Seed one in both course trees in `createWorld`, add its
   id to `CourseTree` under the name the URL uses, and add it to `protectedIds`.

Each entry then also gets, for free: a refused call writes nothing; a refusal is the same for a
real id and a made-up one; an "other" caller is never sent `student`'s or `teacher`'s ids; and,
with two or more ids in the URL, your own parent never opens someone else's child.

The matrix covers who may call a route. States of the data (suspended enrollment, draft course,
archived account) belong in the module's own tests.

## What's deferred

The backlog's acceptance criteria for F-006 also call for helpers that "seed
a user/course/enrollment." Those tables don't exist yet — the day-by-day
build sequence puts F-006 before Phase B (Identity & Access, M1) starts at
F-101. Building seed helpers against a schema that doesn't exist would be
speculative code with nothing to verify it against, so this is intentionally
left for the features that introduce each table: `seedUser()` landed with
F-101; `seedCourse()` follows the course model and `seedEnrollment()` the
enrollment model.

## Coverage

`npm run test:coverage` uses Node's built-in `--experimental-test-coverage`
(test files themselves excluded from the report). No hard gate yet, per the
F-006 acceptance criteria — target is **70% line coverage** for `src/shared/*`
and `src/db/*` (the parts with real logic to break); route-plugin stubs and
generated coverage of test-only helper files aren't held to that bar. Revisit
once F-009 wires this into CI.
