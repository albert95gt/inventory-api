# Spec: Employee authentication and access control

Status: ready-for-agent

Decisions: [ADR-0002](../../docs/adr/0002-employee-authentication.md). Vocabulary: [GLOSSARY.md](../../GLOSSARY.md).

## Problem Statement

The inventory API has no authentication. Anyone who can reach the server could read and change data once business endpoints exist. The shop cannot tell which employee did what, cannot keep keepers away from employee management, and cannot stop a former employee from using the system.

## Solution

Employees sign in with a username and password. The server creates a session and gives the browser a session cookie. Every endpoint except `GET /health` and login requires a valid session, and new endpoints are protected without extra work. An admin creates employees, lists them, deactivates them (which ends their sessions at once) and reactivates them. Keepers can use the system but cannot manage employees. The first admin is created with a CLI command on the server. Repeated failed logins are slowed down by a simple in-process limiter, and state-changing requests must be JSON, which adds a second layer of CSRF protection on top of the `SameSite=Strict` cookie.

## User Stories

### Signing in and out

1. As an employee, I want to sign in with my username and password, so that I can use the system.
2. As an employee, I want my username to work in any letter case, so that I do not fail to sign in because of Caps Lock or habit.
3. As an employee, I want to stay signed in for up to 7 days on a device, so that I do not have to sign in every time I open the app.
4. As an employee, I want to be signed in on several devices at once, so that I can use both the warehouse terminal and my phone.
5. As an employee, I want to sign out, so that nobody else can use my session on a shared device.
6. As an employee, I want signing out on one device to leave my other devices signed in, so that I do not lose work elsewhere.
7. As an employee, I want to ask the system who I am signed in as, so that the client can show my name and role.
8. As an employee, I want a clear "unauthenticated" answer when my session is missing or expired, so that the client knows to show the sign-in screen.
9. As an employee, I want the same error for a wrong username and a wrong password, so that nobody can find out which usernames exist.
10. As the shop owner, I want sessions to end after 7 days no matter how often they are used, so that a stolen session cannot be used forever.
11. As the shop owner, I want the session cookie to be `HttpOnly`, so that an injected script cannot read the token and take the session to another machine. This does not stop XSS: an injected script can still send requests with the cookie while the employee has the page open, so XSS must be prevented separately.
12. As the shop owner, I want the session cookie to be `SameSite=Strict`, so that browsers do not send it with requests started by other sites. This is not full CSRF protection on its own: sibling subdomains count as the same site and very old browsers ignore the attribute, so the JSON-only rule (story 30) is a second layer.
13. As the shop owner, I want only a hash of each session token in the database, so that a leaked database does not give working sessions.
14. As the shop owner, I want expired sessions to be cleaned up from the database, so that the table does not grow without limit.

### Passwords

15. As the shop owner, I want passwords stored only as salted hashes, so that a leaked database does not reveal passwords.
16. As an admin, I want passwords to be at least 12 characters, so that employees cannot pick trivially guessable passwords.
17. As an employee, I want to use any characters in my password without composition rules, so that I can use a long passphrase I remember.
18. As the shop owner, I want a maximum password length, so that a huge password cannot make the server do excessive hashing work.

### Brute-force protection

19. As the shop owner, I want repeated failed logins for one username from one IP to be blocked for a while, so that passwords cannot be guessed quickly.
20. As the shop owner, I want many failed logins from one IP across different usernames to be blocked too, so that one attacker cannot try a password against every employee.
21. As an employee, I want a blocked login to tell me when I can try again, so that I know how long to wait.
22. As an employee, I want an attacker on another network to be unable to lock me out, so that I can still sign in during an attack.
23. As an employee, I want a successful login to reset my failure count, so that a few typos over the day do not block me.
24. As the shop owner, I want the limiter's memory use to have a hard cap, so that an attacker cannot exhaust server memory.
25. As the shop owner, I want proxy headers ignored unless I enable them, so that clients cannot fake their IP to bypass the limits.

### Access by default

