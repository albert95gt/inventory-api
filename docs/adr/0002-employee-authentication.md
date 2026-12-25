# ADR-0002: Employee authentication and access control

- Status: accepted
- Date: 2026-12-25

## Context

The API needs authentication for warehouse employees (see `GLOSSARY.md`). Without it, anyone who can reach the server can change data. The following was fixed before the design discussion:

- Only `GET /health` and login are available without authentication. New endpoints require authentication by default.
- Sessions are stored in the database. After login the server creates a session and sends its token in a cookie. The cookie is `HttpOnly` and `SameSite`.
- A session lasts 7 days and is never extended automatically.
- Logout deletes the session from the database and clears the cookie.
- Passwords are stored only as secure hashes.
- There are two roles: `admin` and `keeper`. Admins create employees; keepers cannot. The first admin is created with a separate CLI command.

This ADR records the remaining decisions.

## Decision

### Employees

- An employee has `id`, `username`, `password_hash`, `role` (`admin` | `keeper`), `created_at` and `deactivated_at`.
- `deactivated_at` is a nullable timestamp. `NULL` means the employee is active. A boolean flag was rejected because it loses the time of deactivation.
- Employees are never physically deleted, so future records can reference `employees.id` with a foreign key.
- Username: 3–32 characters from `a-z`, `0-9`, `.`, `_`, `-`. It is stored lowercase, so login is case-insensitive. It is unique among all employees, deactivated ones included. Username was chosen over email because not every keeper has a work email.
- Password: 12–128 characters, no composition rules (following NIST SP 800-63B). The maximum bounds the hashing work per request.

### Password hashing

- `scrypt` from `node:crypto`, with a random salt per password. The hash parameters are stored with the hash, so they can change later without breaking existing hashes.
- Hashes are compared with `crypto.timingSafeEqual`.
- `argon2` and `bcrypt` were rejected: they add a native dependency, and `scrypt` is built in.

### Sessions

- Token: 32 bytes from `crypto.randomBytes`, encoded as base64url. Only the client holds the raw token.
- The `sessions` table stores the SHA-256 of the token, not the token, so a database leak does not give working sessions.
- `sessions` columns: `id` (SHA-256 of the token, primary key), `employee_id` (foreign key to `employees.id`, indexed), `created_at`, `expires_at`.
- All timestamps in both tables are integers in milliseconds (Drizzle `timestamp_ms`).
- SQLite foreign key enforcement must be on. Whether `better-sqlite3` enables it by default is to be checked during implementation; if not, the app sets `PRAGMA foreign_keys = ON`.
- An employee may have several sessions at once (several devices). Logout deletes only the current session.
- An expired session is rejected when it is used. Each successful login also deletes all expired sessions. There is no background cleanup job.

### Cookie

- Name `session`. Attributes: `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age=604800` (7 days, the same as the session lifetime).
- `Secure` is controlled by the `COOKIE_SECURE` environment variable. It defaults to `true`. `.env.example` sets it to `false` for local HTTP.
- `Strict` was chosen over `Lax`: the API is not reached by top-level navigation from other sites, so `Strict` costs nothing.
- The cookie is read by a small in-house parser of the `Cookie` header. `cookie-parser` was rejected: only one cookie is needed.

### Endpoints

| Method and path                  | Access      | Success                                                  |
| -------------------------------- | ----------- | -------------------------------------------------------- |
| `GET /health`                    | public      | `200` (ADR-0001)                                         |
| `POST /auth/login`               | public      | `200` `{id, username, role}` and the cookie              |
| `POST /auth/logout`              | any session | `204`, session deleted, cookie cleared                   |
| `GET /auth/me`                   | any session | `200` `{id, username, role}`                             |
| `GET /employees`                 | admin       | `200` `[{id, username, role, createdAt, deactivatedAt}]` |
| `POST /employees`                | admin       | `201` `{id, username, role, createdAt, deactivatedAt}`   |
| `POST /employees/:id/deactivate` | admin       | `204`                                                    |
| `POST /employees/:id/reactivate` | admin       | `204`                                                    |

- Logout requires a valid session, following the rule that only health and login are public. Without a session it returns `401`. This is harmless: the cookie expires on its own at the same time as the session.
- `GET /employees` returns deactivated employees too and has no pagination, because a small shop has few employees.
- `POST /employees`: body `{username, password, role}`. An admin may create both keepers and admins and sets the initial password. A taken username (in any letter case) returns `409`.

