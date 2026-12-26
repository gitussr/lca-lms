# LCA LMS — MVP Feature Backlog and User Stories

**Version:** 1.1
**Date:** 2026-09-03
**Status:** Architecture decisions D1–D9 locked; backlog ready for Milestone 0
**Companion document:** `LCA LMS — Master Project Prompt v1.0.md`

---

## 0. How to Use This Document

This is the **feature backlog** for the LCA LMS MVP. It translates the product vision and
invariants from the Master Project Prompt into discrete, buildable increments.

- Each item is sized to be delivered as **one meaningful feature** (roughly one development
  day, per §22 of the Master Prompt).
- Items are grouped into **epics** and assigned a **priority** (P0 / P1 / P2) and a
  **milestone** (M0 / M1 / M2 / Post-MVP).
- Build order is defined in **§8 Suggested Build Sequence**. Do not pull P1/P2 work forward
  without a scope decision (§27 of the Master Prompt).
- Every feature, when picked up, must be expanded into the full **Daily Development Format**
  (§25 of the Master Prompt) before implementation. The user stories and acceptance criteria
  here are the starting point, not the complete spec.

### Priority definitions

| Priority | Meaning |
|----------|---------|
| **P0 — Critical** | Required for the MVP to prove a real learning workflow. Launch blocker. |
| **P1 — Important** | Completes the MVP experience. Built immediately after P0 is stable. |
| **P2 — Future** | Explicitly out of MVP. Listed only to protect architecture decisions. |

### Milestones

| Milestone | Theme | Contains |
|-----------|-------|----------|
| **M0** | Platform foundation | Repo, backend/frontend skeletons, DB, config, logging, tests, CI |
| **M1** | MVP core (P0) | Auth, roles, user management, courses, enrollment, syllabus, student viewing, dashboards |
| **M2** | MVP complete (P1) | Recorded video, live classes, progress tracking, resources, audit logging |
| **Post-MVP** | P2 | Everything in §7 |

### Estimate scale

`S` ≈ half a day · `M` ≈ one day · `L` ≈ two+ days (candidate for splitting).

---

## 1. Architecture Decisions (D1–D9) — RESOLVED

**Status:** Resolved 2026-09-03 with recommended defaults. These are now binding for the MVP.
Any change requires the §36 impact review (stop, explain, decide) before implementation.

Affected features carry the decision in their own acceptance criteria.

---

### D1 — Account creation model → **No public self-registration**

**Decision:** All accounts are provisioned by an admin. There is no public sign-up endpoint
in the MVP. A newly created user is `pending` and becomes usable via a one-time,
time-limited set-password link (F-109); the admin can also set an initial password directly.

**Rationale:** LCA already knows who its students and teachers are (they are admitted /
hired, not walk-ups). Removing self-registration eliminates a whole class of abuse
(fake accounts, enumeration, spam, unverified email) and keeps the enrollment model clean —
every user exists because LCA put them there. Self-service "forgot password" stays P1
(`F-1101`), pending an email-provider decision.

**Affects:** F-101, F-109, F-110, F-201, F-202. No `POST /auth/register` route exists.

---

### D2 — Session strategy → **Server-side sessions, httpOnly cookie**

**Decision:** On login the server creates a session record and returns an opaque session ID
in a cookie that is `HttpOnly`, `Secure`, `SameSite=Lax`. Session state (user id, issued-at,
last-seen, expiry) lives in **Redis** (already required by §15; Postgres is the fallback if
Redis is deferred). Idle timeout **12h**, absolute lifetime **7d**, sliding renewal on
activity. Logout and deactivation delete the session server-side.

**Rationale:** Invariant 2 requires that being logged in is not a permanent grant — a
deactivated user, a suspended enrollment, or an explicit logout must take effect
immediately. Server-side sessions are revocable by definition; stateless JWTs are not
without extra denylist machinery that reintroduces the state we were trying to avoid.
Opaque IDs also leak nothing if inspected. The cost (a Redis lookup per request) is
negligible at MVP scale and gives us free session observability (§32).

**Affects:** F-103, F-104, F-105, F-110, F-1302. No JWT, no `Authorization: Bearer` for
first-party web clients. (A separate token scheme for future mobile/API clients is a P2
decision, not foreclosed.)

---

### D3 — Teachers per course → **Many-to-many, one primary shown in MVP UI**

**Decision:** A `course_teacher` join table links courses and teachers (many-to-many). One
row per course is flagged `is_primary`. The MVP admin UI lets you set a single primary
teacher; the data model already supports co-teachers without a migration later.

**Rationale:** Real courses acquire a second teacher, a substitute, or a TA sooner than
expected, and changing a `courses.teacher_id` column into a join table after there is data
is exactly the kind of avoidable migration §30 warns against. The join table costs nothing
now. Keeping the UI single-teacher keeps M1 simple (§43: simplicity over extra features)
while the schema stays future-proof. **Teacher content permissions are derived solely from
rows in this table** (invariant 4, §5.2).

**Affects:** F-302, F-503, F-601–F-603, F-801, F-1004.

---

### D4 — Batches in the MVP → **Deferred to M2 (P1)**

**Decision:** Enrollment links a student directly to a course (`enrollments` table, no batch
FK) for M1. The `Batch` entity and batch-driven enrollment arrive in M2 (F-401, F-402) as
an optional cohort grouping layered on top of enrollment — never a replacement for it.

**Rationale:** The MVP goal (§4) is to prove a real learning workflow: login → course →
syllabus → lesson → progress. Batches are an administrative convenience for managing
cohorts, not a prerequisite for that workflow. Adding them to M1 would mean a second access
path to reason about (student↔batch↔course) while we are still hardening the first. When
batches land, `enrollment` remains the single authoritative access grant (invariant 3);
batch membership merely creates/updates enrollment rows.

**Affects:** Epic 4 stays in M2. F-501 has no `batch_id`. `enrollments` gets a nullable
`batch_id` in the F-401 migration, not before.

---

### D5 — Video storage & delivery → **Private object storage + short-lived signed URLs, no transcoding**

**Decision:** Uploaded videos go to a **private** object-storage bucket (no public ACL, no
CDN in MVP). Playback is authorized per request: `GET /me/lessons/:id/video` re-runs the
full §13 authorization chain and, on success, returns a signed URL valid for **~10 minutes**,
scoped to that one object. No FFmpeg, no transcoding, no multiple resolutions in the MVP —
the original file is served as-is. Upload validation is by **content inspection** (magic
bytes), not extension or client MIME (§20).

**Rationale:** §9 is explicit: no permanent public video URLs; access must be controlled and
temporary. Signed URLs give us that with zero custom infrastructure. §9 also says *do not
build complex video infrastructure before the MVP requires it* — so transcoding and ABR are
P2 (§10 only requires that we not architecturally preclude them, and per-lesson `lesson_videos`
rows with a `status` column leave room for a future "renditions" table). The 10-minute
lifetime bounds link-sharing without breaking normal viewing.

**Amended 2026-12-26 (F-702, F-703):** for the single-server pilot the private storage is a folder
on the server, and the API streams each video after checking access, instead of a bucket with
signed URLs. It needs no extra account or cost, and access ends with the enrollment rather than
when a link expires. The price is the server's own disk and bandwidth. Only the `VideoStore`
class knows where files are, so a bucket can replace the folder when the pilot outgrows it.

**Affects:** Epic 7 (F-701–F-704), F-901/F-902 (same model for resource files). CDN and
adaptive streaming remain P2 (§7).

---

### D6 — Live-class delivery → **In the LMS, with LiveKit** (was: external provider, store link only)

**Changed 2026-12-26 by the owner:** live classes are held inside LCA LMS (F-804). The call screen,
access and roles are ours; the media server is LiveKit (Apache-2.0, WebRTC), self-hosted or LiveKit
Cloud by configuration only. Writing our own media server was not considered: it would add a large
risk and nothing a student would notice. A link to an outside service stays as an option, and is the
only one where no media server is configured. The price is a media server with a public address and
the bandwidth to send the class to every student. The original decision follows.

**Decision:** The LMS stores schedule metadata and a `meeting_url` for each live class. The
actual meeting runs on an external service (Zoom / Google Meet / Jitsi — provider choice is
operational, not architectural). No WebRTC, no SFU, no media handling in the LMS. The join
link is revealed to students only within a configurable window around the start time (F-803).

**Rationale:** §11 is explicit: for the MVP, do not build a custom video-conferencing
platform; a native WebRTC classroom is a future feature (§7, §29). Storing a link is a
one-column feature that fully satisfies the MVP user flow (§39). Time-windowing the link
exposure limits leakage of a URL that often has no auth of its own.

**Affects:** Epic 8 (F-801–F-803). `live_classes.meeting_url` is a plain column; encrypting
it at rest is a nice-to-have, not a blocker.

---

### D7 — Deletion strategy → **Soft delete / archive for core entities**

**Decision:** `User`, `Course`, `Subject`, `Chapter`, `Lesson`, `Enrollment`, `LiveClass`,
`LessonVideo`, `LessonResource` all use a nullable `deleted_at` (or an `archived` status
where a user-facing "archived" state is meaningful, e.g. Course). Application queries filter
out soft-deleted rows by default via a shared helper. **Hard delete is allowed only** for
rows that are drafts, never referenced by another table, and being removed by their creator
before publication (e.g. a mistyped draft lesson with no progress, no video).
`audit_events` (F-1201) is append-only — never updated or deleted through the app.

**Rationale:** Invariant 9 — deleting content must not casually destroy historical
information. A student's progress, an enrollment record, or a completed course are academic
history LCA may need to produce months later (transcripts, disputes, audits). Soft delete
also makes "oops, restore that" a one-line update instead of a backup recovery. The narrow
hard-delete carve-out keeps the drafts table from filling with genuine mistakes.

**Affects:** Every migration in M1/M2 adds `deleted_at`; the F-003 baseline provides the
query helper and the `updated_at` trigger.

---

### D8 — Tenancy → **Single tenant**

**Decision:** One deployment serves one institution (LCA). No `organization_id` /
`tenant_id` columns, no row-level tenant scoping. The modular-monolith boundaries (§16) are
kept clean so a tenant dimension *could* be added later, but nothing is built for it now.

**Rationale:** §30 / §43 — do not sacrifice present simplicity for scale that may never
come. Multi-tenancy touches every table, every query, and every authorization check; adding
it speculatively would slow every M1 feature for a requirement that does not exist. If LCA
ever franchises, that is a deliberate, funded architecture project (§36), not an MVP column.

**Affects:** Data model globally. Authorization logic assumes a single tenant.

---

### D9 — API surface → **Versioned REST under `/api/v1`**

**Decision:** All HTTP endpoints are namespaced `/api/v1/...`. REST resource naming (§17).
Route groups by audience: `/api/v1/auth/*`, `/api/v1/me/*` (caller-scoped),
`/api/v1/admin/*` (role admin), `/api/v1/teacher/*` (role teacher). A breaking change ships
as `/api/v2` alongside v1, not as a silent modification of v1.

**Rationale:** §17 calls for a versioning strategy "when necessary" — committing to the
prefix on day one costs one line of routing and removes the future migration where every
client URL changes. The audience-based grouping makes the authorization intent of a route
legible from its path and pairs naturally with the F-106 role guards.

**Affects:** F-002 and every endpoint thereafter.

---

## 2. Epic Map

| Epic | Name | Priority | Milestone |
|------|------|----------|-----------|
| 0 | Project & Platform Foundation | P0 | M0 |
| 1 | Identity & Access (Authentication) | P0 | M1 |
| 2 | User Management | P0 | M1 |
| 3 | Course Management | P0 | M1 |
| 4 | Batches | P1 | M2 |
| 5 | Enrollment | P0 | M1 |
| 6 | Syllabus (Subject / Chapter / Lesson) | P0 | M1 |
| 7 | Recorded Video | P1 | M2 |
| 8 | Live Classes | P1 | M2 |
| 9 | Learning Resources | P1 | M2 |
| 10 | Progress Tracking | P1 | M2 |
| 11 | Dashboards | P0 / P1 | M1 / M2 |
| 12 | Audit Logging | P1 | M2 |
| 13 | API & Platform Hardening | P0 | M1 (ongoing) |

---

## 3. Cross-Cutting Requirements (apply to every feature)

Derived from Master Prompt §13, §14, §17, §19, §21, §24. These are part of the **acceptance
criteria of every P0/P1 feature** and are not tracked as separate backlog items except where
a dedicated build task is needed (Epic 13).

- **AuthN:** every non-public endpoint requires an authenticated, active user.
- **AuthZ:** every endpoint performs an explicit permission check (role + ownership +
  enrollment where relevant). Never infer permission from knowledge of an ID (§13).
- **Input validation:** all request bodies, params, and query strings validated against a
  schema; reject unknown fields.
- **Object-level authorization:** for every `GET /resource/:id`, `PATCH`, `DELETE`, verify
  the caller may act on *that specific row*, not just the resource type (IDOR protection).
- **Consistent errors:** typed error responses, correct HTTP status codes, no stack traces
  or internal identifiers leaked to clients (§19 Q10, §32).
- **Frontend is not security:** hiding a control in the UI never substitutes for a backend
  check (invariant 7).
- **Tests:** happy path + at least one authorization-failure test + one validation-failure
  test per endpoint (§21, §24).
- **Audit:** mutating admin/teacher actions emit an audit event once Epic 12 exists; until
  then, log them as structured logs.
- **Soft delete:** destructive actions on core academic entities archive rather than delete
  (invariant 9, D7).
- **Migrations:** every schema change ships as a reversible migration (§18).

---

## 4. Milestone 0 — Platform Foundation (P0)

Goal: a running, testable, deployable skeleton with no business features. Maps to §44 of the
Master Prompt.

### F-001 — Repository & project setup  ·  ✅ DONE (2026-09-03)
- **Priority:** P0 · **Milestone:** M0 · **Estimate:** S · **Depends on:** —
- **User story:** As a developer, I want a version-controlled monorepo with agreed structure,
  linting, and formatting, so that all future work has a consistent home.
- **Acceptance criteria:**
  - [x] Git repository initialized (`main`); branch/PR rules and pending GitHub branch protection documented in `CONTRIBUTING.md`.
  - [x] Repo layout created: `backend/`, `frontend/`, `docs/`, `infra/` (each with a placeholder README pointing to its scaffolding feature).
  - [x] `.gitignore`, `.gitattributes` (LF), `.editorconfig`, `.nvmrc` (22); Prettier (`.prettierrc.json` / `.prettierignore`) and ESLint 9 flat config with `typescript-eslint` (`eslint.config.mjs`); root `package.json` scripts `format` / `format:check` / `lint` / `lint:fix`.
  - [x] `README.md` with layout, prerequisites, setup steps, and a Milestone 0 status table; planning docs moved to `docs/`.
  - [x] Conventional Commits documented in `CONTRIBUTING.md` (types, scopes, examples) alongside the §24 Definition of Done checklist.