26. As a developer, I want every new endpoint to require a session by default, so that I cannot accidentally ship an unprotected endpoint.
27. As a monitoring system, I want `GET /health` to work without a session, so that I can check the service without credentials.
28. As a developer, I want role checks to be one explicit middleware per route, so that it is obvious which endpoints are admin-only.
29. As a keeper, I want a clear "forbidden" answer when I call an admin-only endpoint, so that the client can explain that I lack the rights.

### CSRF and request format

30. As the shop owner, I want state-changing requests to be rejected unless they are JSON, so that forms on other sites cannot trigger actions.
31. As an API client, I want `GET` requests to work without a `Content-Type`, so that simple reads stay simple.
32. As an API client, I want a specific error for malformed JSON, so that I can tell a syntax error from invalid field values.
33. As an API client, I want field-level validation errors, so that I can show the user which field is wrong.
34. As an API client, I want unknown fields to be rejected, so that a typo such as `rol` does not silently create a keeper.
35. As the shop owner, I want unexpected errors to return a generic message without a stack trace, so that internals are not exposed.

### Managing employees

36. As an admin, I want to create a keeper with a username, an initial password and a role, so that a new keeper can start work.
37. As an admin, I want to create another admin, so that employee management does not depend on one person.
38. As an admin, I want a clear conflict error when a username is taken, in any letter case, so that I choose another one.
39. As an admin, I want to list all employees with their role, creation time and deactivation time, so that I can see who has access.
40. As an admin, I want deactivated employees in the list too, so that I can find and reactivate them.
41. As a keeper, I want to be refused when I try to create or list employees, so that employee management stays with admins.

### Deactivation and reactivation

42. As an admin, I want to deactivate an employee who has left, so that they can no longer use the system.
43. As an admin, I want deactivation to end all of that employee's sessions at once, so that they are signed out everywhere immediately.
44. As an admin, I want a deactivated employee's login attempts to fail like any wrong credentials, so that outsiders cannot tell the account exists.
45. As the shop owner, I want a deactivated employee's history to stay in the system, so that past records still show who did what.
46. As an admin, I want deactivating an already deactivated employee to succeed without error, so that retries are safe.
47. As an admin, I want to be prevented from deactivating myself, so that I cannot lock myself out by mistake and the shop always keeps an active admin.
48. As an admin, I want the system to refuse a deactivation if I have just lost my admin rights or been deactivated, so that a stale session cannot act.
49. As an admin, I want to reactivate a deactivated employee, so that I can undo a mistake or welcome back a returning employee with the same username.
50. As an admin, I want a reactivated employee to sign in again rather than get old sessions back, so that sessions from before deactivation stay dead.
51. As an admin, I want a not-found error for an unknown employee id and a validation error for a malformed id, so that I can tell the two apart.

### First admin and recovery

52. As the person setting up the server, I want a CLI command that creates an admin, so that someone can sign in on a fresh installation.
53. As the person setting up the server, I want to type the password interactively and not see it, so that it does not appear in shell history or on screen.
54. As the person setting up the server, I want to type the password twice, so that a typo does not lock me out.
55. As the person setting up the server, I want the command to run migrations first, so that it works on an empty database.
56. As the shop owner, I want the CLI command to work even when admins exist, so that I can recover if every admin password is lost.
57. As the person setting up the server, I want the command to fail on a taken username or a weak password, so that I do not create a broken account.

### Configuration

58. As the person running the server locally, I want to turn off the `Secure` cookie flag, so that sign-in works over plain HTTP during development.
59. As the person deploying behind a reverse proxy, I want to opt in to trusting proxy headers, so that rate limiting sees real client IPs.

## Implementation Decisions

ADR-0002 is the source of truth for every decision below. This section summarises what an implementer needs.

### Schema (first Drizzle migration)

- `employees`: `id` (integer primary key), `username` (unique, stored lowercase), `password_hash`, `role` (`admin` | `keeper`), `created_at`, `deactivated_at` (nullable; `NULL` means active).
- `sessions`: `id` (SHA-256 of the token, primary key), `employee_id` (foreign key to `employees.id`, indexed), `created_at`, `expires_at`.
- All timestamps are integers in milliseconds (Drizzle `timestamp_ms`).
- Foreign key enforcement must be on. Check whether `better-sqlite3` enables it by default; if not, enable it when the database is opened.
- Generate the migration with `drizzle-kit generate` and commit the SQL (ADR-0001). From then on, migrations always run on startup.