### Authentication by default

- `createApp` mounts, in this order: the `Content-Type` check, the JSON body parser, the public routes (`GET /health`, `POST /auth/login`), one global `requireAuth` middleware, then every other router.
- A router added after `requireAuth` is protected without extra code. As a consequence, an unknown route without a session returns `401`, not `404`.
- `requireAuth` loads the session and its employee on every request. It rejects missing, unknown and expired sessions, and also sessions of deactivated employees. The last check is a second line of defence in case session deletion at deactivation ever fails.
- Role checks use a separate `requireRole("admin")` middleware on each route that needs it.

### Login

- Unknown username, wrong password and deactivated employee all return the same `401` `{"error":"invalid_credentials"}`. When the username is unknown, the server still hashes a dummy password, so response time does not reveal which usernames exist. All three count as failed attempts for rate limiting.
- Login validation only checks that `username` and `password` are non-empty strings and that the password is at most 128 characters; otherwise `400`. The username format is not checked at login: a malformed username simply gets `401`.

### Login rate limiting

A simple in-process limiter without a new dependency:

- Only failed attempts are counted, in a fixed 15-minute window, under two keys:
  - IP + username: at most 5 failures;
  - IP alone: at most 50 failures across all usernames.
- When a limit is reached, the server returns `429` `{"error":"too_many_attempts"}` with a `Retry-After` header before checking the password. A correct password is also refused until the window ends.
- A successful login resets the IP + username counter.
- Counters live in a `Map`. Entries whose window has passed are removed regularly. The map holds at most 10,000 entries. When it is full, expired entries are removed first; if it is still full, the oldest entry (by insertion order) is evicted.
- The limits, the window and the entry cap are constants in code.
- Proxy headers are not trusted by default. The `TRUST_PROXY` environment variable defaults to `false`, so `X-Forwarded-For` is ignored and the client IP is the socket address. Turning it on is a deployment decision for when the app runs behind a known reverse proxy.
- The limiter receives the clock as a parameter, so tests do not wait 15 minutes.

Known limitations of this approach:

- Counters are lost on restart.
- To stop concurrent requests from all passing the check before any failure is recorded, a login that is not blocked reserves a place under both limits until it ends. Failures and reservations together may not exceed a limit. Only failed authentication adds to the failure counters; a successful login and a server error only end the reservation. Side effect: when logins still in progress fill a limit, even a correct password gets `429` with `Retry-After: 1`. Reservations are kept apart from the failure counters and have their own hard cap of 10,000 keys (a login from a new IP needs two). When it is full, new logins get `429` with `Retry-After: 1`; active reservations are never evicted, because evicting them would reopen concurrent guessing. So an attacker who holds thousands of logins open from many IPs at once can refuse logins for everyone while those requests last.
- Counters are per process. Running several processes multiplies the effective limits.
- Behind a reverse proxy with `TRUST_PROXY` off, all clients share the proxy's IP, so one attacker can trigger the per-IP limit for everyone. With `TRUST_PROXY` misconfigured, clients can spoof their IP through `X-Forwarded-For` and bypass the limits.
- A distributed attack on one username from many IPs is only partly slowed down: each IP gets 5 tries per window.
- The key is IP + username, not username alone, so an attacker cannot lock a known employee out. The cost is the previous point.
- **Eviction risk:** an attacker who sends failures from many distinct IPs or usernames can fill the map and push out other counters, which resets them. This weakens the limit under such an attack. It was accepted over the alternatives: refusing all logins when the map is full lets an attacker lock everyone out, and skipping the limit when full removes it entirely.
- A SQLite table for counters would survive restarts and be shared between processes. It was rejected for now as more schema and a database write on every failure. `express-rate-limit` was not chosen because it would be a new dependency for little gain at this size.

### CSRF protection

- `SameSite=Strict` stops browsers from sending the cookie with cross-site requests. It does not cover sibling subdomains (they are the same _site_) or very old browsers.
- As a second layer, every `POST`, `PUT`, `PATCH` and `DELETE` request must have `Content-Type: application/json`, including requests without a body (logout, deactivation, reactivation). Other content types return `415` `{"error":"unsupported_media_type"}`. A cross-site HTML form cannot send this content type, and a cross-origin `fetch` with it needs a CORS preflight.
- The API sends no CORS headers.
- `GET` requests need no `Content-Type`. `GET` handlers never change state.
- The check applies to `POST /auth/login` too, which also prevents login CSRF.
- Origin allowlists and CSRF tokens were rejected as unnecessary for a JSON API without server-rendered forms.

