# backend/src/modules/auth/

Authentication. So far: password hashing and policy (F-102), login with server-side sessions
(F-103), the session middleware (F-105) and logout (F-104).

## Password hashing (`password.ts`)

| Function                         | Use                                                                                                                                                                          |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hashPassword(password)`         | argon2id hash (PHC string with its own salt and parameters) to store in `users.password_hash`.                                                                               |
| `verifyPassword(hash, password)` | `true` only on a match. Never throws: a `null` hash (a `pending` user), a malformed or tampered hash, a non-argon2id hash, or input over 1024 characters all return `false`. |
| `needsRehash(hash)`              | `true` when the stored hash used different costs than the current config. Login (F-103) should re-hash and store after a successful verify.                                  |

- **Algorithm:** argon2id via [`argon2`](https://github.com/ranisalt/node-argon2), not custom crypto (Master Prompt §12).
- **Costs:** `PASSWORD_HASH_MEMORY_KIB` / `PASSWORD_HASH_TIME_COST` / `PASSWORD_HASH_PARALLELISM`.
  The defaults are the OWASP minimum profile (19 MiB, t=2, p=1). Staging and production refuse
  anything below that. Development and test may go lower.
- **Stored-hash guard:** argon2 trusts the parameters inside a hash. `verifyPassword` rejects
  hashes asking for more than the config maximums (1 GiB, t=10, p=16), so a tampered row can't
  turn one login into a memory-exhaustion attack.
- **Normalization:** passwords are NFKC-normalized before hashing and verifying (NIST SP 800-63B),
  so the same passphrase typed on different platforms matches.
- **No pepper yet.** A server-side secret (argon2 `secret`) would need a key-management decision.
  Noted as future hardening.

## Password policy (`validatePasswordPolicy`)

Applied whenever a password is **set** (admin seed now; change-password F-108 and set-password
F-109 next). It isn't applied at login, where only `verifyPassword` runs. The rules follow
NIST SP 800-63B:

| Rule                                                                           | Why                                                                     |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| 12–128 characters (Unicode code points, after NFKC)                            | Length is the strongest factor; the cap bounds work per request.        |
| **No** composition rules (upper/digit/symbol)                                  | NIST: they push users to predictable patterns. Passphrases are welcome. |
| Not a single repeated character                                                | Trivially guessable.                                                    |
| Not in the built-in common-password list                                       | Stops the most obvious choices that still meet the length rule.         |
| Must not contain the email local part (≥ 3 chars) or any name part (≥ 4 chars) | Context-specific words are among the first things an attacker tries.    |
| No control characters; not whitespace-only                                     | Avoids invisible or unenterable passwords.                              |

It returns **every** issue at once. Issues describe the rule and never echo the password.

**Future:** check against a breached-password corpus (e.g. HIBP k-anonymity range API) once an
outbound-network decision exists.

## Login (`POST /api/v1/auth/login`, F-103)

Body `{ email, password }`; any other field (e.g. `role`) is stripped by schema validation.
`200 { user: { id, fullName, role } }` plus the session cookie, with `Cache-Control: no-store`.

| Outcome                                                                   | Response                                      |
| ------------------------------------------------------------------------- | --------------------------------------------- |
| Correct password, `active`, not soft-deleted                              | 200 + cookie                                  |
| Unknown email, wrong password, `pending`/`inactive`/soft-deleted, no hash | 401 `INVALID_CREDENTIALS`, no body difference |
| Over the throttle budget (checked before the password)                    | 429 `TOO_MANY_REQUESTS` + `Retry-After`       |
| Malformed body                                                            | 400 `VALIDATION_ERROR`                        |

- **No enumeration:** every non-throttled attempt runs one argon2 verify, against a dummy hash
  (current cost parameters, computed at startup) when the account doesn't exist or has no
  password. Account status is checked only after the password.
- **Rehash on login:** a hash made with outdated costs is replaced after a successful verify
  (best-effort; guarded so a concurrent password change wins).
- **Logging:** `auth.login.failed` with `reason` and the resolved `userId` (or null) and IP —
  never the password or the submitted email. `auth.login.succeeded`, `auth.login.throttled`.

### Sessions (`session.store.ts`, D2)

- ID: 32 random bytes, base64url. Redis key: `session:<sha256(id)>`, so stored keys aren't
  usable cookies.
- Value: `{ userId, role, createdAt, lastSeenAt, absoluteExpiresAt }`. Role is a snapshot; F-105
  re-reads the user on every request.
- Idle timeout 12h (the Redis TTL, slid by F-105). Absolute lifetime 7d (`absoluteExpiresAt`,
  enforced by F-105).
- Login destroys any session the browser already presented (fixation) and always issues a new ID.
- Cookie `__Host-lca_sid`: `HttpOnly; Secure; SameSite=Lax; Path=/`, no `Domain`, `Max-Age` 7d.
  `SESSION_COOKIE_SECURE=false` (development/test only) drops `Secure` and the prefix (`lca_sid`).

### Throttling (`login-throttle.ts`)

Fixed 15-minute windows in Redis (`login-throttle:account:<sha256(email)>`,
`login-throttle:ip:<ip>`). Every attempt is counted atomically **before** the password check,
so parallel guesses can't race the counter; a successful login clears the account counter and
refunds its IP attempt, so both budgets effectively count failures.

- **Per account:** 5 failures, then 429 for the rest of the window — even with the right
  password. Unknown emails are counted the same way.
- **Per IP:** 50 failures. Generous because a classroom shares one NAT address; successful logins
  never spend it.
- Nothing locks permanently (that would let an attacker lock real users out).
- `request.ip` honours `X-Forwarded-For` only per `TRUST_PROXY` (default off). Behind a reverse
  proxy, set it to the hop count or the proxy's addresses, or every client shares the proxy's IP.

Redis down → login fails closed with a 500 (one quick retry, no unbounded queueing).

## Session middleware (`session.middleware.ts`, F-105)

`resolveSession` is a global `onRequest` hook; `requireAuth` is the `preHandler` a protected
route opts into (401 `UNAUTHORIZED` when there is no user). To restrict by role, use
`requireRole(...)` instead (see Authorization below).

```ts
app.get('/me', { preHandler: requireAuth }, (request) => request.user);
```

Per request with a session cookie:

1. Session not in the store (idle-expired, logged out, forged) → unauthenticated.
2. Past `absoluteExpiresAt` (7d) → session destroyed, however active it was.
3. User re-read from Postgres: missing, not `active`, or soft-deleted → session destroyed.
   Deactivation therefore takes effect on the very next request, and reactivating doesn't
   revive the old session. Role and status always come from the row, not the session.
4. Otherwise `request.user = { id, role, status }` and the idle TTL slides
   (`touch`, written at most once per 60s, never past the absolute expiry, never reviving a
   destroyed session).

A cookie that doesn't resolve is cleared, and `auth.session.rejected` is logged with a reason.
Public routes still answer. No cookie means no Redis or database work. Redis or Postgres
errors propagate as a 500 (fail closed).

Tests inject a clock via `buildApp({ services: { clock } })`, and `MemorySessionStore` takes the
same clock, so idle and absolute expiry can be stepped through without waiting.

## Logout (`POST /api/v1/auth/logout`, F-104)

- No body, no `requireAuth`: a stale, expired or forged cookie can still log out. Whatever
  session ID the browser presents is destroyed (a no-op if it's already gone) and the cookie
  is cleared (`clearSessionCookie`, shared with the middleware).
- Always `204 No Content` + `Cache-Control: no-store`, so it never reveals whether a session
  existed. Calling it twice is harmless.
- Ends **this** session only; the user's other devices stay signed in ("sign out everywhere"
  is not in MVP).
- The cookie is cleared before the store call, so if Redis is down the browser still drops it
  — but the response is a 500, not a false "logged out", because the server copy survives
  until its idle timeout.
- Logs `auth.logout` with `userId` (when the session was valid) and `hadSession`; never the
  session ID.
- CSRF: the cookie is `SameSite=Lax`, so browsers don't send it on cross-site POSTs, and
  F-1302's Origin check (`shared/origin-check.ts`) rejects any state-changing request whose
  `Origin`/`Referer` isn't in `CORS_ORIGIN` before the session is even read.

## Authorization (`authorize.ts`, F-106)

Every route under `/api/v1` must declare who may call it, or the app refuses to boot:

```ts
app.get('/admin/users', { preHandler: requireRole('admin') }, handler);
app.get('/teacher/batches', { preHandler: requireRole('teacher', 'admin') }, handler);
app.get('/me/profile', { preHandler: requireAuth }, handler); // any signed-in role
app.get('/health', { config: { access: 'public' } }, handler); // no session needed
```

- `requireRole(...)`: 401 `UNAUTHORIZED` with no user, 403 `FORBIDDEN` when the role isn't
  listed. The message doesn't name the roles that would pass; the `auth.forbidden` warn log
  carries `userId`, `role` and `allowedRoles`. The role is the one `resolveSession` re-read from
  the users row on this request. An empty or unknown role list throws when the route is defined.
- Object-level checks (enrollment, ownership) go after the role guard in the same array, so
  they only ever run for an authenticated caller with a permitted role:
  `{ preHandler: [requireRole('teacher', 'admin'), requireBatchAccess] }`.
- **Default-deny is enforced.** An `onRoute` hook (`enforceRouteGuards`, wired in `app.ts`)
  throws for any `/api/v1` route whose `preHandler` has neither `requireAuth` nor
  `requireRole(...)` and that isn't marked `config: { access: 'public' }`. A plain preHandler
  doesn't count: guards are recognised by a marker (`access-guard.ts`), not by position.
  Today's public routes: `GET /health`, `POST /auth/login`, `POST /auth/logout`,
  `POST /auth/set-password`.
- **Every route is also in the authorization matrix** (F-1304), which fails when one is
  missing: see `src/test/README.md`.

## Current user (`GET /api/v1/auth/me`, F-107)

Behind `requireAuth`. Takes no parameters: the user id comes only from the session, so it can
never return anyone else's record.

```json
{
  "user": {
    "id": "…",
    "email": "…",
    "fullName": "…",
    "role": "student",
    "status": "active",
    "createdAt": "…",
    "updatedAt": "…"
  },
  "profile": { "phone": null }
}
```

- `profile` is the student/teacher profile, `null` for admins.
- `password_hash` is never selected (`me.service.ts` lists its columns), the body goes through
  `toPublicUser`, and the route's response schema drops any property it doesn't list.
- `Cache-Control: no-store`. 401 with no session, or if the row was soft-deleted between the
  session check and the read.

## Change password (`POST /api/v1/auth/change-password`, F-108)

Body `{ currentPassword, newPassword }`, behind `requireAuth`. 204 + `no-store` on success.

1. **Throttle:** shares the login per-account counter (5 failures / 15 min → 429 +
   `Retry-After`). Guessing the current password here is the same attack as at login.
2. **Current password** must verify → otherwise 400 `INVALID_CURRENT_PASSWORD`, nothing changes.
3. **Policy:** `validatePasswordPolicy` with the account's email and name as context, and the
   new password must differ → otherwise 400 `VALIDATION_ERROR` with `details.issues`.
4. **Write:** one `UPDATE … WHERE password_hash = <old>` sets the new hash and
   `password_changed_at`; if a concurrent change won, 409.
5. **Sessions (decision 2026-12-08):** every other device is signed out — `resolveSession`
   rejects any session whose `createdAt` is before `users.password_changed_at` (reason
   `password_changed`). The caller's session is rotated: a new one is created at the same
   instant, its cookie set, and the old ID destroyed.

Logs `auth.password.changed`, `auth.password.change_failed` (`wrong_current` / `policy`) and
`auth.password.change_throttled`, with `userId` only.

## Set-password links (F-109)

No email provider yet (self-service reset is F-1101), so an admin issues a link and hands it
over. One mechanism covers a new `pending` account's first password and a reset.

- **Issue** — `POST /api/v1/admin/users/:id/password-link` (admin, `no-store`) → 201
  `{ token, expiresAt }`. The token is 32 random bytes (base64url, 43 chars); only its
  SHA-256 is stored, in `password_set_tokens`. Valid for 72 h (`SET_PASSWORD_LINK_TTL_HOURS`).
  Issuing revokes any older live link for that user (`revoked_at`); a partial unique index
  allows one live link per user. Refused for the caller's own account (403
  `CANNOT_RESET_OWN_PASSWORD` — use change-password), an archived account (404) and a
  deactivated one (409: reactivate first, so a link can't get round a deactivation).
- **Link** — the SPA builds `<origin>/set-password#token=…`. The token is in the fragment,
  which browsers never send to a server, so it stays out of access logs and `Referer`. The
  page removes it from the address bar as soon as it has read it.