### Modules

- **Password hashing**: hashes and verifies passwords with `scrypt` from `node:crypto`, a random salt per password, parameters stored with the hash, constant-time comparison. Cost parameters can be overridden (for tests). Also provides a dummy verification for unknown usernames.
- **Sessions**: creates a session (random 32-byte base64url token, stores its SHA-256, expiry 7 days from now), looks up a session by raw token together with its employee, deletes one session, deletes all sessions of an employee, deletes expired sessions. Takes the clock as a parameter. Never extends a session.
- **Cookie handling**: sets the `session` cookie (`HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age=604800`, `Secure` from config) and clears it. Reads the `session` cookie with a small in-house parser of the `Cookie` header.
- **Login limiter**: in-process, clock-injected. Counts only failures in a fixed 15-minute window under two keys: IP + username (limit 5) and IP alone (limit 50). Reports whether a login is blocked and the seconds until retry. A success resets the IP + username key. At most 10,000 entries: when full, remove expired entries first, then evict the oldest by insertion order. Limits, window and cap are constants.
- **Employees (domain)**: create an employee (validates, lowercases username, hashes password, `409` on taken username), list employees, deactivate, reactivate, and `createAdmin` for the CLI.
  - Deactivation takes the acting employee and the target. In one transaction it re-checks that the acting employee is still active and still an admin (refuse otherwise), refuses self-deactivation, sets `deactivated_at` if not already set, and deletes all the target's sessions.
  - Reactivation clears `deactivated_at`. It does not restore sessions.
- **Validation**: in-house functions, no new dependency. Reject unknown fields. Do not trim usernames or passwords. `:id` must be a positive safe integer (`Number.isSafeInteger`). Errors carry a list of `{field, message}`.
- **Middleware**:
  - `Content-Type` check: `POST`, `PUT`, `PATCH`, `DELETE` must have `application/json`, including body-less requests; otherwise `415`. `GET` is not checked.
  - JSON body parser with a handler that turns malformed JSON into `400 invalid_json`.
  - `requireAuth`: reads the cookie, loads the session and employee, rejects missing, unknown, expired sessions and sessions of deactivated employees with `401 unauthenticated`, and attaches the current employee to the request.
  - `requireRole("admin")`: `403 forbidden` for other roles.
  - Final error handler: `500 internal_error` without a stack trace.
- **App assembly**: `createApp(db, options?)` mounts, in order: `Content-Type` check, JSON parser, public routes (`GET /health`, `POST /auth/login`), `requireAuth`, then all other routers, then the error handler. `options` holds an optional clock (`now()`) and `scrypt` cost. `createApp(db)` keeps working. Express `trust proxy` follows `TRUST_PROXY`.
- **Config**: adds `COOKIE_SECURE` (default `true`) and `TRUST_PROXY` (default `false`). Both go into `.env.example`, with `COOKIE_SECURE=false` there for local HTTP.
- **CLI**: an npm script `create-admin` taking `--username`. It runs migrations, prompts for the password twice without echo (via `node:readline`), and calls `createAdmin`. It works even when admins exist.

### API contract

| Method and path                  | Access      | Success                                                |
| -------------------------------- | ----------- | ------------------------------------------------------ |
| `GET /health`                    | public      | `200 {"status":"ok"}` (unchanged)                      |
| `POST /auth/login`               | public      | `200 {id, username, role}` and the cookie              |
| `POST /auth/logout`              | any session | `204`, session deleted, cookie cleared                 |
| `GET /auth/me`                   | any session | `200 {id, username, role}`                             |
| `GET /employees`                 | admin       | `200 [{id, username, role, createdAt, deactivatedAt}]` |
| `POST /employees`                | admin       | `201 {id, username, role, createdAt, deactivatedAt}`   |
| `POST /employees/:id/deactivate` | admin       | `204` (also when already deactivated)                  |
| `POST /employees/:id/reactivate` | admin       | `204` (also when already active)                       |