### Deactivation and reactivation

- `POST /employees/:id/deactivate` sets `deactivated_at` and deletes all sessions of the employee in one transaction.
  - Already deactivated: `204` (idempotent).
  - Unknown id: `404`.
  - An admin cannot deactivate themselves: `409` `{"error":"cannot_deactivate_self"}`.
- A separate action endpoint was chosen over `PATCH /employees/:id` because deactivation has a side effect (ending sessions).
- `POST /employees/:id/reactivate` sets `deactivated_at` back to `NULL`. Already active: `204`. Unknown id: `404`. Old sessions are not restored; the employee signs in again. Reactivation exists because a deactivated employee's username stays taken: without it, a mistaken deactivation could not be undone.
- **Last active admin.** The ban on self-deactivation also protects the last active admin: the acting admin is active and is never the target, so at least one active admin always remains. No separate "last admin" check is needed.
- Inside the transaction, the server checks again that the acting employee is still active and still has the `admin` role, and refuses the request otherwise. Handlers using `better-sqlite3` are synchronous, so the session check and the transaction do not interleave with other requests; the re-check guards against future changes to that.
- If all admin access is lost anyway, the CLI command below is the recovery path.

### First admin (CLI)

- `npm run create-admin -- --username <name>`.
- The password is typed interactively twice and is not echoed. It is not accepted as an argument, because arguments end up in shell history.
- The command runs pending migrations first.
- It works even when admins already exist: anyone with shell access to the server already has access to the database. A taken username makes it fail.
- The logic lives in a function `createAdmin(db, username, password)`, which is tested. The interactive prompt is a thin `node:readline` wrapper and is checked by hand.

### Validation

- In-house validation functions, no new dependency. `zod` was rejected: there are only two input shapes (login, create employee) and one path parameter.
- Unknown fields in a request body return `400`, to catch typos such as `rol`.
- Usernames and passwords are not trimmed.
- `:id` must be a positive safe integer (`Number.isSafeInteger`); otherwise `400`.

### Error responses

| Case                           | Status | Body                                                                        |
| ------------------------------ | ------ | --------------------------------------------------------------------------- |
| Invalid fields                 | `400`  | `{"error":"validation_failed","details":[{"field":"...","message":"..."}]}` |
| Malformed JSON                 | `400`  | `{"error":"invalid_json"}`                                                  |
| Wrong credentials              | `401`  | `{"error":"invalid_credentials"}`                                           |
| No, unknown or expired session | `401`  | `{"error":"unauthenticated"}`                                               |
| Wrong role                     | `403`  | `{"error":"forbidden"}`                                                     |
| Unknown employee               | `404`  | (implementation detail)                                                     |
| Taken username                 | `409`  | (implementation detail)                                                     |
| Self-deactivation              | `409`  | `{"error":"cannot_deactivate_self"}`                                        |
| Wrong `Content-Type`           | `415`  | `{"error":"unsupported_media_type"}`                                        |
| Too many failed logins         | `429`  | `{"error":"too_many_attempts"}` with `Retry-After`                          |
| Unexpected error               | `500`  | `{"error":"internal_error"}`, no stack trace                                |

Because the `Content-Type` check runs first, a request with a wrong content type gets `415` even without a session.

### Configuration

New environment variables, both listed in `.env.example`:

- `COOKIE_SECURE`: default `true`.
- `TRUST_PROXY`: default `false`.

### Testability

`createApp(db, options?)` takes optional `now()` (clock) and `scrypt` cost parameters. Production uses the defaults. Tests pass a cheap `scrypt` cost and a controlled clock. `createApp(db)` keeps working.

### Required tests

Seams: (1) HTTP through `createApp(db, options)` with supertest; (2) `createAdmin`; (3) the login limiter module; (4) the domain deactivation function. Items without a mark use seam 1.

**Default access**

- `GET /health` works without a cookie.
- A test route mounted after `requireAuth` returns `401` without a cookie.
- An unknown route returns `401` without a cookie.
- A session whose employee is deactivated is rejected with `401`, even when the session row still exists.
- An unexpected error in a handler returns `500 internal_error` without a stack trace.

