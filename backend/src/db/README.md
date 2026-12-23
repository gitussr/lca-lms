# backend/src/db/

Database foundation (F-003): connection pool + migration conventions.

## Schema so far

| Table              | Feature | Notes                                                                                                                                                                                                                                                                          |
| ------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `users`            | F-101   | One row per person, exactly one `role` (`admin`/`teacher`/`student`), `status` (`pending` default/`active`/`inactive`), soft delete. Email unique case-insensitively via `lower(email)` index — including soft-deleted rows. `password_hash` nullable only while not `active`. |
| `student_profiles` | F-101   | 1:1 with a `student` user. Composite FK `(user_id, role) → users (id, role)` makes a mismatched role impossible and blocks role changes while the profile exists.                                                                                                              |
| `teacher_profiles` | F-101   | Same shape, for `teacher` users.                                                                                                                                                                                                                                               |
| `courses`          | F-301   | `draft`/`published`/`archived`; unique slug, archived ones included. Archived through `status` + `archived_at`, never deleted.                                                                                                                                                 |
| `course_teacher`   | F-302   | Teachers assigned to a course (D3), at most one `is_primary`. Keyed by `(course_id, teacher_id)`; composite FK admits only `teacher` users. No soft delete: the row _is_ the permission, so unassigning deletes it.                                                            |

`role`/`status` are check-constrained `text`, not Postgres enums (adding a value
later is a plain constraint swap). Profiles have no `deleted_at` — they follow
their user's lifecycle. Serialize users only through
`modules/users/users.model.ts` `toPublicUser()`, which never emits `password_hash`.

## Connecting

`getPool()` (`pool.ts`) returns a process-wide singleton `pg.Pool` built from
`config.databaseUrl` (`shared/config.ts`). Import it wherever a query is needed
rather than constructing a new `Pool`:

```ts
import { getPool } from '../../db/pool.js';

const { rows } = await getPool().query('SELECT 1');
```

`closePool()` ends the pool; called from `server.ts` during graceful shutdown.

`DATABASE_URL` is read from the environment. If unset, development/test fall
back to the local placeholder credentials below (not secrets); production has
no default and refuses to boot without an explicit value.

## Migrations

Tool: [`node-pg-migrate`](https://salsita.github.io/node-pg-migrate/) (peer of
`pg`, already a project dependency). Migration files live in `backend/migrations/`,
written in TypeScript, and are tracked in a `schema_migrations` table (not the
tool's default `pgmigrations`, to keep the table name self-explanatory).

```bash
# from backend/
npm run db:migrate:create <name>   # scaffold a new migration
npm run db:migrate:up              # apply pending migrations
npm run db:migrate:down            # roll back the most recent migration
```

`up`/`down` run through `src/db/migrate.ts`, which resolves the database the
same way the app does: `DATABASE_URL` from the environment or `backend/.env`,
else the local placeholder that `infra/docker-compose.yml` provisions
(`npm run services:up` from the repo root). `create` needs no database.

## Conventions

Every core table follows these rules unless a migration documents why not:

- **Primary key:** `id uuid primary key default gen_random_uuid()`.
  `gen_random_uuid()` is built into Postgres 13+ core — no extension needed.
- **Naming:** snake_case for tables and columns.
- **Timestamps:** `created_at timestamptz not null default now()`,
  `updated_at timestamptz not null default now()`, both kept in sync by a
  `BEFORE UPDATE` trigger calling the shared `set_updated_at()` function
  (created in the baseline migration):

  ```sql
  CREATE TRIGGER <table>_set_updated_at
    BEFORE UPDATE ON <table>
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();
  ```

- **Soft delete:** `deleted_at timestamptz` (nullable) on every core academic
  entity per architecture decision D7 — rows are archived, not `DELETE`d.
  `audit_events` is the one append-only exception (no `deleted_at`).
- **Integrity in the database:** foreign keys, `UNIQUE`, and `NOT NULL`
  constraints enforce invariants the application must not be trusted to
  enforce alone (Master Prompt §18).

## Test harness

`pool.integration.test.ts` proves the pool + migration runner work end-to-end:
it creates a uniquely-named, disposable database on the target Postgres
_server_, runs the migrations up, asserts `schema_migrations` and
`set_updated_at()` exist, rolls all the way back down, then drops the
database. It self-skips (with a logged reason) when no server is reachable at
`DATABASE_URL`, so `npm test` stays green on a machine without Postgres
running. F-006 builds the full per-test reset harness (truncate-between-tests,
seeded fixtures, authenticated request helpers) on top of this.

`pool.test.ts` covers the `getPool()`/`closePool()` singleton lifecycle
directly — `pg.Pool` doesn't connect until the first query, so this needs no
database at all.

## Production hardening (not yet built)

- **Least-privilege DB user:** the app should connect as a role that can only
  read/write application tables — not run `CREATE`/`DROP DATABASE` or own the
  schema. Migrations should run as a separate, more-privileged role. Deferred
  until a hosting/ops decision exists to configure it against; noted here as
  the target so it isn't forgotten.