- **Use** — `POST /api/v1/auth/set-password` `{ token, newPassword }`, public, 20 / 15 min per
  IP. Unknown, used, revoked or expired token, or an account now archived or inactive → one
  generic 400 `INVALID_SET_PASSWORD_LINK` (no enumeration; the log line carries the real
  reason). A password failing the policy → 400 `VALIDATION_ERROR` and the link is **not**
  used up. Otherwise, in one transaction with the token row locked: new hash,
  `password_changed_at` (every existing session is signed out), `pending` → `active`, link
  marked `used_at`. 204; the user then signs in — the link never creates a session.

Logs `admin.user.password_link_issued` (actor, target, expiry, how many links it replaced),
`auth.set_password.succeeded` and `auth.set_password.failed` (`reason`). Never the token or
the password.

## Rate limits (F-1301)

Request limits live in `shared/rate-limit.ts` (all values in `RATE_LIMITS`); they count
_requests_, on top of the login throttle above, which counts _failures_.

| Rule                             | Limit       | Key                                       |
| -------------------------------- | ----------- | ----------------------------------------- |
| Global (every `/api/v1` request) | 600/min     | signed-in user                            |
| Global                           | 300/min     | client IP, when anonymous                 |
| `POST /auth/login`               | 100/min     | client IP                                 |
| `POST /auth/login`               | 10/min      | account (SHA-256 of the normalized email) |
| `POST /auth/change-password`     | 10 / 15 min | signed-in user                            |
| set-password (F-109)             | 20 / 15 min | client IP                                 |

Over a limit → 429 `TOO_MANY_REQUESTS` + `Retry-After`, logged as `rate_limit.exceeded`.
Limits run in `preValidation`, so malformed requests count. `GET /health` is exempt. A new
route adds a stricter rule with `preValidation: rateLimit(RATE_LIMITS.x, byIp | byUser)`.