**Database**

- Foreign keys are enforced: a session that references a missing employee cannot be stored.

**Configuration**

- `COOKIE_SECURE` defaults to `true` and `TRUST_PROXY` defaults to `false`.

**Login and sessions**

- Successful login: `200`, body `{id, username, role}`, cookie with `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age=604800`; `Secure` follows `COOKIE_SECURE`.
- The database holds the token hash, not the token.
- Login works with the username in any letter case.
- Wrong password, unknown username and deactivated employee all return the same `401 invalid_credentials`.
- A username in a format that creation would reject returns `401 invalid_credentials`, not `400`.
- Login with a missing, non-string or empty `username` or `password`, a password over 128 characters, or an unknown field returns `400 validation_failed`.
- A session works for up to 7 days and returns `401` after that. Using a session does not extend it.
- `GET /auth/me` returns the current employee.
- Logout: `204`, session deleted from the database, cookie cleared, the old token then gets `401`. Logout without a session returns `401`.
- Logout deletes only the current session: another session of the same employee keeps working.
- Login deletes expired sessions.

**Passwords**

- The stored hash does not contain the password and differs for two identical passwords.

**Rate limiting**

- 5 failures for one IP + username return `429` with `Retry-After`; a correct password also gets `429`.
- 50 failures from one IP across different usernames return `429`.
- Login works again after the window ends.
- A successful login resets the IP + username counter.
- The number of entries never exceeds the cap. _(seam 3)_
- When the map is full, expired entries are removed before the oldest active entry is evicted. _(seam 3)_
- `X-Forwarded-For` is ignored by default.

**CSRF / Content-Type**

- A `POST` without `application/json` (for example `text/plain` or form-urlencoded) returns `415`, both on login and on a protected route.
- A body-less `POST` (logout, deactivation, reactivation) without `application/json` returns `415`.
- `PUT`, `PATCH` and `DELETE` without `application/json` return `415` (on test routes).
- `GET` requests work without a `Content-Type`.
- A request with a wrong `Content-Type` and no session returns `415`, not `401`.
- Malformed JSON returns `400 invalid_json`.

**Employees**

- `POST /employees`: admin gets `201`, keeper gets `403`, no session gets `401`. A taken username returns `409`, also in a different letter case. Invalid and unknown fields return `400`.
- `POST /employees` stores and returns the username in lowercase.
- `POST /employees` validation boundaries: username of 2 and 33 characters, or with a character outside `a-z`, `0-9`, `.`, `_`, `-`, returns `400`; 3 and 32 characters pass. Password of 11 and 129 characters returns `400`; 12 and 128 pass. A role other than `admin` or `keeper` returns `400`. An admin can create both roles.
- `GET /employees`: an admin sees all employees, deactivated ones included. A keeper gets `403`.
- Deactivation: `204`; all of the employee's sessions are deleted, their old token gets `401`, and they cannot log in. Repeating it returns `204`. Unknown id returns `404`, a non-numeric or unsafe id returns `400`. A keeper gets `403`.
- Self-deactivation returns `409 cannot_deactivate_self`.
- The transaction re-checks the acting admin: when their role or status changes between the session check and the transaction, the request is refused. _(seam 4)_
- Reactivation: `204`; the employee can log in again; old sessions do not come back. Reactivating an active employee returns `204`. Unknown id returns `404`, a non-numeric or unsafe id returns `400`. A keeper gets `403`.

**CLI**

- `createAdmin` creates an active admin. A taken username fails. A weak password is rejected. _(seam 2)_

## Out of scope

- Password change and password reset.
- Role change.
- Physical deletion of employees.
- Rate limiting that survives restarts or is shared between processes.

## Consequences

- The first `drizzle-kit generate` for `employees` and `sessions` creates the migration journal, so migrations always run on startup from then on (ADR-0001).
- Every new router is protected unless it is deliberately mounted before `requireAuth`. Making an endpoint public is a visible change in `createApp`.
- Every state-changing request from any client, including scripts and `curl`, must send `Content-Type: application/json`.
- Until password change exists, an employee who forgets their password needs a new account or direct database access; a lost admin password is recovered through the CLI.
- No new runtime dependencies are added.