- **Security:** `.gitignore` excludes `.env` / `.env.*` (keeps `.env.example`), `*.pem` / `*.key` / `*.p12` / `*.pfx`, `secrets/`, `node_modules/`, and build output; verified `git check-ignore` matches `.env` and `node_modules`.
- **Verification:** `npm install` clean (0 vulnerabilities); `npm run format:check` and `npm run lint` both pass on a clean tree.
- **Commits:** `docs: add master project prompt and MVP feature backlog` (7e256b1), `chore: F-001 repository and project setup`.

### F-002 — Backend application skeleton  ·  ✅ DONE (2026-09-03)
- **Priority:** P0 · **Milestone:** M0 · **Estimate:** M · **Depends on:** F-001
- **User story:** As a developer, I want a Fastify + TypeScript service that boots, exposes a
  health endpoint, and has a modular folder structure, so that features can be added as
  isolated modules.
- **Acceptance criteria:**
  - [x] Fastify 5 + TypeScript (ESM, NodeNext, strict) `@lca-lms/backend` workspace: `npm run build`, `npm start`, `npm run dev:backend` (tsx watch), `npm run typecheck` all work.
  - [x] All 12 module folders created under `src/modules/` per §16 (`auth users students teachers courses batches enrollment syllabus lessons videos live-classes progress`), plus `health/`.
  - [x] Each module exports a `FastifyPluginAsync` route-registration function; `src/app.ts` `buildApp()` registers every one at the `/api/v1` prefix. Non-health modules register no endpoints yet.
  - [x] `GET /api/v1/health` → `{ status, service: "lca-lms-api", version, uptimeSeconds, timestamp }` (version read from `package.json` at runtime).
  - [x] Global error handler + not-found handler emit `{ error: { code, message, details? }, requestId }`; Fastify validation errors → `VALIDATION_ERROR` with field paths; 5xx → generic `INTERNAL`, full error logged server-side only. `AppError` hierarchy in `src/shared/errors.ts`.
  - [x] Request context: `x-request-id` accepted from the request header or generated (UUID), attached as `request.id`, echoed on every response; `request.user` decorated to `null` (typed `AuthenticatedUser | null`, populated in F-105).
- **Security:** `@fastify/helmet` (CSP, HSTS, nosniff, frame-deny, etc. — verified on live responses); `@fastify/cors` locked to `CORS_ORIGIN` allow-list with `credentials: true`; 1 MiB body limit; Fastify sends no `x-powered-by`; error responses carry no stack traces or internal identifiers.
- **Verification:** `npm run typecheck` clean; `npm test` 3/3 pass (health 200 + shape, unknown route 404 shape, inbound `x-request-id` honoured); `npm run build` emits `dist/`; live `curl` of `npm start` confirms health 200, helmet headers, and the 404 error shape.
- **Known limitation:** SIGINT/SIGTERM graceful-shutdown hook does not fire reliably on native Windows (Node platform quirk); works in the Linux container used from F-008.
- **Commit:** `feat(api): F-002 backend application skeleton`.

### F-003 — Database foundation
- **Priority:** P0 · **Milestone:** M0 · **Estimate:** M · **Depends on:** F-002
- **User story:** As a developer, I want PostgreSQL wired in with a migration tool and a
  connection pool, so that schema evolves safely and reproducibly.
- **Acceptance criteria:**
  - [x] Postgres connection pool configured from env; fails fast on bad config.
  - [x] Migration tool chosen and documented; `migrate up` / `migrate down` work.
  - [x] Baseline migration creates a `schema_migrations` record and a shared `updated_at` trigger helper.
  - [x] Conventions documented: UUID primary keys, `created_at`/`updated_at`/`deleted_at`, snake_case columns.
  - [x] Integration test harness spins up a disposable test database.
- **Security:** DB credentials only from env (§33); least-privilege DB user documented as a target.
- **Status:** DONE 2026-09-05. `pg` + `node-pg-migrate` (TS migrations, `schema_migrations`
  table). Pool: `backend/src/db/pool.ts`. Baseline migration + conventions:
  `backend/migrations/`, `backend/src/db/README.md`. Tests: `pool.test.ts` (singleton
  lifecycle, no DB needed) + `pool.integration.test.ts` (creates a disposable DB, migrates
  up/down, drops it — self-skips with a logged reason when no Postgres server is reachable;
  not run against a live database in this session since none was available). No local
  Postgres automation yet — that is F-008.

### F-004 — Configuration & environment system
- **Priority:** P0 · **Milestone:** M0 · **Estimate:** S · **Depends on:** F-002
- **User story:** As a developer, I want typed, validated configuration loaded from the
  environment, so that misconfiguration is caught at startup and secrets never enter source.
- **Acceptance criteria:**
  - [x] Central config module validates all required env vars against a schema at boot.
  - [x] `.env.example` lists every variable with a description and safe placeholder.
  - [x] Distinct config profiles for development / test / staging / production (§33).
  - [x] App refuses to start with missing/invalid required config.
- **Security:** no secret has a real default value in code; secrets are never logged.
- **Status:** DONE 2026-09-05. `backend/src/shared/config.ts` rewritten around a Zod schema:
  `buildConfig(env)` is the pure, unit-tested core (throws an aggregated `ConfigError` — every
  problem found, never just the first, and never a variable's raw value); the module's
  `config` export wraps it in `loadConfigOrExit()`, which prints the aggregated error and
  calls `process.exit(1)` on failure — verified manually with `tsx` for both an invalid
  (bad `PORT`) and a valid production-shaped env. staging/production are one strict profile:
  `DATABASE_URL` and `CORS_ORIGIN` have no default there, and the known local placeholder
  `DATABASE_URL` is rejected even if supplied explicitly. 24 unit tests in `config.test.ts`
  cover defaults, coercion, every profile's required-field rules, and the no-secret-leakage
  guarantee.

### F-005 — Structured logging & error handling
- **Priority:** P0 · **Milestone:** M0 · **Estimate:** S · **Depends on:** F-002
- **User story:** As an operator, I want structured request and error logs with correlation
  IDs, so that I can debug issues without leaking sensitive data.
- **Acceptance criteria:**
  - [x] JSON structured logger; log level from config.
  - [x] Each request logged with method, path, status, duration, request ID, user ID (if any).
  - [x] Unhandled errors logged with stack server-side; client sees only a safe message + request ID.
  - [x] A redaction list prevents passwords, tokens, cookies, and auth headers from being logged (§19 Q10, §32).
- **Security:** verified that a failed login and a validation error do not log the submitted password.
- **Status:** DONE 2026-09-05. Fastify's Pino logger configured via `backend/src/shared/logger.ts`:
  level from config, plus a recursive `logMethod` hook (`redactSensitive`) that replaces
  sensitive key values (`password`, `token`, `authorization`, `cookie`, …) at any nesting
  depth, case-insensitively — Error instances pass through unredacted so Fastify's default
  `err` serializer still captures message/stack. `app.ts`'s `onResponse` hook logs one line
  per request (`method`, `path` with query stripped, `statusCode`, `durationMs`, `userId`);
  Fastify's own two-line request log is disabled (`disableRequestLogging`, a documented,
  still-supported deprecation) to avoid duplication. 5xx errors already logged with a full
  stack server-side via `error-handler.ts` (present since F-002; now verified by test).
  `buildApp()` gained an optional `logger` override so tests can capture real log output.
  No login endpoint exists yet (F-103), so the password-redaction requirement is verified
  against a stand-in handler that deliberately logs the raw request body — the shape a
  real login/register handler will have — plus a schema-validated route for the validation-
  error case. 12 new tests (8 redaction unit tests + 4 through the real app/error handler).

### F-006 — Automated testing foundation
- **Priority:** P0 · **Milestone:** M0 · **Estimate:** M · **Depends on:** F-003
- **User story:** As a developer, I want unit and integration test runners wired up with a
  reset-between-tests database, so that every feature can ship with tests (§21).
- **Acceptance criteria:**
  - [x] Test runner configured for backend; `npm test` runs unit + integration suites.
  - [x] Integration tests get a clean database per run (migrate + truncate/rollback strategy).
  - [x] Test helpers: build authenticated request as a given role. **Partial** — seeding a
        user/course/enrollment is deferred; see Status.
  - [x] Coverage reporting enabled (no hard gate yet; target documented).
  - [x] Example tests for `GET /health` and one migration.