- `POST /auth/login` body: `{username, password}`. Validation checks only non-empty strings and a password of at most 128 characters (`400`). Unknown username, wrong password and deactivated employee all return `401 invalid_credentials` and count as failures. A blocked login returns `429 too_many_attempts` with `Retry-After`, before the password is checked. A successful login deletes expired sessions.
- `POST /employees` body: `{username, password, role}`. Username: 3–32 characters of `a-z`, `0-9`, `.`, `_`, `-` after lowercasing. Password: 12–128 characters. Role: `admin` or `keeper`.
- Deactivating oneself returns `409 cannot_deactivate_self`. An unknown id returns `404`; a malformed id returns `400`.
- Error bodies follow the table in ADR-0002. The bodies for `404` and for `409` on a taken username were not fixed; use the same `{"error":"<snake_case_code>"}` shape (for example `not_found`, `username_taken`).
- Unknown routes without a session return `401`, because `requireAuth` runs before routing reaches the 404 fallback.

### Dependencies

No new runtime or development dependencies.

## Testing Decisions

### What makes a good test here

- Test external behaviour through the highest seam available: HTTP status codes, response bodies, cookies and database state that the feature promises (for example "the session row is gone"). Do not assert on internal function calls or private data structures.
- Each test builds its own app on an in-memory SQLite database with migrations applied, a controlled clock and a cheap `scrypt` cost. No test opens a port or sleeps.
- Seed employees through the domain module or the CLI function, not through raw SQL, unless the test needs a state the API cannot produce.

### Seams (agreed with the user)

1. **HTTP through `createApp(db, options)` with supertest** (existing seam, main one). Covers almost everything: default access, login, sessions, cookie attributes, expiry, logout, `/auth/me`, passwords as seen in the database, rate limits 5 and 50, `Retry-After`, reset after success, window expiry, ignoring `X-Forwarded-For`, `415`, `invalid_json`, validation, employee creation and listing, roles, deactivation, self-deactivation, reactivation. The "new routes are protected by default" test mounts a test router on the app returned by `createApp`; it lands after `requireAuth`.
2. **`createAdmin(db, username, password)`** (new). Covers the CLI logic: creates an active admin, fails on a taken username, rejects a weak password. The interactive prompt is checked by hand.
3. **Login limiter module with an injected clock** (new). Used only for the entry cap and eviction of the oldest entry, which cannot be reached through HTTP: with `TRUST_PROXY` off every supertest request has the same IP and hits the per-IP limit first, and over 10,000 HTTP requests would be too slow.
4. **Domain deactivation function** (new). Used only for the in-transaction re-check: the acting admin's role or status is changed in the database before the call, and the call must be refused. Through HTTP this cannot happen, because the handler is synchronous.

### Required tests

The full list is in [ADR-0002, section "Required tests"](../../docs/adr/0002-employee-authentication.md#required-tests). Every item there must have a test. Items marked _(seam 2)_, _(seam 3)_ or _(seam 4)_ use that seam; all others go through seam 1 (HTTP).

### Prior art

- `tests/health.test.ts`: supertest against `createApp` with an in-memory database.
- `tests/startup.test.ts`: migrations on an in-memory database and inspecting tables through the raw client.

## Out of Scope

- Password change and password reset.
- Role change.
- Physical deletion of employees.
- Rate limiting that survives restarts or is shared between processes.
- CORS support for cross-origin clients.
- Pagination of the employee list.
- Business endpoints for products and stock.

## Further Notes

- Rate-limiter limitations, including the eviction risk, are recorded in ADR-0002 and accepted.
- Every state-changing request from any client, including scripts and `curl`, must send `Content-Type: application/json`.
- Until password change exists, an employee who forgets their password needs a new account with a new username, because a deactivated employee's username stays taken. A lost admin password is recovered through the CLI.
- This spec is large. Consider splitting it into tickets under `issues/` before implementation, for example: schema and password hashing; sessions, login, logout and default access; Content-Type and validation; rate limiting; employee management; deactivation and reactivation; CLI.