- **Security:** test fixtures use obviously fake credentials; no production data in fixtures.
- **Status:** DONE 2026-09-05 (with one criterion partially deferred, flagged rather than
  faked — §37). `backend/src/test/db.ts`: `createTestDatabase()` creates a uniquely-named
  disposable database per test *file*, migrates it up once, exposes `.reset()` (fast
  truncate-all-application-tables between individual tests, proven against a throwaway table
  it creates itself in `test/db.integration.test.ts`) and `.drop()`. `db/pool.integration.test.ts`
  refactored onto this shared helper. `backend/src/test/auth.ts`: `actAs(app, user)` sets
  `request.user` directly (the field F-105's session middleware will populate for real) and
  `fakeAuthenticatedUser(role)` builds an obviously-fake user (`00000000-0000-4000-a000-…`
  ids) — lets role-gated route tests (F-106+) run today with no session store or `users`
  table. `npm run test:coverage` (Node's built-in `--experimental-test-coverage`); target
  documented in `src/test/README.md` (70% lines for `shared/*` and `db/*`), no gate yet.
  **Deferred:** seeding a user/course/enrollment needs tables that don't exist until
  F-101/F-2xx/F-3xx — building that now would be speculative code with nothing to verify it
  against, so each seed helper is deferred to land alongside the schema it seeds (documented
  in `test/README.md`'s "What's deferred"). No local Postgres was available in this session,
  so the DB-backed parts (`.reset()`, migrate up/down) are verified by self-skip behavior +
  the pre-existing F-003 disposable-DB pattern, not a live run — same caveat as F-003.

### F-007 — Frontend application skeleton
- **Priority:** P0 · **Milestone:** M0 · **Estimate:** M · **Depends on:** F-001
- **User story:** As a developer, I want a React + TypeScript app with routing, an API
  client, and auth-aware layout shells, so that role-specific screens can be added.
- **Acceptance criteria:**
  - [x] React + TS app builds and runs; connects to `/api/v1`.
  - [x] Router with public routes (login) and protected route wrapper.
  - [x] Central API client handles base URL, credentials, and standard error parsing.
  - [x] Layout shells for Student / Teacher / Admin (empty nav, no features).
  - [x] Loading and error UI primitives.
- **Security:** protected route wrapper redirects unauthenticated users to login; it is a UX
  convenience only — the backend remains the authority (invariant 7).
- **Status:** DONE 2026-09-07. React 19 + TypeScript + Vite 6 app in `frontend/`, added to the
  npm workspace root. `src/api/client.ts`: single `fetch` wrapper — knows the `/api/v1` base
  (`VITE_API_BASE_URL`), sends `credentials: 'include'` on every call (session cookie, D2),
  parses the backend's `{ error: { code, message, details }, requestId }` envelope into a
  typed `ApiError`, and separates that from `NetworkError` (request never completed);
  `AbortError` is re-thrown untouched. `src/auth/`: `AuthProvider` resolves `GET /me` once on
  mount (404/401 → quietly unauthenticated until F-107), exposes `refresh()`/`logout()`;
  `ProtectedRoute` renders a loader while resolving, redirects to `/login` (remembering
  `from`) when unauthenticated, and sends a wrong-role user to their own home (no redirect
  loop). Route table in `AppRoutes.tsx`: `/login` public, `/` (student) · `/teacher` ·
  `/admin` each behind `ProtectedRoute allow={[…]}` → a role layout shell (`AppShell` with
  an intentionally empty nav) → a `PlaceholderDashboard`; `*` → not-found. UI primitives:
  `Spinner`, `LoadingScreen`, `ErrorState` (friendly message + request id + retry),
  `ErrorBoundary`. Theme-aware CSS, no UI framework. 23 Vitest + Testing Library tests
  (client error/network parsing incl. validation-failure shape; route guard for
  unauthenticated / wrong-role / allowed; public vs gated routing; error-state rendering).
  `npm run lint`/`typecheck`/`build`/`test` all green across both workspaces. The login form
  posts to `POST /api/v1/auth/login` through the client but that endpoint is F-103, so a
  submit currently surfaces the backend error via `ErrorState` — intended until F-103.

### F-008 — Local development environment
- **Priority:** P0 · **Milestone:** M0 · **Estimate:** S · **Depends on:** F-003
- **User story:** As a developer, I want `docker compose up` to start Postgres and Redis
  locally, so that onboarding is one command (§15, §33).
- **Acceptance criteria:**
  - [x] `infra/docker-compose.yml` runs Postgres + Redis with named volumes.
  - [x] Documented commands to run migrations and seed a first admin.
  - [~] Seed script creates one admin account from env-provided credentials (not hardcoded).
    Credential intake/validation/connection done; the INSERT itself is deferred to F-102.
- **Security:** compose file uses non-default local passwords from `.env`; not intended for production.
- **Status:** DONE 2026-09-29 (one criterion partially deferred, flagged — not faked).
  `infra/docker-compose.yml`: `postgres:16-alpine` + `redis:7-alpine`, named volumes
  `pgdata`/`redisdata`, healthchecks, ports published on `127.0.0.1` only. Credentials come
  from `infra/.env` (`infra/.env.example` documents them) with defaults equal to the backend's
  zero-config placeholder, so `services:up` → `db:migrate` → `dev:backend` needs no `.env`.
  `infra/postgres/initdb/` creates the `lca_lms_test` database on first start. Root scripts:
  `services:up|down|reset`, `db:migrate`, `db:seed:admin`. `backend/src/db/migrate.ts` replaces
  the bare `node-pg-migrate up|down` CLI calls so migrations resolve `DATABASE_URL` exactly like
  the app (the bare CLI had no dev fallback); the F-006 harness now imports its migrations
  dir/table from there. `backend/src/db/seed-admin.ts`: reads `SEED_ADMIN_EMAIL`/
  `SEED_ADMIN_PASSWORD` or `--email`/`--password`, validates (aggregated errors, ≥12-char
  floor, password never echoed), connects, and returns `pending-schema` while there is no
  `users` table — the hashed `INSERT … ON CONFLICT DO NOTHING` is a documented TODO for F-102.
  `backend/src/db/cli.ts`: shared `redactUrl` + `describeError` (unwraps pg's empty-message
  `AggregateError` on ECONNREFUSED). Tests: seed credential parsing/validation incl.
  no-password-leak, migrate direction parsing, CLI helpers; the seed-vs-real-Postgres test
  self-skips without a server. **Not verified against running containers — Docker is not
  installed on the development machine this session**; compose YAML parse-checked only.
  Both CLIs were smoke-run with no database and fail with a clear one-line message.

### F-009 — Continuous integration pipeline
- **Priority:** P0 · **Milestone:** M0 · **Estimate:** S · **Depends on:** F-006
- **User story:** As a developer, I want CI to run lint, typecheck, build, and tests on every
  push, so that broken changes are caught before merge (§24).
- **Acceptance criteria:**
  - [x] CI runs: install → lint → typecheck → build → unit + integration tests.
  - [x] CI provisions a throwaway Postgres for integration tests.
  - [x] Pipeline fails the build on any step failure.
  - [x] Secret scanning / dependency audit step (advisory at first).
- **Security:** CI has no production credentials; uses ephemeral test secrets only.
- **Status:** DONE 2026-09-29. `.github/workflows/ci.yml` runs on push to `main`, every PR,
  and manual dispatch; top-level `permissions: contents: read`. Job `verify` ("Lint,
  typecheck, build, test" — the check to require in branch protection): `npm ci` →
  `format:check` → `lint` → `typecheck` → `build` → `db:migrate` (migrations apply cleanly
  from empty) → `npm test`, against a `postgres:16-alpine` service container whose password
  (`ci_ephemeral`) lives and dies with the job. Node version from `.nvmrc`. CI sets
  `REQUIRE_TEST_DATABASE=true`: `isServerReachable()` in `backend/src/test/db.ts` then throws
  (credentials redacted) instead of returning false, so a missing database fails the run
  rather than going green with every integration test skipped — 2 unit tests cover both
  modes. Job `security` (advisory, `continue-on-error` per step): gitleaks over full history +
  `npm audit --audit-level=high`. All `verify` steps except `db:migrate` pass locally; **the
  workflow has not yet executed on GitHub** — its first run (and the first real run of the
  DB integration tests) happens on the next push. Branch protection must be enabled manually
  in repo settings (documented in CONTRIBUTING).

### F-010 — Design system foundation (Material 3)
- **Priority:** P0 · **Milestone:** M0 (added 2026-12-08, change request) · **Estimate:** M ·
  **Depends on:** F-007
- **Change record (Master Prompt §27):** the product owner set a project-wide design system on
  2026-12-08 — Shopify Polaris first, with Material 3 as the fallback "if we can't use Polaris
  fully". Polaris was ruled out: the `@shopify/polaris` / `@shopify/polaris-icons` licence
  only grants rights for apps that integrate with Shopify, or stand-alone apps "dissimilar and
  visually distinct from Shopify products", and Polaris React is deprecated on npm. Material 3
  is therefore binding for all UI. Implementation choice: MUI (`@mui/material`, MIT) themed to
  M3 — MUI's own components are still Material 2-styled and Google's `@material/web` (true M3)
  is in maintenance mode without top app bar / nav drawer / snackbar / data table / date
  picker, which the LMS needs.
- **User story:** As a student, teacher or admin, I want every screen to follow one consistent,
  accessible Material 3 design that respects my light/dark preference, so the LMS is easy to
  learn and comfortable to use.
- **Acceptance criteria:**
  - [x] M3 colour roles (light + dark) generated from one brand seed colour with Google's
        official algorithm; no hard-coded colours in components.
  - [x] M3 type scale, shape scale and component styling (pill buttons, outlined cards/fields,
        tonal surfaces) applied through one MUI theme.
  - [x] Light/dark follows the OS setting via CSS media query (no JS, no flash).
  - [x] Existing screens migrated: login, app shell, not-found, placeholder dashboards, and the
        Spinner / LoadingScreen / ErrorState / ErrorBoundary primitives; legacy CSS removed.
  - [x] Key text pairs meet WCAG AA (≥ 4.5:1) in both modes — enforced by tests.
  - [x] Low-bandwidth: colour algorithm runs at build time only; Roboto self-hosted, Latin
        subset, two weights, system font until it loads.
- **Security:** no new attack surface — no third-party CDN (fonts are self-hosted), no
  `dangerouslySetInnerHTML`. The login form keeps one generic 401 message; a show-password
  toggle was added (NIST 800-63B §5.1.1.2).
- **Status:** DONE 2026-12-08 (branch `feat/f-010-material3-design-system`). `src/theme/`:
  `brand.ts` (`BRAND_SEED_COLOR` = LCA brand orange `#FF7810`, supplied 2026-12-08),
  `m3-scheme.ts` (Fidelity-scheme roles — the brand orange is `primaryContainer`, `primary` a darker readable shade — via `@material/material-color-utilities`, build-time dev
  dependency), `m3-tokens.generated.ts` (written by `npm run theme:generate`; a test fails if
  it drifts from the seed), `theme.ts` (`createLcaTheme()`: palette mapping + all 33 roles under
  `palette.m3`, M3 type/shape scales, component overrides), `AppThemeProvider.tsx`. Fixed a
  bug the new tests caught: a wrong password showed "Your session has expired" because
  `ErrorState` maps every 401 to that sentence — `ErrorState` now takes a `message` override.
  39 frontend tests (was 23). Bundle: 156 KB gzip JS (was 78 KB) — MUI + Emotion; route-level
  code splitting to follow when real screens land.

---

## 5. Milestone 1 — MVP Core (P0)

### Epic 1 — Identity & Access (Authentication)

#### F-101 — User & Role data model
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-003
- **User stories:**
  - As the system, I need every person to be a `User` with exactly one role (`admin`,
    `teacher`, `student`) so that authorization has a single source of truth.
  - As an admin, I need `student` and `teacher` profile records linked to a user so that
    role-specific data has a home.
- **Acceptance criteria:**
  - [x] `users` table: id, email (unique, case-insensitive), password_hash, role, status
        (`active` / `inactive` / `pending`), timestamps, `deleted_at`.
  - [x] `student_profiles` and `teacher_profiles` tables with FK to `users` (1:1).
  - [x] Role is an enum/check-constrained column; no user without a role.
  - [x] Migration + rollback; model unit tests.
- **Security:** email uniqueness enforced at DB level; `password_hash` column never returned
  by any serializer (invariant 6, §19).
- **Status:** DONE 2026-09-29 (PR #1, branch `feat/f-101-user-role-model`, CI green: 82/82
  backend tests, 0 skipped — first feature verified against real Postgres). Migration
  `1790690000000_users-and-profiles.ts`. Decisions made here: `users.full_name` (every user
  incl. admins has a name — F-103 returns it); email unique via `lower(email)` index **across
  soft-deleted rows too**; role/status are check-constrained `text`, not PG enums;
  `password_hash` nullable (D1 `pending` users have none) but `CHECK (status <> 'active' OR
  password_hash IS NOT NULL)`; profiles carry a constant `role` + composite FK
  `(user_id, role) → users (id, role)` so a profile can't attach to the wrong role and a
  user's role can't change while one exists; `ON DELETE RESTRICT` (D7); profiles have only
  `phone` for now (F-203/F-204 extend) and no `deleted_at` of their own.
  `modules/users/users.model.ts`: `ROLES`/`USER_STATUSES`, allow-list `toPublicUser()`.
  `test/seed.ts` `seedUser()` closes the F-006 user-seeder deferral. `seed-admin` gains a
  `pending-hashing` outcome; its F-102 INSERT TODO now targets `ON CONFLICT (lower(email))`
  and needs a `full_name` input.

#### F-102 — Password hashing & credential storage
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-101
- **User story:** As a security reviewer, I need passwords stored only as strong one-way
  hashes so that a database leak does not expose credentials (§12).
- **Acceptance criteria:**
  - [x] Use a vetted library (argon2id or bcrypt) with sensible cost parameters from config.
  - [x] Password policy enforced on set/reset (min length, basic checks); documented.
  - [x] Hash + verify helpers with unit tests including wrong-password and tampered-hash cases.
  - [x] No plaintext password is ever persisted or logged.
- **Security:** timing-safe verification; never implement custom crypto (§12).
- **Status:** DONE 2026-09-29 (PR #2, CI green: 112/112 backend tests, 0 skipped).
  `modules/auth/password.ts`: argon2id via `argon2` (node-argon2; digest comparison is
  constant-time inside the reference `argon2_verify`). `hashPassword` / `verifyPassword` /
  `needsRehash`; NFKC normalization; `verifyPassword` never throws and fails closed on a null,
  malformed, tampered, non-argon2id, or >1024-char input, and refuses stored hashes whose
  embedded costs exceed the config maximums (tampered-row DoS guard). Config
  `PASSWORD_HASH_MEMORY_KIB` / `_TIME_COST` / `_PARALLELISM` default to the OWASP floor
  (19 MiB, t=2, p=1), enforced as a floor in staging/production. `validatePasswordPolicy`
  (NIST 800-63B): 12–128 code points, no composition rules, common-password and
  repeated-character blocklist, no email local part or name, no control characters; returns
  all issues and never echoes the password; documented in `modules/auth/README.md`. The F-008
  seed script now creates the first admin (policy → argon2id → `INSERT … ON CONFLICT
  (lower(email)) DO NOTHING`, `--name`/`SEED_ADMIN_NAME`). It is idempotent and never alters an
  existing account. `seedUser({ password })` stores real hashes for F-103's login tests.
  Deferred on purpose: unknown-email timing equalization (F-103), pepper (needs key
  management), breached-password lookup (needs an outbound-network decision).

#### F-103 — Login
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-102, D2
- **User story:** As a registered user, I want to log in with email and password so that I
  can access my role's area of the LMS.
- **Acceptance criteria:**
  - [x] `POST /api/v1/auth/login` accepts email + password.
  - [x] On success: creates a session, sets an httpOnly, Secure, SameSite cookie; returns
        the current user's safe profile (id, name, role).
  - [x] On failure: generic "invalid credentials" (no user-enumeration), 401.
  - [x] Inactive / pending / soft-deleted users cannot log in (invariant 2 groundwork).
  - [x] Rate limiting / throttling on repeated failures per IP and per account.
  - [x] Tests: valid login, wrong password, unknown email, inactive user, throttle triggers.
- **Security:** §19 Q5–Q9 — request cannot be replayed to escalate; no role accepted from the
  client; failed attempts logged without the password.
- **Status:** DONE 2026-10-24 (PR #3, squash `6c9c1f7`, CI green: 147/147 backend tests,
  0 skipped — first run against a real Redis).
  D2 applied as locked: F-103 *creates* the Redis session; F-105 resolves/renews it.
  `session.store.ts`: 256-bit base64url ID in the cookie, only `sha256(id)` used as the Redis
  key; idle TTL 12h, `absoluteExpiresAt` 7d recorded for F-105; prior session destroyed on
  login (fixation). Cookie `__Host-lca_sid` (`HttpOnly; Secure; SameSite=Lax; Path=/`).
  `login-throttle.ts`: Redis fixed 15-min windows, 5 failures/account, 50/IP (classroom NAT),
  counted atomically before the password check, success clears the account and refunds the
  IP; 429 + `Retry-After`; unknown emails counted identically. `login.service.ts`: one argon2
  verify per attempt (dummy hash for unknown/hashless accounts), status checked after the
  password, one generic 401 `INVALID_CREDENTIALS`, rehash-on-login, failures logged with
  reason + userId, never password or email. New config `REDIS_URL` (required in
  staging/production), `SESSION_COOKIE_SECURE`, `TRUST_PROXY` — the latter replaces the
  F-002 `trustProxy: true`, which would have let any client spoof `X-Forwarded-For` past the
  per-IP throttle. `buildApp({ services })` injects pool/session store/throttle for tests.
  CI gains a Redis service + `REQUIRE_TEST_REDIS`. Not done here: the frontend still can't
  tell it is logged in until `/me` (F-107); login CSRF is covered by F-1302's Origin check.

#### F-104 — Logout & session invalidation
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-103
- **User story:** As a logged-in user, I want to log out so that my session can no longer be
  used, especially on a shared computer.
- **Acceptance criteria:**
  - [x] `POST /api/v1/auth/logout` destroys the server session and clears the cookie.
  - [x] A destroyed session is rejected by subsequent requests.
  - [x] Tests: session unusable after logout.
- **Security:** logout works even if the cookie is stale; no CSRF-exploitable side effects
  (see F-1302).
- **Status:** DONE 2026-12-08 (branch `feat/f-104-logout`). `POST /api/v1/auth/logout`: no
  `requireAuth`, destroys whatever session the cookie names (idempotent), clears the cookie via
  the shared `clearSessionCookie()` (also used by F-105's middleware), always 204 + `no-store`.
  Ends only the current session. A store failure is a 500 but the cookie is still cleared.
  Logged as `auth.logout` with `userId`/`hadSession`, never the session ID. SameSite=Lax blocks
  cross-site logout; F-1302 adds the Origin check. Frontend: the Material 3 app bar's "Sign out"
  button shows progress, then the route guard returns the user to `/login`; client state is
  cleared even if the server is unreachable. Tests: 4 DB-less route tests (no cookie, forged
  cookie, GET refused, store failure), 4 integration tests (session unusable after logout incl.
  cookie replay, log line without the ID, other devices unaffected, idempotent), 3 frontend
  tests (sign-out button, provider call, offline logout).

#### F-105 — Authenticated session middleware
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-103
- **User story:** As a developer, I want a middleware that resolves the current active user
  from the session so that every protected route starts from a trusted identity.
- **Acceptance criteria:**
  - [x] Middleware loads the session, fetches the user, and attaches `{ id, role, status }` to the request.
  - [x] Rejects with 401 if no session, expired session, or user not `active`.
  - [x] Session expiry / sliding renewal behaviour defined and tested.
  - [x] Tests: no session, expired session, user deactivated mid-session.
- **Security:** re-checks user status on every request (a deactivated user loses access
  immediately — invariant 2).
- **Status:** DONE 2026-10-24, merged 2026-12-08 (PR #4, squash). Two parts: `resolveSession` (global `onRequest` hook) turns the cookie into
  `request.user` or leaves it `null`; `requireAuth` (`preHandler`) is the explicit 401 guard
  each protected route opts into — F-006's `actAs()` keeps working because its hook runs
  later. Order: session lookup → absolute 7d expiry → user re-read from Postgres (missing /
  not `active` / soft-deleted destroys the session; role and status from the row, never the
  session snapshot) → sliding renewal. `SessionStore.touch` slides the 12h idle TTL at most
  once per 60s, capped at the absolute expiry, `SET … XX` so a destroyed session is never
  revived. Dead cookies are cleared; public routes still answer; store/DB errors fail closed
  (500). `AppServices` gains an injectable `clock`; `MemorySessionStore` models idle expiry
  on it.

#### F-106 — Role-based authorization middleware
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-105
- **User story:** As a developer, I want declarative `requireRole('admin')` /
  `requireRole('teacher','admin')` guards so that endpoints state their access rules
  explicitly.
- **Acceptance criteria:**
  - [x] Guard rejects with 403 when the role does not match; 401 when unauthenticated.
  - [x] Composable with object-level checks (enrollment, ownership) added later.
  - [x] Tests: each role against an admin-only and a teacher-or-admin route.
- **Security:** default-deny — a route with no guard is treated as a bug and flagged in review
  (invariant 1).
- **Status:** DONE 2026-12-08 (branch `feat/f-106-role-guards`). `requireRole(...roles)`
  (`modules/auth/authorize.ts`) is a `preHandler`: 401 `UNAUTHORIZED` with no user, 403
  `FORBIDDEN` when the role isn't listed (generic message — the allowed roles appear only in
  the `auth.forbidden` warn log with `userId`/`role`). The role is the one F-105 re-read from
  the users row on this request. Unknown or missing roles throw when the route is defined.
  Object-level checks go after it in the same `preHandler` array and only run for permitted
  roles. Default-deny is **enforced, not just reviewed**: an `onRoute` hook rejects any
  `/api/v1` route that has neither `requireAuth`/`requireRole(...)` in its `preHandler` nor
  `config: { access: 'public' }`, so the app fails to boot instead of exposing it. `health`,
  `auth/login` and `auth/logout` are marked public. Tests: 12 DB-less (role × route matrix incl.
  anonymous, error shape, log line, composition with an ownership check, role validation,
  four registration cases).

#### F-107 — Current user endpoint (`/me`)
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-105
- **User story:** As a logged-in user, I want the app to fetch my own profile and role so
  that the frontend can render the correct experience.
- **Acceptance criteria:**
  - [x] `GET /api/v1/auth/me` returns the current user's safe profile + role + profile record.
  - [x] 401 when unauthenticated.
  - [x] Never returns `password_hash` or other users' data.
- **Security:** response is strictly the caller's own record.
- **Status:** DONE 2026-12-08 (branch `feat/f-107-me`). Behind `requireAuth`; takes no
  parameters, reads the user id only from the session. Response
  `{ user: { id, email, fullName, role, status, createdAt, updatedAt }, profile }` where
  `profile` is `{ phone }` for a student/teacher and `null` for an admin. `password_hash` is
  never selected, the body is built by `toPublicUser`, and a Fastify response schema strips
  anything not listed (two allow-lists). `Cache-Control: no-store`. A row soft-deleted between
  the session check and the read → 401. Frontend: `AuthProvider` now calls `/auth/me` (was the
  placeholder `/me`), keeps the profile on `CurrentUser`, and the app bar shows `fullName`.
  Tests: 4 DB-less (401 without touching the DB, caller-only + no-store, vanished row,
  over-selected columns dropped), 4 integration (student/teacher/admin shapes, no hash, two
  users each see only themselves, 401 after deactivation), 2 frontend.

#### F-108 — Change own password
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-102, F-105
- **User story:** As a logged-in user, I want to change my password by providing my current
  one so that I control my account security.
- **Acceptance criteria:**
  - [x] `POST /api/v1/auth/change-password` requires current password + new password.
  - [x] Wrong current password → 400, no change.
  - [x] New password must meet policy; all other sessions optionally invalidated (decision).
  - [x] Tests: success, wrong current password, weak new password.
- **Security:** current-password re-check defeats session-hijack password takeover.
- **Decision (2026-12-08, product owner):** a password change signs out **every other**
  session; the device that made the change stays signed in.
- **Status:** DONE 2026-12-08 (branch `feat/f-108-change-password`). Behind `requireAuth`.
  Order: current password verified (throttled with the login per-account budget, 5 failures /
  15 min → 429, so a hijacked session can't brute-force it) → wrong → 400
  `INVALID_CURRENT_PASSWORD`, nothing changes; new password checked against the F-102 policy
  with the account's email/name as context, and must differ from the current one → 400
  `VALIDATION_ERROR` with `details.issues`. Then one guarded UPDATE writes the new hash and the
  new `users.password_changed_at` column (migration `1790700000000`); a lost race with a
  concurrent change → 409. Other devices: F-105's middleware now rejects any session created
  before `password_changed_at` (no per-user session index needed in Redis). This device: the
  session is rotated (new id + cookie, old id destroyed). 204 + `no-store`; logs
  `auth.password.changed` / `change_failed` / `change_throttled`, never a password. Frontend:
  Material 3 "Change password" page at `account/password` in each role area, linked from the
  app bar; shared `PasswordField` (show/hide toggle) now also used by the login page. Tests: 9
  DB-less backend, 4 Postgres integration (other devices signed out, old cookie dead, old
  password refused / new accepted, failures leave the row untouched, other users unaffected), 9
  frontend.

#### F-109 — Admin-triggered password reset / credential issue
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-102, F-201
- **User story:** As an admin, I want to (re)issue access for a user who cannot log in so
  that account recovery does not require engineering.
- **Acceptance criteria:**
  - [x] Admin can generate a one-time, time-limited set-password link/token for a user.
  - [x] Token is single-use, expires, and is stored hashed.
  - [x] `POST /api/v1/auth/set-password` consumes the token and sets a new password.
  - [x] Used/expired tokens are rejected.
  - [x] Tests: token happy path, reuse rejected, expiry rejected, token for wrong user rejected.
- **Security:** token is high-entropy; delivery channel (email) noted as a dependency; no
  account enumeration in responses.
- **Status:** DONE 2026-12-09 (branch `feat/f-109-set-password`). Decisions: the admin copies
  the link and delivers it (no email provider — F-1101); links last 72 h; a new link revokes
  the previous one; using a link activates a `pending` account and signs the user out
  everywhere (`password_changed_at`); links are refused for the admin's own account (403
  `CANNOT_RESET_OWN_PASSWORD`), archived (404) and deactivated (409) accounts. Migration
  `password_set_tokens` (SHA-256 `token_hash` unique, `created_by`, `expires_at`, `used_at`,
  `revoked_at`; one live link per user via a partial unique index). `POST
  /admin/users/:id/password-link` → 201 `{ token, expiresAt }` (no-store); `POST
  /auth/set-password` (public, Origin-checked, 20 / 15 min per IP) → 204, or one generic 400
  `INVALID_SET_PASSWORD_LINK` for every bad-link case; a policy failure (400
  `VALIDATION_ERROR`) doesn't use the link up. Token in the URL fragment
  (`/set-password#token=…`), so never sent to a server, and stripped from the address bar on
  load. Frontend: "Password link" row action on the students/teachers rosters (hidden for
  inactive accounts) opening a show-once dialog with copy button; public M3
  `/set-password` page. Details in `modules/auth/README.md`. Tests: 5 DB-less (auth matrix,
  validation, malformed token never queried, cross-origin, rate limit), 10 integration,
  7 frontend. Also: the F-101 schema test now accepts SQLSTATE 23001 as well as 23503 for a
  RESTRICT FK (Postgres 18+ reports `restrict_violation`).

> Self-service "forgot password" (email-initiated) is **P1** (`F-1101`) pending an email
> provider decision.

#### F-110 — Account activation / deactivation
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-101, F-106
- **User story:** As an admin, I want to deactivate and reactivate a user so that access can
  be revoked without deleting history (invariant 9).
- **Acceptance criteria:**
  - [x] `PATCH /api/v1/admin/users/:id/status` toggles `active` / `inactive`.
  - [x] Deactivating invalidates the user's active sessions.
  - [x] An admin cannot deactivate their own account (lockout guard) — decision.
  - [x] Tests: deactivated user cannot log in and loses an active session.
- **Security:** state-changing, admin-only, audited.
- **Status:** DONE 2026-12-09 (branch `feat/f-110-account-activation`, stacked on F-1303).
  `PATCH /api/v1/admin/users/:id/status` `{ status: 'active' | 'inactive' }` behind
  `requireRole('admin')` → 200 `{ user }` (`toPublicUser`, response-schema allow-list,
  `no-store`). `modules/users/account-status.service.ts`: one transaction, row locked
  `FOR UPDATE`. **Decision: lockout guard as written** — an admin can't change their own status
  (403 `CANNOT_CHANGE_OWN_STATUS`, compared with the row id so an upper-case UUID can't dodge
  it); since the acting admin always stays active, the last active admin can't be switched
  off. Deactivation sets the new `users.sessions_revoked_at` (migration
  `1790710000000_users-sessions-revoked-at`): F-105 already rejects a non-active user on the
  next request, and now also rejects any session created before that timestamp (reason
  `sessions_revoked`), so reactivation never revives old sessions — no per-user session index
  needed. Login refuses inactive users with the usual generic `INVALID_CREDENTIALS`.
  `pending` can't be set; a password-less account can't be activated (409 `CONFLICT`, the DB
  requires `active ⇒ password_hash`; it activates via F-109). Same status again → 200, nothing
  written. Unknown or soft-deleted → 404. Audit: `admin.user.status_changed` structured log
  (actor, target id + role, from/to, no email) until F-1201. No UI yet — the toggle lands with
  the F-201/F-202 user lists. Tests: 4 DB-less route tests (401, 403 for student/teacher,
  validation incl. `pending` and non-UUID id, cross-origin PATCH) + 8 integration tests.

---

### Epic 2 — User Management

#### F-201 — Admin: manage students
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-106
- **User stories:**
  - As an admin, I want to create a student account (name, email, contact) so that they can
    be enrolled and log in.
  - As an admin, I want to list, search, and view students so that I can manage the roster.
  - As an admin, I want to edit a student's profile so that records stay accurate.
- **Acceptance criteria:**
  - [x] `POST/GET/GET :id/PATCH /api/v1/admin/students`.
  - [x] Creating a student creates a `user` (role `student`, status `pending`) + `student_profile` atomically (transaction).
  - [x] Duplicate email rejected with a clear error.
  - [x] List is paginated and supports name/email search.
  - [x] Soft delete / archive (no hard delete).
  - [x] Tests: create, duplicate email, list pagination, teacher/student callers get 403.
- **Security:** admin-only; input validated; PII fields limited to what the MVP needs (§19 Q3).
- **Status:** DONE 2026-12-09 (branch `feat/f-201-admin-students`, stacked on F-110). Shared
  logic in `modules/users/accounts.service.ts` + `accounts.schemas.ts`, parameterized by role so
  F-202 reuses it unchanged. Routes (`modules/students/students.routes.ts`, all
  `requireRole('admin')`, `no-store`): `POST /admin/students` → 201 (pending, no password;
  name trimmed, email trimmed + lower-cased, phone optional — digits/space/`+()-.`, ≤ 32, blank
  = none); `GET /admin/students?q=&status=&includeArchived=&page=&pageSize=` → `{ items, page,
  pageSize, total }` (newest first; `q` ILIKE over name and email with `%`/`_`/`\` escaped;
  page size ≤ 100, default 20; archived hidden by default); `GET /admin/students/:id` (archived
  included, `archivedAt` set); `PATCH /admin/students/:id` (name/email/phone, at least one;
  archived → 409); `POST /admin/students/:id/archive` (soft delete: `deleted_at` +
  `sessions_revoked_at`, idempotent, signs the student out). Public id = the user id. Duplicate
  email in any case, incl. an archived or non-student account → 409 `EMAIL_TAKEN` with a field
  error on `email`. Allow-list serializer + response schemas. Audit: `admin.account.created /
  updated / archived` logs with ids and changed field names only (no PII) until F-1201.
  Frontend: M3 `/admin/students` page (admin nav "Students"): debounced search, status filter,
  "Show archived" switch, paginated table, add/edit dialog showing server field errors under
  each input, activate/deactivate via F-110, archive behind a confirmation dialog, snackbar
  results. Tests: 4 DB-less route tests (401/403 on all 5 endpoints, input validation, LIKE
  escaping), 9 integration tests, 15 frontend tests.

#### F-202 — Admin: manage teachers
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-106
- **User stories:**
  - As an admin, I want to create a teacher account so that they can be assigned to courses.
  - As an admin, I want to list, view, and edit teachers.
- **Acceptance criteria:**
  - [x] `POST/GET/GET :id/PATCH /api/v1/admin/teachers`.
  - [x] Creating a teacher creates `user` (role `teacher`) + `teacher_profile` atomically.
  - [x] Duplicate email rejected; list paginated + searchable; soft delete.
  - [x] Tests: create, duplicate, list, non-admin gets 403.
- **Security:** admin-only; creating a `teacher` never grants admin capability (invariant, §5.2).
- **Status:** DONE 2026-12-09 (branch `feat/f-202-admin-teachers`, stacked on F-201). The five
  admin routes moved into `modules/users/accounts.routes.ts` (`registerAccountRoutes(app,
  role)`); `students.routes.ts` and `teachers.routes.ts` each make one call. Endpoints, rules,
  errors and audit logs are exactly F-201's, with `/admin/teachers` and a `{ teacher }`
  response key. The role comes from the route, never the request: unknown body fields
  (`role`, `status`) are stripped by the schema, so a teacher can't be created or edited into
  an admin. Rosters are separate — the service filters on `u.role` and joins
  `teacher_profiles`, so a student's id is 404 here and a teacher's is 404 under students.
  Frontend: the F-201 page and dialog became the role-generic `AccountsPage` /
  `AccountFormDialog` + `api/accounts.ts` `createAccountsApi(role)`; `StudentsPage` and
  `TeachersPage` are thin wrappers; `/admin/teachers` route + admin nav "Teachers". Tests: 3
  DB-less route tests (401/403 on all 5 endpoints, cross-origin write, validation), 6
  integration tests (profile row, body can't set role/status, cross-role duplicate email,
  teacher-only list, separate rosters, archive signs the teacher out), 6 frontend tests.

#### F-203 — Student: view & edit own profile
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-107
- **User story:** As a student, I want to view my profile and update limited fields (e.g.
  display name, contact number) so that my information is current.
- **Acceptance criteria:**
  - [x] `GET/PATCH /api/v1/me/profile` for the student's own record only.
  - [x] Editable fields are an explicit allow-list; role, email, status, enrollments are not editable here.
  - [x] Tests: student edits own; cannot change role/status; cannot fetch another student's profile by ID.
- **Security:** object-level check — the record is always the caller's (invariant 5, §19 Q6).
- **Status:** DONE 2026-12-09 (branch `feat/f-203-student-profile`). Decision: editable =
  `fullName` + `phone` (email is the sign-in identity, so it stays admin-only, F-201).
  `modules/users/own-profile.routes.ts` registers `GET/PATCH /me/profile` once, for
  `requireRole('student')` (F-204 adds `teacher`); id and role come from the session and the
  routes take no id, so another user's record can't be named. Response `{ profile: { id,
  email, fullName, phone, status, createdAt, updatedAt } }` (allow-list schema), `no-store`.
  Other body fields (`email`, `role`, `status`, `id`) are stripped by the schema; a body with
  only those → 400 "Nothing to update". Logic in `accounts.service.ts`
  (`getOwnProfile` / `updateOwnProfile`, role-generic). Log `me.profile.updated` with field
  names only. Admins get 403 (no profile). Frontend: student nav "My profile" → `/profile`
  (M3 card: email read-only with a note, name + phone editable, only changed fields sent,
  header name refreshed after a rename). Tests: 4 DB-less route tests, 4 integration tests,
  7 frontend tests.

#### F-204 — Teacher: view own profile
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-107
- **User story:** As a teacher, I want to view my profile and assigned courses so that I know
  my responsibilities.
- **Acceptance criteria:**
  - [x] `GET /api/v1/me/profile` returns teacher profile + list of assigned courses.
  - [x] Editable fields limited by allow-list (decision on which).
  - [x] Tests: teacher sees only own assignments.
- **Security:** no access to admin user-management endpoints.
- **Status:** DONE 2026-12-16 (branch `feat/f-204-teacher-profile`). `/me/profile` now admits
  `student` and `teacher` (admins still 403). Decision 2026-12-09: teachers edit the same
  allow-list as students — `fullName` + `phone`; email, role and status stay admin-only.
  Teachers' GET and PATCH responses add `courses: [{ id, title, slug, status, isPrimary }]`
  (allow-list schema): only the caller's own `course_teacher` rows, archived courses left out,
  by title; read fresh on every request (`listAssignedCourses()` in
  `courses/course-teachers.service.ts`), so an unassign or archive shows on the next load.
  No co-teacher names or other teachers' courses are exposed. Students' response is
  unchanged (`profile` only). Frontend: teacher nav "My profile" → `/teacher/profile` — the
  shared `ProfilePage` plus a read-only "My courses" card (status chip, "Primary teacher"
  chip, empty state). Tests: DB-less route tests now cover teachers, 6 integration tests
  (own assignments only, unassign/archive, edit allow-list, no admin endpoints, students get
  no list), 6 new frontend tests.

---

### Epic 3 — Course Management

#### F-301 — Admin: CRUD courses
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-106
- **User stories:**
  - As an admin, I want to create a course (title, slug, description, status) so that
    students can eventually be enrolled in it.
  - As an admin, I want to edit, list, and view courses.
  - As an admin, I want to archive a course so that it is hidden without losing its content
    and history (invariant 9).
- **Acceptance criteria:**
  - [x] `POST/GET/GET :id/PATCH /api/v1/admin/courses`; `POST :id/archive`.
  - [x] Course has `status`: `draft` / `published` / `archived`.
  - [x] Slug unique; validation on all fields.
  - [x] Listing paginated; filter by status.
  - [x] Tests: create, edit, archive, non-admin gets 403.
- **Security:** admin-only writes; archived/draft courses are invisible to students (enforced in Epic 5/6 reads).
- **Status:** DONE 2026-12-09 (branch `feat/f-301-admin-courses`). Decision 2026-12-09: F-204
  (teacher profile + assigned courses) moved after F-302 so its course list is real. Migration
  `courses` (title 1–200 trimmed; slug `^[a-z0-9]+(-[a-z0-9]+)*$`, 3–80, UNIQUE incl.
  archived; description ≤ 5000 or null; status CHECK; `archived_at` set iff `archived`;
  `created_by` FK; `updated_at` trigger; no hard delete). New courses are always `draft` —
  `status` in a create/edit body is stripped (publish/unpublish = F-303); an edit with only
  non-editable fields → 400 "Nothing to update". List newest first, `q` over title/slug
  (literal LIKE), `status` filter, archived hidden unless `status=archived`. Archive →
  idempotent, archived course read-only (409). Slug clash → 409 `SLUG_TAKEN` with a field
  error. Logs `admin.course.created/updated/archived` (ids + field names). `likePattern`,
  `inTransaction` and `Page` moved to `shared/sql.ts`. Frontend: admin nav "Courses" →
  `/admin/courses` (M3 table, search, status filter, add/edit dialog whose slug follows the
  title until edited, confirmed archive). Tests: 4 DB-less route tests, 7 integration tests,
  13 frontend tests.

#### F-302 — Admin: assign teachers to a course
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-301, F-202, D3
- **User story:** As an admin, I want to assign one or more teachers to a course so that
  those teachers can manage its content.
- **Acceptance criteria:**
  - [x] `course_teacher` join table; `PUT /api/v1/admin/courses/:id/teachers` sets the list.
  - [x] Only users with role `teacher` can be assigned.
  - [x] Removing a teacher revokes their content-management access immediately.
  - [x] Tests: assign, unassign, assigning a non-teacher fails, unassigned teacher loses course access.
- **Security:** this assignment is the sole basis for teacher content permissions (§5.2, invariant 4).
- **Status:** DONE 2026-12-14 (branch `feat/f-302-course-teachers`). Migration
  `course_teacher` (PK `(course_id, teacher_id)`; composite FK admits only `teacher` users;
  partial unique index = one primary per course; no soft delete — the row is the permission).
  `PUT /admin/courses/:id/teachers` `{ teacherIds (≤ 20, unique), primaryTeacherId? }`
  replaces the list under a course row lock; primary defaults to the first. Non-teacher,
  unknown or archived ids → 400 on `teacherIds.N`; archived course → 409. `pending` and
  `inactive` teachers may be assigned. Every course response now carries `teachers` (primary
  first, archived ones left out). Logs `admin.course.teachers_changed` (ids only).
  `isTeacherAssigned()` is the uncached check teacher routes must use: no teacher content
  route exists yet, so "loses access" is tested on that check and has to be wired in by
  F-601+. Frontend: "Teacher" column and dialog on the Courses page (searches teachers;
  sets the primary only, per D3, and keeps co-teachers). Tests: 1 new DB-less route test,
  8 integration tests, 4 frontend tests.

#### F-303 — Course publish / unpublish
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-301
- **User story:** As an admin, I want to publish a course when its syllabus is ready so that
  enrolled students can see it, and unpublish it to pull it back.
- **Acceptance criteria:**
  - [x] `POST /api/v1/admin/courses/:id/publish` and `/unpublish`.
  - [x] Only `published` courses appear in student-facing reads. *(Closed by F-504
        2026-12-18: the central check requires "course published"; `GET /me/courses` uses it.)*
  - [x] Unpublishing does not delete enrollments or progress.
  - [x] Tests: student sees published only; unpublish hides it but keeps data. *("Published
        only" tested in F-504's `access.integration.test.ts`.)*
- **Security:** state transition is admin-only and audited.
- **Status:** DONE 2026-12-16 (branch `feat/f-303-course-publish`), with one criterion
  deferred and flagged rather than faked. `setPublishState()` in `courses.service.ts`:
  `publish` = `draft → published`, `unpublish` = `published → draft`, under the course row
  lock; the same state again is a no-op (200, nothing logged); archived → 409 `CONFLICT`
  (archived stays terminal); unknown → 404. Only `status` changes — title, description,
  teachers (and later enrollments/progress, which reference the course, never its status)
  are untouched. No `published_at` column (not needed yet). Audit: `admin.course.published`
  / `admin.course.unpublished` log lines with actor and course ids, until F-1201's audit
  table. Frontend: Courses page rows get "Publish" (one click) on drafts and "Unpublish"
  (confirmation dialog: students lose sight of it; data kept) on published courses.
  Tests: 2 endpoints added to the DB-less 401/403 matrix; 3 new integration tests (lifecycle
  + idempotence + log, unpublish keeps teachers/fields, archived 409) and 403 checks with real
  teacher/student sessions; 3 frontend tests.

---

### Epic 5 — Enrollment

#### F-501 — Admin: enroll a student in a course
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-201, F-301
- **User story:** As an admin, I want to enroll a student in a course so that they gain
  access to its syllabus and content.
- **Acceptance criteria:**
  - [x] `enrollments` table: student_id, course_id, status (`active` / `suspended` /
        `completed` / `withdrawn`), enrolled_at, timestamps, `deleted_at`.
  - [x] Unique constraint on (student_id, course_id) for non-deleted rows.
  - [x] `POST /api/v1/admin/enrollments` with student + course.
  - [x] Cannot enroll into an archived course; cannot enroll an inactive student.
  - [x] Tests: enroll, duplicate rejected, archived course rejected.
- **Security:** admin-only; the enrollment row is the authoritative access grant (invariant 3).
- **Status:** DONE 2026-12-18 (branch `feat/f-501-enroll-student`). Migration
  `1790750000000_enrollments`: `student_id` + constant `student_role` with a composite FK to
  `users (id, role)` (only a student can be enrolled, enforced by the database), `course_id`
  FK, status CHECK, `enrolled_by` (the admin), partial unique index on
  `(student_id, course_id) WHERE deleted_at IS NULL`, no `batch_id` (D4). `enrollStudent()`
  in `enrollment/enrollment.service.ts` locks the course and student rows `FOR SHARE` for the
  checks and insert. Decisions (user, 2026-12-18): `pending` students may be enrolled (no
  access until they set a password), `inactive`/archived/non-students → 400 on `studentId`;
  draft courses may take enrollments (students see nothing until published — F-504), archived
  → 409 `CONFLICT`, unknown course → 400 on `courseId`; any existing enrollment, whatever its
  status → 409 `ENROLLMENT_EXISTS` (new catalogue code; re-enrolling is F-502's status
  change). New enrollments are `active`. Response = allow-listed enrollment with student and
  course summaries. Logged `admin.enrollment.created` (ids only) until F-1201. Frontend:
  "Enroll" on each non-archived Courses row opens a dialog that searches students (inactive
  listed but not pickable) and shows a duplicate under the field. Tests: 3 DB-less route
  tests (401/403, id validation, CSRF), 7 integration tests incl. database-level constraint
  checks, 3 frontend tests.

#### F-502 — Admin: change enrollment status / unenroll
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-501
- **User story:** As an admin, I want to suspend or withdraw an enrollment so that access can
  be paused or ended without erasing progress.
- **Acceptance criteria:**
  - [x] `PATCH /api/v1/admin/enrollments/:id` sets status.
  - [x] `suspended` / `withdrawn` immediately removes course + content access. *(Closed by
        F-504 2026-12-18: the central check reads the status on every request.)*
  - [x] Progress records are retained. *(No status change deletes or re-creates the row, so
        progress — F-901, keyed to it or to student + course — survives.)*
  - [x] Tests: suspend blocks access, reactivate restores it, progress survives. *("Blocks /
        restores access" tested in F-504's `access.integration.test.ts`.)*
- **Security:** state-changing, admin-only, audited.
- **Status:** DONE 2026-12-18 (branch `feat/f-502-enrollment-status`), with the access
  criteria deferred to F-504 and flagged rather than faked. `setEnrollmentStatus()` in
  `enrollment/enrollment.service.ts` locks the enrollment (`FOR NO KEY UPDATE`) and its course
  and student (`FOR SHARE`). Decisions (user, 2026-12-18): any status → any other; the same
  status again is a no-op (200, nothing logged); "unenroll" = `withdrawn` — no delete
  endpoint, and setting `active` again re-enrolls; moving to `active` follows F-501's rules
  (inactive or archived student → 400 on `status`; pending allowed), while suspending,
  completing or withdrawing is never blocked; archived course → 409 `CONFLICT`; unknown or
  soft-deleted enrollment → 404. Logged `admin.enrollment.status_changed` with `from`/`to`
  (ids only) until F-1201. No UI yet: the status menu lands on F-503's roster. Tests: the
  PATCH added to the DB-less 401/403 and CSRF checks plus a validation test; 6 integration
  tests.

#### F-503 — List enrollments
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-501
- **User stories:**
  - As an admin, I want to list enrollments by course or by student so that I can audit access.
  - As a teacher, I want to see the students enrolled in my assigned courses so that I know my class.
- **Acceptance criteria:**
  - [x] `GET /api/v1/admin/enrollments?courseId=&studentId=` (admin, any course).
  - [x] `GET /api/v1/teacher/courses/:id/students` (teacher, only assigned courses → else 403).
  - [x] Paginated.
  - [x] Tests: teacher blocked from a non-assigned course's roster; student has no access to either endpoint.
- **Security:** teacher scoping enforced via `course_teacher` (§19 Q6, invariant 6).
- **Status:** DONE 2026-12-18 (branch `feat/f-503-enrollment-lists`). Admin list
  (`listEnrollments`): live enrollments filtered by `courseId` / `studentId` / `status`, by
  student name then course title, paginated, full enrollment shape. Teacher roster
  (`listCourseRoster`): 403 `FORBIDDEN` unless the teacher is assigned (`isTeacherAssigned`,
  read live) to a non-archived course — the same 403 for unknown ids, logged
  `access.roster.denied`. Decisions (user, 2026-12-18): least privilege — the roster carries
  name, enrollment status and enrolled date only (no email, phone or user id); all statuses
  shown and labelled, withdrawn left out unless `status=withdrawn`; archived students left
  out. UI: admin "Students" button on each Courses row → `/admin/courses/:id/students`
  (status filter, pagination, per-row status menu from F-502 — Reactivate / Suspend / Mark
  completed / Withdraw…, withdrawing confirmed —, Enroll student; archived course
  read-only); teacher "Students" link on each course in My profile → `/teacher/courses/:id/
  students` (names + status chips, "show withdrawn" switch). Tests: 3 DB-less route tests
  (401/403 both endpoints incl. students, query validation); 4 integration tests (filters,
  order, pagination, soft-deleted hidden; roster fields and no email; co-teacher allowed;
  403 for another teacher's / unknown course, after unassignment and after archiving);
  8 frontend tests.

#### F-504 — Enrollment authorization service
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-501
- **User story:** As a developer, I want a single `canStudentAccessCourse(studentId, courseId)`
  / `canStudentAccessLesson(...)` service so that every student-facing read enforces
  enrollment identically (invariant 3, §13).
- **Acceptance criteria:**
  - [x] Central service checks: user active → role student → active enrollment → course published.
  - [~] Used by all student syllabus/lesson/video/live-class reads. *(Those reads don't exist
        yet. The only student course read so far, `GET /me/courses`, uses it; F-604 on must
        call `requireStudentCourseAccess`, and `canStudentAccessLesson` lands with lessons.
        Since 2026-12-22 the syllabus (F-604) and lesson (F-605) reads do; video and live-class
        reads don't exist yet.)*
  - [x] Returns a structured allow/deny with reason (for logging, not for the client).
  - [x] Exhaustive unit tests covering every deny branch.
- **Security:** this is the enforcement point for the §13 authorization chain; reviewed as a
  security-critical component.
- **Status:** DONE 2026-12-18 (branch `feat/f-504-enrollment-access`).
  `enrollment/access.service.ts`: `decideCourseAccess(facts)` (pure rule) →
  `canStudentAccessCourse(db, studentId, courseId)` (one LEFT-JOIN query, never cached) →
  `{ allowed: true } | { allowed: false, reason }` with reasons `USER_NOT_FOUND`,
  `USER_NOT_ACTIVE`, `NOT_A_STUDENT`, `NOT_ENROLLED`, `ENROLLMENT_NOT_ACTIVE`,
  `COURSE_NOT_FOUND`, `COURSE_NOT_PUBLISHED` (first broken link wins).
  `requireStudentCourseAccess()` is what routes call: a deny is logged
  (`access.course.denied`, ids + reason) and answered with the same 404 as a missing course,
  so ids reveal nothing. Decisions (user, 2026-12-18): only `active` enrollments grant access
  (`completed` does not); add a first use — `GET /api/v1/me/courses` (student-only) lists
  exactly the allowed courses (title, slug, description, enrolledAt, primary teacher's name),
  filtered with the same two constants as the rule, and the student home now shows them as
  "My courses" (a slice of F-1101). Closes the access criteria F-303 and F-502 deferred.
  Tests: 6 unit tests (every reason, an exhaustive 380-combination check against an
  independent reference, the 404-and-log helper); 5 integration tests (each admin change —
  suspend/reactivate/withdraw/complete, unpublish/republish/archive, deactivate/reactivate —
  takes effect on the next check; ids alone grant nothing; `/me/courses` equals the allowed
  set over every course × enrollment status); 1 DB-less route test; 3 frontend tests.

---

### Epic 6 — Syllabus (Subject / Chapter / Lesson)

#### F-601 — Manage subjects within a course
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-301, F-302
- **User story:** As an admin or an assigned teacher, I want to add, rename, reorder, and
  archive subjects under a course so that the syllabus has top-level structure (§7).
- **Acceptance criteria:**
  - [x] `subjects` table: course_id, title, position, timestamps, `deleted_at`.
  - [x] `POST/GET/PATCH/DELETE /api/v1/courses/:courseId/subjects` (+ reorder endpoint).
  - [x] Writable by admin, or a teacher assigned to that course; else 403.
  - [x] Ordering is explicit (`position`), stable, and adjustable.
  - [x] Soft delete.
  - [x] Tests: assigned teacher can edit, unassigned teacher cannot, student cannot.
- **Security:** object-level check ties every write to course assignment (invariant 6).
- **Status:** DONE 2026-12-18 (branch `feat/f-601-subjects`). Migration `subjects` (unique
  live `(course_id, position)` and `(course_id, lower(title))`, trimmed-title CHECK). Routes:
  `GET/POST /courses/:courseId/subjects`, `PUT …/subjects/order` (`{ subjectIds }`: every
  live subject exactly once, else 400), `PATCH/DELETE …/subjects/:subjectId` (a subject is
  only reachable through its own course → 404 otherwise). `authorizeSyllabusCourse` (reused
  by F-602/F-603): admin any course (unknown → 404, archived → read-only 409 on writes);
  teacher only while assigned to a non-archived course, else 403 whether or not it exists,
  logged `access.syllabus.denied`; students 403 by role. Every write locks the course row.
  New subjects go last; delete closes the gap; positions rewritten in two passes. Max 100
  subjects per course. Decisions (user, 2026-12-18): titles unique per course,
  case-insensitive, among live subjects → 409 `SUBJECT_TITLE_TAKEN`; one shared "Content"
  page — admin from Courses (`/admin/courses/:id/content`), teacher from My profile
  (`/teacher/courses/:id/content`) — with Move up / Move down buttons (keyboard-friendly, no
  drag-and-drop), Rename dialog and confirmed Delete. Tests: 3 DB-less route tests, 8
  integration tests, 8 frontend tests.

#### F-602 — Manage chapters within a subject
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-601
- **User story:** As an admin or assigned teacher, I want to manage chapters under a subject
  so that lessons are grouped logically.
- **Acceptance criteria:**
  - [x] `chapters` table: subject_id, title, position, timestamps, `deleted_at`.
  - [x] CRUD + reorder under `/api/v1/subjects/:subjectId/chapters`.
  - [x] Same authorization model as F-601 (resolve course via subject).
  - [x] Tests: authorization inherited from course assignment; reorder works.
- **Security:** permission always resolved back to the owning course.
- **Status:** DONE 2026-12-19 (branch `feat/f-602-chapters`). Migration `chapters` (same
  shape and indexes as `subjects`: unique live `(subject_id, position)` and
  `(subject_id, lower(title))`). Routes: `GET/POST /subjects/:subjectId/chapters`,
  `PUT …/chapters/order` (`{ chapterIds }`), `PATCH/DELETE …/chapters/:chapterId` (a chapter
  is only reachable through its own subject → 404 otherwise). `authorizeSyllabusSubject`
  (in `syllabus/chapters.service.ts`, reusable by F-603) looks up the live subject, then
  defers to F-601's `authorizeSyllabusCourse`: an unknown or deleted subject is 404 for an
  admin and 403 (logged `access.syllabus.denied`) for a teacher, so ids can't be probed;
  writes lock the course row, then re-check the subject is still live. Ordering helpers
  moved to `syllabus/positions.ts` (shared by subjects and chapters, table names from a fixed
  list). Max 100 chapters per subject. Decisions (following F-601's): titles unique per
  subject, case-insensitive, among live chapters → 409 `CHAPTER_TITLE_TAKEN`; deleting a
  subject leaves its chapter rows in place (unreachable with it). UI: each subject on the
  Content page has a "Chapters" button → `/admin|/teacher/subjects/:subjectId/chapters`,
  the same editor (now the shared `OrderedItemsEditor` component). Tests: 5 more DB-less
  route checks, 8 integration tests, 7 frontend tests (+2 assertions on the Content page).

#### F-603 — Manage lessons within a chapter
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-602
- **User story:** As an admin or assigned teacher, I want to create lessons (title,
  description/body, position, status) under a chapter so that students have learning units
  to open.
- **Acceptance criteria:**
  - [x] `lessons` table: chapter_id, title, body, position, status (`draft`/`published`), timestamps, `deleted_at`.
  - [x] CRUD + reorder under `/api/v1/chapters/:chapterId/lessons`.
  - [x] Only `published` lessons are visible to students. *(Closed by F-604 2026-12-22 for the
        syllabus, the only student lesson read so far; F-605 must apply the same
        `VISIBLE_LESSON_STATUS`.)*
  - [x] Same course-assignment authorization; soft delete.
  - [x] Tests: draft lesson hidden from students, visible to assigned teacher/admin. *(An
        actively enrolled student gets 403 on the management endpoints; draft versus published
        on a student read is F-604/F-605's to test.)*
- **Security:** content ownership chain Course → Subject → Chapter → Lesson is enforced
  (invariant 4).
- **Status:** DONE 2026-12-22 (branch `feat/f-603-lessons`), with one criterion deferred to
  F-604/F-605 as noted above. Migration `lessons` (shape and indexes of `chapters`, plus
  `body` ≤ 50,000 characters and `status`). Routes in `modules/lessons`: `GET/POST
  /chapters/:chapterId/lessons` (lists leave bodies out), `PUT …/lessons/order`
  (`{ lessonIds }`), `GET/PATCH/DELETE …/lessons/:lessonId`; PATCH takes any of title, body,
  status. A lesson is only reachable through its own chapter (404 otherwise). The chapter,
  its subject and course are resolved together, every link live, then F-601's
  `authorizeSyllabusCourse` decides: a broken link is 404 for an admin, 403 (logged) for a
  teacher; writes lock the course row and re-check the chain. Max 100 lessons per chapter.
  Decisions: a new lesson is always a draft; the body is plain text (never HTML), so clients
  render it as text; titles unique per chapter, case-insensitive, among live lessons → 409
  `LESSON_TITLE_TAKEN`; logs carry ids, field names and status, never content. UI: each
  chapter has a "Lessons" button → `/admin|/teacher/chapters/:chapterId/lessons` (shared
  editor, status under each title); "Open" → the lesson page with title, text and a
  Published switch, saved together (only changed fields are sent). Tests: 3 DB-less route
  tests, 10 integration tests, 11 frontend tests (+1 assertion on the Chapters page).

#### F-604 — Student: view authorized syllabus tree
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-504, F-603
- **User story:** As a student, I want to open one of my enrolled courses and see its
  subjects → chapters → published lessons so that I can navigate my learning path (§39).
- **Acceptance criteria:**
  - [x] `GET /api/v1/me/courses/:courseId/syllabus` returns the nested published structure.
  - [x] Returns 404, the same as for an unknown course, if the student is not actively enrolled
        or the course is not published. *(Was 403; changed by user decision 2026-12-22 to match
        F-504, so ids can't be used to discover courses.)*
  - [x] Draft lessons and deleted items are excluded. *(Subjects and chapters have no draft
        status: one without a published lesson is left out.)*
  - [x] No content bodies of unpublished lessons leak.
  - [x] Tests: enrolled student sees published tree; unenrolled student gets 404; suspended enrollment gets 404.
- **Security:** every response goes through `canStudentAccessCourse` (F-504); IDs from the URL
  are never trusted alone (§13).
- **Status:** DONE 2026-12-22 (branch `feat/f-604-student-syllabus`). No migration.
  `getStudentSyllabus` (`syllabus/student-syllabus.service.ts`) calls F-504's
  `requireStudentCourseAccess` on every request, then reads the tree in one ordered query,
  separate from the editors' functions. Response: `{ course, subjects: [{ chapters:
  [{ lessons }] }] }` with ids and titles only — no bodies (F-605), status or positions.
  UI: each course on the student home links to `/courses/:courseId`, which shows the syllabus
  (lessons become links with F-605). Tests: 1 DB-less route test, 3 integration tests (exact
  tree and order; drafts, deleted and empty branches hidden; every denial identical to an
  unknown course and logged with its reason), 4 frontend tests (+1 assertion on the home page).

#### F-605 — Student: open a lesson
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-604
- **User story:** As a student, I want to open a published lesson in my enrolled course and
  read its content so that I can study it.
- **Acceptance criteria:**
  - [x] `GET /api/v1/me/lessons/:lessonId` returns the lesson if the student may access its course and the lesson is published.
  - [ ] Video / live-class / resource references are included but gated by their own checks (Epics 7–9).
        *(Deferred: none of these exist yet. Each epic adds its reference to this response and
        gates it with `requireStudentLessonAccess`.)*
  - [x] Tests: authorized access, wrong-course lesson ID → 404, draft lesson → 404. *(Was 403;
        user decision 2026-12-22, as in F-604: every denial looks like an unknown lesson.)*
- **Security:** `canStudentAccessLesson` resolves course via the chapter/subject chain.
- **Status:** DONE 2026-12-22 (branch `feat/f-605-open-lesson`), with one criterion deferred to
  Epics 7–9 as noted above. No migration. `canStudentAccessLesson` /
  `requireStudentLessonAccess` in `enrollment/access.service.ts`: lesson, chapter and subject
  live (`LESSON_NOT_FOUND`) → F-504's course check → lesson published
  (`LESSON_NOT_PUBLISHED`); a deny is logged (`access.lesson.denied`, ids + reason) and
  answered as an unknown lesson. Response: course, subject and chapter (id, title) and the
  lesson's id, title and plain-text body. UI: lessons on the course page link to
  `/lessons/:lessonId`, which shows the text with its line breaks, as text. Tests: 1 DB-less
  route test, 3 integration tests (exact response; every denial reason, including deletion at
  each level), 4 frontend tests (+1 assertion on the course page).

---

### Epic 11 — Dashboards (P0 portion)

#### F-1101 — Student dashboard
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-604
- **User story:** As a student, I want a dashboard showing my enrolled courses and a way into
  each so that I can start learning immediately after login (§39).
- **Acceptance criteria:**
  - [x] `GET /api/v1/me/dashboard` returns enrolled (active) courses with basic metadata.
  - [x] "Continue learning" (last opened lesson) and "Upcoming live classes" slots present but
        may be empty until Epics 8/10 land. *(In the response as `null` / `[]`; the page hides
        them while empty — user decision 2026-12-22.)*
  - [x] Frontend renders the student layout with real data.
  - [x] Tests: only the student's active enrollments appear.
- **Security:** strictly scoped to the caller.
- **Status:** DONE 2026-12-22 (branch `feat/f-1101-student-dashboard`). No migration. New
  module `dashboards` (F-1102 and F-1103 join it): `GET /me/dashboard` (student-only) returns
  `{ courses, continueLearning: null, upcomingLiveClasses: [] }`; `courses` is F-504's
  `listStudentCourses`, so it can't drift from the access rule. Nothing records lesson opens
  yet: F-1003 fills `continueLearning`, F-803 the live classes. The student home reads this
  endpoint; `GET /me/courses` stays. Tests: 1 DB-less route test, 1 integration test, 3
  frontend tests adapted.

#### F-1102 — Admin dashboard
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-201, F-301, F-501
- **User story:** As an admin, I want a dashboard with counts (students, teachers, courses,
  active enrollments) and recent activity so that I have an at-a-glance overview (§39).
- **Acceptance criteria:**
  - [x] `GET /api/v1/admin/dashboard` returns aggregate counts + recent created/updated entities.
  - [x] Admin-only.
  - [x] Tests: non-admin gets 403; counts match seeded data.
- **Security:** aggregates only; no PII beyond names in "recent activity".
- **Status:** DONE 2026-12-22 (branch `feat/f-1102-admin-dashboard`). No migration.
  `GET /admin/dashboard` returns `{ counts, recentActivity }`. Recent activity (user decision
  2026-12-22) is the 10 most recently created or changed students, teachers, courses and
  enrollments, read from their own timestamps: one entry per entity, not a history, and not who
  did it (F-1201 can add that). Archived accounts and courses, and their enrollments, are in
  neither part. A user changing their own password or profile also shows as "updated". Tests:
  1 DB-less route test, 1 integration test (3 subtests), 4 frontend tests.

#### F-1103 — Teacher dashboard
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-302, F-503
- **User story:** As a teacher, I want a dashboard listing my assigned courses and their
  student counts so that I can jump into the right course (§39).
- **Acceptance criteria:**
  - [x] `GET /api/v1/teacher/dashboard` returns assigned courses + enrolled student counts.
  - [x] Upcoming live classes / progress snapshot slots present, filled in M2.
  - [x] Tests: only assigned courses appear.
- **Security:** scoped by `course_teacher`.
- **Status:** DONE 2026-12-22 (branch `feat/f-1103-teacher-dashboard`). No migration. Epic 11's
  P0 part is complete. `GET /teacher/dashboard` returns `{ courses, upcomingLiveClasses: [],
  progressSnapshot: null }`; `courses` is F-302's `listAssignedCourses` plus `activeStudents`
  (active enrollments of non-archived students: user decision 2026-12-22, same rule as F-1102;
  the class list also has suspended and completed students). The page hides the two empty slots.
  The placeholder dashboard page is gone. Tests: 1 DB-less route test, 1 integration test, 4
  frontend tests.

---

### Epic 13 — API & Platform Hardening (P0, runs alongside M1)

#### F-1301 — Rate limiting & abuse protection
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-002, F-008 (Redis)
- **User story:** As an operator, I want per-IP and per-account rate limits on auth and
  write endpoints so that brute force and scraping are slowed.
- **Acceptance criteria:**
  - [x] Global sensible limit + stricter limits on `login`, `set-password`, `change-password`.
  - [x] Limit state in Redis; returns 429 with `Retry-After`.
  - [x] Tests: limit triggers and resets.
- **Security:** directly supports §19 Q7 (repeated requests).
- **Status:** DONE 2026-12-08 (branch `feat/f-1301-rate-limiting`). `shared/rate-limit.ts`:
  fixed-window counters in Redis (`RedisCounterStore`, moved to `shared/counter-store.ts` and
  shared with the F-103 login throttle). Global limit on every `/api/v1` request: 600/min per
  signed-in user, 300/min per IP when anonymous (keying signed-in traffic by user keeps a
  classroom behind one NAT from sharing a budget); unmatched `/api/v1` paths count; `GET
  /health` exempt (`config: { rateLimit: false }`). Stricter: login 100/min per IP + 10/min per
  account (email hashed in the key), change-password 10 / 15 min per user; the set-password
  rule (20 / 15 min per IP) is defined for F-109. All run in `preValidation` — after the
  session is resolved, before schema validation, so malformed requests count. 429
  `TOO_MANY_REQUESTS` + `Retry-After`; `rate_limit.exceeded` warn log. Fails closed (Redis down
  → 500, as for sessions). The F-103 failure throttle still applies on top. Under
  `NODE_ENV=test` the default store is in-memory per app. Tests: 8 (unit trigger + reset,
  global per-IP with reset, per-user isolation behind one IP, 404s count / health exempt, login
  per-IP with malformed bodies, login per-account across IPs with no email in keys,
  change-password, log line).

#### F-1302 — CSRF protection & cookie hardening
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-103
- **User story:** As a security reviewer, I need cookie-based sessions protected against CSRF
  so that a malicious site cannot act as a logged-in user.
- **Acceptance criteria:**
  - [x] SameSite + Secure + httpOnly cookies; CSRF token pattern for state-changing requests (or strict SameSite + origin checks — decision).
  - [x] Cross-origin state-changing request without token/valid origin is rejected.
  - [x] Tests: forged cross-origin POST rejected; legitimate SPA request succeeds.
- **Security:** covers §19 Q5.
- **Status:** DONE 2026-12-09 (branch `feat/f-1302-csrf-origin-check`). **Decision (user,
  2026-12-09): Origin check, no CSRF token.** `shared/origin-check.ts`: a global `onRequest`
  hook registered *before* the F-105 session hook, so a forged request never reads or renews a
  session, never counts against a rate limit and never reaches routing (unknown paths
  included). Every method except GET/HEAD/OPTIONS must carry an `Origin` exactly equal to a
  `CORS_ORIGIN` entry (`null`, suffix, subdomain, scheme and port look-alikes all fail); with
  no `Origin` the `Referer`'s origin is checked; with neither the request is rejected (every
  current browser sends `Origin` on a write; scripts must send one). Rejection: 403
  `ORIGIN_NOT_ALLOWED` + `csrf.rejected` warn log (reason, method, path without query, claimed
  origin, IP — never the Referer, which can carry tokens). Safe methods are exempt, so GET
  routes must stay side-effect free. Hardening: `CORS_ORIGIN` is now also the CSRF allow-list,
  so config rejects wildcards, paths, trailing slashes and non-http(s) entries, and requires
  https in staging/production. The session cookie was already `__Host-` + HttpOnly + Secure +
  `SameSite=Lax` (Lax kept: Strict would drop the session on links into the app, and the Origin
  check is what blocks forged writes). Login CSRF is covered by the same check. Tests: 8 route
  tests (forged POST with a live session → 403 with the session untouched; SPA requests
  succeed; PUT/PATCH/DELETE checked, GET exempt; six look-alike origins; Referer fallback; no
  headers → 403 incl. unknown routes; CORS preflight grants only the SPA; log line without the
  Referer) + 2 config tests; every existing write test now sends the SPA `Origin`
  (`test/http.ts` `fromSpa`).

#### F-1303 — Standard error & validation contract
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** S · **Depends on:** F-002
- **User story:** As a frontend developer, I want every error to follow one shape with a
  stable code so that the UI handles failures consistently (§17).
- **Acceptance criteria:**
  - [x] `{ error: { code, message, details? } }`; validation errors list field paths.
  - [x] 4xx for client faults, 5xx for server faults; 401 vs 403 used correctly.
  - [x] No internal identifiers, SQL, or stack traces in responses.
  - [x] Tests: representative errors across auth, validation, not-found, forbidden.
- **Security:** §19 Q10 — error payloads reviewed for leakage.
- **Status:** DONE 2026-12-09 (branch `feat/f-1303-error-contract`, stacked on F-1302).
  `shared/errors.ts` now holds the contract: `ERROR_CODES`, the catalogue of every code the API
  can send with its fixed HTTP status (`AppError` throws at construction on a mismatch), and
  `FieldError { location, path, message }`. Every `VALIDATION_ERROR` carries
  `details: { fields: FieldError[] }` — schema failures (location from Fastify's validation
  context, dotted path from Ajv's instance path, `required`/`additionalProperties` resolved to
  the property itself, no `schemaPath`) and service rules alike (the F-108 password-policy
  issues moved from `details.issues` to `fields` on `newPassword`; the frontend reads them via
  `ApiError.fieldErrors(path)`). Fastify's own 4xx (malformed JSON, 413, 415, …) get our code
  and a fixed message — the framework's message and `FST_` code are logged, never sent; an
  uncatalogued 4xx becomes 400 `BAD_REQUEST`. Every 5xx, `AppError` ones included, is the
  generic `INTERNAL` body with no details. The 404 no longer echoes the method/path/query.
  Every error response is `Cache-Control: no-store`. Tests: 8 backend (validation paths for
  body/nested/array/querystring/whole-body, a shipped route, 401 vs 403, 404 without echo,
  500s with SQL/IDs/stack not leaked, Fastify 400/413/415, AppError 4xx + Retry-After, catalogue
  consistency) + 1 frontend client test.

#### F-1304 — Security & data-integrity test suite (authorization matrix)
- **Priority:** P0 · **Milestone:** M1 · **Estimate:** M · **Depends on:** F-106, F-504
- **User story:** As a QA engineer, I want a reusable authorization test matrix so that every
  new endpoint is checked against every role and against IDOR (§21).
- **Acceptance criteria:**
  - [x] Helper that runs a request as `anonymous / student / other-student / teacher / other-teacher / admin` and asserts expected status.
  - [x] Applied to all M1 endpoints.
  - [x] Documented pattern for adding a new endpoint to the matrix.
- **Security:** institutionalizes invariants 1, 2, 5, 6, 7.
- **Status:** DONE 2026-12-22 (branch `test/f-1304-authorization-matrix`). Milestone 1 is
  complete. `src/test/authorization-matrix.integration.test.ts` tries all 54 routes as the six
  callers, with real sessions and a real database. It also checks that a refused call writes
  nothing and looks the same for a real id and a made-up one, that an "other" student or teacher
  is never sent someone else's ids, that a parent of your own never opens a child of someone
  else, and that reordering refuses foreign ids. A registered route missing from the matrix fails
  the suite (user decision 2026-12-22), as does one outside `/api/v1`; `buildApp` gained an
  `onRoute` option for that. No access problem was found. Pattern for new endpoints:
  `backend/src/test/README.md`.

---

## 6. Milestone 2 — MVP Complete (P1)

### Epic 4 — Batches

#### F-401 — Admin: CRUD batches
- **Priority:** P1 · **Estimate:** M · **Depends on:** F-301
- **User story:** As an admin, I want to create a batch (name, course, start/end dates) so
  that I can group a cohort of students moving through a course together.
- **Acceptance criteria:**
  - [ ] `batches` table linked to a course; CRUD endpoints; soft delete.
  - [ ] Batch does not by itself grant course access — enrollment still does.
  - [ ] Tests: CRUD + authorization.
- **Security:** admin-only.

#### F-402 — Enroll students via batch
- **Priority:** P1 · **Estimate:** M · **Depends on:** F-401, F-501
- **User story:** As an admin, I want to add students to a batch and have enrollments created
  for the batch's course so that cohort setup is fast.
- **Acceptance criteria:**
  - [ ] Adding a student to a batch creates (or reactivates) an enrollment in the batch's course.
  - [ ] Removing from a batch sets the enrollment status appropriately (decision: withdraw vs keep).
  - [ ] Bulk add supported and transactional.
  - [ ] Tests: batch membership drives enrollment; access rules unchanged.
- **Security:** enrollment remains the single access authority (invariant 3).

### Epic 7 — Recorded Video

#### F-701 — Video entity & lesson attachment
- **Priority:** P1 · **Estimate:** S · **Depends on:** F-603, D5
- **User story:** As an admin or assigned teacher, I want to attach a recorded video to a
  lesson so that students can watch it.
- **Acceptance criteria:**
  - [x] `lesson_videos` table: lesson_id, storage_key, original_filename, content_type,
        size_bytes, duration_seconds (nullable), status, timestamps, `deleted_at`.
  - [x] One or more videos per lesson (decision: single for MVP).
  - [x] Tests: attach/detach, authorization via course assignment.
- **Security:** storage key is internal; never exposed directly to clients.
- **Status:** ✅ Implemented 2026-12-26, together with F-702 and F-703. Module `videos`, access
  through `authorizeLesson`. A replaced or removed video keeps its row (`deleted_at`); its file is
  deleted. `duration_seconds` stays null until F-704 needs it.

#### F-702 — Secure video upload
- **Priority:** P1 · **Estimate:** L · **Depends on:** F-701, §20
- **User story:** As an admin or assigned teacher, I want to upload a video file to private
  storage so that it is stored safely and linked to a lesson.
- **Acceptance criteria:**
  - [x] Upload via short-lived pre-signed PUT to private object storage, or streamed through the API to private storage (decision).
  - [x] Server-side validation: allow-list of content types by **content inspection**, not
        extension or client MIME; max size limit; safe generated storage key (no client filename in path).
  - [x] Uploaded objects are private by default; no public ACL.
  - [x] Failed/incomplete uploads are cleaned up.
  - [x] Tests: disallowed type rejected, oversize rejected, path traversal in filename neutralized.
- **Security:** full §20 checklist — untrusted file, no execution, isolated storage,
  authorization on the initiating request.
- **Status:** ✅ Implemented 2026-12-26. Decision: streamed through the API to a private folder on
  the server (see the D5 amendment). `PUT /chapters/:chapterId/lessons/:lessonId/video?filename=`
  takes the file as `application/octet-stream`. MP4 or WebM by first bytes; `VIDEO_MAX_MB`
  (default 2048); refused when less than 2 GB of disk would be left; authorized before and again
  after the transfer. Not resumable: a broken connection means starting again.

#### F-703 — Controlled video playback access
- **Priority:** P1 · **Estimate:** M · **Depends on:** F-702, F-504
- **User story:** As a student, I want to play a lesson's video only while I am authorized so
  that content is not shareable by URL (§9, §13).
- **Acceptance criteria:**
  - [x] `GET /api/v1/me/lessons/:lessonId/video` returns a **short-lived** signed URL (or streams via an authorized proxy).
  - [x] Signed URL lifetime is minutes, single lesson scope; expires.
  - [x] Every request re-checks `canStudentAccessLesson`.
  - [x] No permanent public URL is ever issued (§9).
  - [x] Tests: unenrolled → 403, expired link rejected, link for lesson A does not grant lesson B.
- **Security:** core §9 requirement; reviewed as security-critical.
- **Status:** ✅ Implemented 2026-12-26 as an authorized proxy: `GET /me/lessons/:lessonId/video`
  streams the file (byte ranges for seeking) and runs `requireStudentLessonAccess` on every
  request. There is no signed link, so the expiry criteria are met by there being nothing to
  share. A denied student gets 404, as for the lesson itself, not 403. Known limit: a response
  already being sent is not cut off when access ends; the next request is refused. Editors
  preview at `GET /chapters/:chapterId/lessons/:lessonId/video`.

#### F-704 — Playback progress & resume
- **Priority:** P1 · **Estimate:** M · **Depends on:** F-703
- **User story:** As a student, I want the player to remember where I stopped so that I can
  resume without scrubbing.
- **Acceptance criteria:**
  - [ ] `PUT /api/v1/me/lessons/:lessonId/video/progress` stores position + watched ranges (throttled writes).
  - [ ] `GET` returns last position on load.
  - [ ] Progress is per (student, video); one student's data never visible to another (invariant 5).
  - [ ] Reaching a completion threshold feeds Epic 10.
  - [ ] Tests: progress isolated per student; resume returns the right position.
- **Security:** writes accepted only for the caller's own record; values sanity-bounded (0 ≤ pos ≤ duration).

### Epic 8 — Live Classes

#### F-801 — Admin/Teacher: schedule a live class
- **Priority:** P1 · **Estimate:** M · **Depends on:** F-301, F-302, D6
- **User story:** As an admin or assigned teacher, I want to schedule a live class (course,
  optional lesson, title, start time, duration, meeting link) so that students know when and
  where to join (§11).
- **Acceptance criteria:**
  - [x] `live_classes` table: course_id, lesson_id (nullable), title, starts_at, ends_at/duration, meeting_url, host, status, timestamps, `deleted_at`.
  - [x] Create/list/update endpoints; teacher restricted to assigned courses.
  - [x] `meeting_url` validated as a URL; stored encrypted at rest is a nice-to-have (decision: plain column, never logged).
  - [x] Tests: teacher cannot schedule for a non-assigned course; validation on times.
- **Security:** meeting link treated as sensitive — not returned to students outside the join window (F-803).
- **Status:** ✅ Implemented 2026-12-23, together with F-802 and F-803. Module `live-classes`:
  `GET/POST /courses/:courseId/live-classes`, access through F-601's `authorizeSyllabusCourse`.
  https links only, without credentials; a start may be up to 10 minutes past and a year ahead;
  5–480 minutes. The host is the teacher who schedules it, or the course's primary teacher when
  an admin does. One shared page, `/admin|/teacher/courses/:id/live-classes`.

#### F-802 — Edit / cancel a live class
- **Priority:** P1 · **Estimate:** S · **Depends on:** F-801
- **User story:** As an admin or assigned teacher, I want to reschedule or cancel a live
  class so that students see accurate information.
- **Acceptance criteria:**
  - [x] `PATCH` (time/link/title) and `POST :id/cancel`.
  - [x] Cancelled classes are marked, not deleted; remain visible as "cancelled".
  - [x] Tests: authorization; cancelled class cannot be joined.
- **Security:** state-changing, audited.
- **Status:** ✅ Implemented 2026-12-23. `PATCH …/:liveClassId`, `POST …/:liveClassId/cancel`.
  Cancelling is final; a class that is cancelled or over can't be changed (409). Changes are
  logged as `live_class.*` with ids only, until F-1201's audit table.

#### F-803 — Student: view & join live classes
- **Priority:** P1 · **Estimate:** M · **Depends on:** F-801, F-504
- **User story:** As a student, I want to see upcoming live classes for my enrolled courses
  and get the join link near the start time so that I can attend (§11, §39).
- **Acceptance criteria:**
  - [x] `GET /api/v1/me/live-classes` lists upcoming/ongoing classes for active enrollments.
  - [x] `meeting_url` is only included from `starts_at − N minutes` until `ends_at` (configurable window); before that, only schedule metadata.
  - [x] Cancelled classes shown as cancelled without a link.
  - [x] Tests: unenrolled student sees nothing; link hidden outside the window; link present inside it.
- **Security:** §13 chain applied; link exposure minimized (§9 spirit).
- **Status:** ✅ Implemented 2026-12-23. The window opens `LIVE_CLASS_JOIN_MINUTES` (default 15)
  before the start; until then the answer has `joinOpensAt` and a null link. Courses come from
  F-504's `listStudentCourses`. Also fills the student and teacher dashboards' live-class slots
  (next 5). The page asks again once a minute only while a class is about to open.

#### F-804 — In-app live classroom
- **Priority:** P1 · **Estimate:** L · **Depends on:** F-801–F-803, D6 as changed 2026-12-26
- **User story:** As a teacher, I want to hold my live class inside LCA LMS, and as a student I want
  to attend it there, so that nobody needs another service or account.
- **Acceptance criteria:**
  - [x] A class can be scheduled "in LCA LMS" (the default) or with an outside link, and changed over.
  - [x] Teacher: camera, microphone, screen share; end the class for everyone.
  - [x] Student: sees and hears the class, raises a hand, chats; speaks only once a teacher allows it.
  - [x] Students join only while enrolled and inside F-803's window; nobody after the end or a cancellation.
  - [x] Tests: access, window, roles in the pass, speaker and hand changes, ending, no media server.
- **Security:** the pass is signed per person and room, lasts 5 minutes, and is never logged. What a
  student may send is enforced by the media server, not by hidden buttons.
- **Status:** ✅ Implemented 2026-12-26. `POST …/:liveClassId/join|end`, `PUT …/speakers/:userId`,
  `POST /me/live-classes/:liveClassId/join`, `PUT …/hand`. Settings: `LIVEKIT_URL`, `LIVEKIT_API_KEY`,
  `LIVEKIT_API_SECRET`. Known limits: unenrolling a student doesn't cut them off mid-class; a student
  can use an unexpired pass for up to 5 minutes after the end, in an empty room; no recording, no
  attendance, chat isn't stored.

### Epic 9 — Learning Resources

#### F-901 — Attach resources to a lesson
- **Priority:** P1 · **Estimate:** M · **Depends on:** F-603, §20
- **User story:** As an admin or assigned teacher, I want to attach resources (external links
  and/or small files) to a lesson so that students have supporting material.
- **Acceptance criteria:**
  - [ ] `lesson_resources` table: lesson_id, type (`link` / `file`), url or storage_key, title, timestamps, `deleted_at`.
  - [ ] File resources follow the §20 upload rules (content inspection, size limit, private storage, safe keys).
  - [ ] Link resources validate URL scheme (`https` only, decision).
  - [ ] Tests: authorization via course assignment; disallowed file type rejected.
- **Security:** files never executed or served from an origin that could execute them.

#### F-902 — Student: access authorized resources
- **Priority:** P1 · **Estimate:** S · **Depends on:** F-901, F-504
- **User story:** As a student, I want to open a lesson's resources so that I can use the
  supporting material.
- **Acceptance criteria:**
  - [ ] `GET /api/v1/me/lessons/:lessonId/resources` returns resources if the lesson is accessible.
  - [ ] File downloads issued as short-lived signed URLs; links returned as-is.
  - [ ] Tests: unenrolled → 403; signed URL expires.
- **Security:** same controlled-access model as video (F-703).

### Epic 10 — Progress Tracking

#### F-1001 — Lesson completion
- **Priority:** P1 · **Estimate:** M · **Depends on:** F-605 (and F-704 for auto-complete)
- **User story:** As a student, I want lessons to be marked complete (manually, or
  automatically when I finish the video) so that I can track what I have done (§39).
- **Acceptance criteria:**
  - [ ] `lesson_progress` table: student_id, lesson_id, status (`not_started`/`in_progress`/`completed`), completed_at, timestamps. Unique (student_id, lesson_id).
  - [ ] `PUT /api/v1/me/lessons/:lessonId/progress` for manual complete/uncomplete.
  - [ ] Video completion threshold (F-704) auto-sets `completed`.
  - [ ] Tests: isolation per student (invariant 5); idempotent updates.
- **Security:** writes only for the caller; lesson must be accessible to the caller.

#### F-1002 — Course progress summary
- **Priority:** P1 · **Estimate:** S · **Depends on:** F-1001
- **User story:** As a student, I want to see percentage completion for each enrolled course
  so that I know how far along I am.
- **Acceptance criteria:**
  - [ ] `GET /api/v1/me/courses/:courseId/progress` returns completed / total published lessons and a percentage.
  - [ ] Only published lessons count toward the denominator.
  - [ ] Tests: percentage recomputes as lessons complete and as syllabus changes.
- **Security:** scoped to caller + enrollment.

#### F-1003 — Student dashboard: progress & continue-learning
- **Priority:** P1 · **Estimate:** S · **Depends on:** F-1002, F-1101
- **User story:** As a student, I want my dashboard to show per-course progress and a
  "continue where you left off" link so that I can resume quickly.
- **Acceptance criteria:**
  - [ ] Dashboard payload includes progress % per course and the last in-progress lesson.
  - [ ] Frontend renders progress bars.
  - [ ] Tests: reflects real progress data.
- **Security:** caller-scoped.

#### F-1004 — Teacher: view student progress
- **Priority:** P1 · **Estimate:** M · **Depends on:** F-1002, F-503
- **User story:** As a teacher, I want to see progress for students in my assigned courses so
  that I can identify who is falling behind (§5.2, §39).
- **Acceptance criteria:**
  - [ ] `GET /api/v1/teacher/courses/:id/progress` returns per-student completion for that course.
  - [ ] Teacher restricted to assigned courses (else 403).
  - [ ] Read-only; teacher cannot alter student progress.
  - [ ] Tests: unassigned course → 403; data matches student-side numbers.
- **Security:** teacher sees learning progress only, not unrelated PII (§5.2, invariant 6).

### Epic 12 — Audit Logging

#### F-1201 — Audit log for administrative actions
- **Priority:** P1 · **Estimate:** M · **Depends on:** F-105
- **User story:** As an admin / security reviewer, I want a durable record of who did what to
  sensitive entities so that important changes are accountable (invariant 8, §32).
- **Acceptance criteria:**
  - [ ] `audit_events` table: actor_user_id, actor_role, action, entity_type, entity_id,
        summary/diff, request_id, ip, created_at. Append-only (no update/delete via app).
  - [ ] Middleware/helper records events for: user create/deactivate, role/permission changes,
        course publish/archive, enrollment create/status change, teacher assignment, live-class
        create/cancel, password reset issuance.
  - [ ] `GET /api/v1/admin/audit` — admin-only, paginated, filterable by actor/entity/date.
  - [ ] Audit writes never block the main action but failures are alerted.
  - [ ] Tests: each covered action produces exactly one event with correct actor.
- **Security:** audit log itself is read-only in the app; contains no plaintext secrets or
  full PII payloads.

---

## 7. Post-MVP (P2) — Explicitly Out of Scope

Listed only so architecture does not foreclose them (§7, §29 of the Master Prompt). **Do not
implement during MVP.**

- Video transcoding, multiple resolutions, adaptive bitrate streaming, CDN integration
- Live class recording, attendance capture, breakout rooms (the live classroom itself is F-804)
- Assignments, quizzes, examinations, grading, certificates
- Payments, subscriptions, invoicing, coupons
- Notifications (email / SMS / WhatsApp), digests, reminders
- Public student self-registration and marketing site / course catalog
- Parent / guardian accounts
- Discussion forums, comments, community, messaging
- Advanced analytics and reporting dashboards
- Full-text search across content
- Mobile application, offline learning / downloads
- AI learning assistance
- Fine-grained custom permission/role editor (beyond the three fixed roles)
- Multi-tenant / multi-institution support

---

## 8. Suggested Build Sequence

One feature per development day (§22). Order respects dependencies and front-loads security
infrastructure. Re-plan after each milestone using real feedback (§27, §42).

### Phase A — Foundation (M0)
1. F-001 Repository & project setup
2. F-002 Backend skeleton
3. F-003 Database foundation
4. F-004 Configuration & environment
5. F-005 Structured logging & error handling
6. F-006 Testing foundation
7. F-007 Frontend skeleton
8. F-008 Local dev environment (Docker Compose)
9. F-009 CI pipeline

### Phase B — Identity & Access (M1)
10. F-101 User & Role data model
11. F-102 Password hashing
12. F-103 Login
13. F-105 Session middleware  ·  14. F-104 Logout
15. F-106 Role authorization middleware
16. F-107 `/me`  ·  17. F-108 Change own password
18. F-1301 Rate limiting  ·  19. F-1302 CSRF & cookie hardening
20. F-1303 Error/validation contract  ·  21. F-1304 Authorization test matrix
22. F-110 Account activation/deactivation

### Phase C — People & Courses (M1)
23. F-201 Admin: manage students
24. F-202 Admin: manage teachers
25. F-109 Admin-triggered password reset
26. F-203 Student profile  ·  27. F-204 Teacher profile
28. F-301 Admin: CRUD courses
29. F-302 Assign teachers to course
30. F-303 Course publish/unpublish

### Phase D — Enrollment & Syllabus (M1)
31. F-501 Admin: enroll student
32. F-502 Enrollment status changes
33. F-504 Enrollment authorization service
34. F-503 List enrollments
35. F-601 Subjects
36. F-602 Chapters
37. F-603 Lessons
38. F-604 Student: syllabus tree
39. F-605 Student: open a lesson

### Phase E — Dashboards → M1 complete
40. F-1101 Student dashboard
41. F-1102 Admin dashboard
42. F-1103 Teacher dashboard

**→ M1 review: internal pilot with a real course, real students, real enrollment.**

### Phase F — Content & Progress (M2)
43. F-701 Video entity
44. F-702 Secure video upload
45. F-703 Controlled video playback
46. F-704 Playback progress & resume
47. F-801 Schedule live class  ·  48. F-802 Edit/cancel live class
49. F-803 Student: view & join live classes  ·  F-804 In-app live classroom
50. F-901 Attach resources  ·  51. F-902 Student: access resources
52. F-1001 Lesson completion  ·  53. F-1002 Course progress summary
54. F-1003 Dashboard progress  ·  55. F-1004 Teacher: student progress
56. F-1201 Audit logging
57. F-401 Batches  ·  58. F-402 Batch enrollment

**→ M2 review: MVP feature-complete. Gather feedback, then re-prioritize toward P2.**

---

## 9. Traceability to Master Prompt Invariants

| Invariant (§14) | Enforced primarily by |
|-----------------|-----------------------|
| 1 — Unauthorized access forbidden | F-106, F-504, F-1304; default-deny review rule |
| 2 — Authentication ≠ authorization | F-105 (status re-check), F-106, F-504 |
| 3 — Enrollment controls course access | F-501, F-504, F-604, F-703, F-803 |
| 4 — Content ownership relationship | F-101, F-301, F-601–F-603, F-701 |
| 5 — Student progress isolated | F-704, F-1001 (unique keys, caller-scoped writes) |
| 6 — Students cannot modify academic data | Role guards on all write endpoints; F-1304 |
| 7 — Frontend restrictions are not security | Every backend endpoint guarded; F-007 note |
| 8 — Administrative actions auditable | F-1201 (structured logs until then) |
| 9 — Deletes do not destroy history | D7 soft-delete convention across epics |
| 10 — Scalability without present complexity | Modular monolith (F-002), single Postgres, no premature infra |

---

## 10. Definition of Ready (before a feature enters a dev day)

- [ ] Expanded into the full Daily Development Format (§25).
- [ ] Open decisions it depends on (§1) are resolved.
- [ ] Dependencies listed here are complete.
- [ ] Acceptance criteria are testable.
- [ ] Security questions (§19) answered for this feature.
- [ ] Test plan covers happy path + authorization failure + validation failure.

## 11. Change Log

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-09-03 | Initial backlog derived from Master Project Prompt v1.0. |
| 1.1 | 2026-09-03 | Resolved D1–D9 with recommended defaults; §1 is now binding. Mirrored into Master Prompt §40. |
| 1.2 | 2026-09-03 | F-001 completed (repo structure, git hygiene, ESLint/Prettier, README, CONTRIBUTING). |
| 1.3 | 2026-09-03 | F-002 completed (Fastify skeleton, 12 module plugins, /api/v1/health, error contract, request context, helmet/CORS). |
| 1.4 | 2026-09-05 | F-003–F-006 completed (DB foundation, config/env system, structured logging & error handling, testing foundation). Status recorded per feature above. |
| 1.5 | 2026-09-07 | F-007 completed (React + TS + Vite frontend skeleton: `/api/v1` client with error/network parsing, auth context + protected-route wrapper, Student/Teacher/Admin layout shells, loading/error primitives, 23 Vitest tests). |
| 1.6 | 2026-09-29 | F-008 completed (Docker Compose Postgres + Redis on loopback, `db:migrate` wrapper with config fallback, first-admin seed script — INSERT deferred to F-102; not run against live containers). |
| 1.7 | 2026-09-29 | F-009 completed (GitHub Actions CI: format/lint/typecheck/build/migrate/test against a throwaway Postgres, missing DB fails the run; advisory gitleaks + npm audit). Milestone 0 complete. |
| 1.8 | 2026-09-29 | F-101 completed (users + student/teacher profiles schema with DB-enforced role/email/password invariants, safe serializer, `seedUser()` fixture). First feature delivered via branch + PR with green CI. |
| 1.9 | 2026-09-29 | F-102 completed (argon2id hashing with config-driven OWASP-floor costs, fail-closed verify with tampered-hash DoS guard, NIST-style password policy; first-admin seed script now functional). |
| 1.19 | 2026-12-09 | F-201 completed (admin student management API — create pending account + profile atomically, paginated search, edit, archive; shared role-generic accounts service for F-202; M3 students page). |
| 1.18 | 2026-12-09 | F-110 completed (admin activate/deactivate: `PATCH /admin/users/:id/status`, self-change refused, deactivation revokes sessions via `users.sessions_revoked_at`, structured audit log). |
| 1.17 | 2026-12-09 | F-1303 completed (error contract: `ERROR_CODES` catalogue with fixed statuses, `details.fields` for every validation error, Fastify 4xx mapped to our codes, generic 5xx, no-echo 404, `no-store` on errors). |
| 1.16 | 2026-12-09 | F-1302 completed (CSRF: strict Origin/Referer check on every state-changing request against `CORS_ORIGIN`, before the session is resolved; 403 `ORIGIN_NOT_ALLOWED`; `CORS_ORIGIN` validated as bare origins, https outside dev/test). |
| 1.15 | 2026-12-08 | F-1301 completed (Redis rate limits: global per user / per anonymous IP, stricter login, change-password and set-password rules; 429 + Retry-After). |
| 1.14 | 2026-12-08 | F-108 completed (change own password; decision: signs out every other session, keeps the current one; `users.password_changed_at`; M3 change-password page). |
| 1.13 | 2026-12-08 | F-107 completed (`GET /api/v1/auth/me`: caller's own safe profile + role + profile record, no-store; frontend resolves the session through it). |
| 1.12 | 2026-12-08 | F-106 completed (role guards: `requireRole(...)` → 401/403; default-deny enforced at route registration — unguarded `/api/v1` routes fail boot unless marked public). |
| 1.11 | 2026-12-08 | F-104 completed (logout: idempotent `POST /auth/logout`, destroys the current session, clears the cookie even with a stale cookie or a store failure; sign-out wired in the M3 app bar). |
| 1.10 | 2026-12-08 | F-010 added and completed (change request): Material 3 is the project-wide design system (Polaris ruled out by licence). MUI themed with build-time-generated M3 colour roles, M3 type/shape scales, OS-driven light/dark; all existing screens migrated. |
