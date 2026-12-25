# 01: First admin, login and authentication by default

Status: ready-for-agent

Blocked by: None (can start immediately)

Spec: [spec.md](../spec.md). Decisions: [ADR-0002](../../../docs/adr/0002-employee-authentication.md).

## What to build

On a fresh installation, the person setting up the server creates the first admin with a CLI command. That admin signs in with `POST /auth/login`, receives a session cookie and sees themselves in `GET /auth/me`. Every endpoint except `GET /health` and login requires a session, so any endpoint added later is protected without extra code. State-changing requests must be JSON.

This slice includes the groundwork every later ticket uses: the request pipeline (`Content-Type` check, JSON parsing, error handler), `createApp(db, options)` with an injectable clock and `scrypt` cost, the `employees` and `sessions` tables, password hashing, and the session cookie.

## Acceptance criteria

### Request pipeline

- [ ] `createApp(db, options?)` accepts an optional clock (`now()`) and `scrypt` cost; `createApp(db)` keeps working and the existing tests pass unchanged.
- [ ] `POST`, `PUT`, `PATCH` and `DELETE` without `Content-Type: application/json` return `415 {"error":"unsupported_media_type"}`, including body-less requests. Tested on login, on a protected route, and on `PUT`/`PATCH`/`DELETE` test routes.
- [ ] `GET` requests work without a `Content-Type`.
- [ ] Malformed JSON returns `400 {"error":"invalid_json"}`.
- [ ] An unexpected error in a handler returns `500 {"error":"internal_error"}` without a stack trace.

### Database and passwords

- [ ] First Drizzle migration creates `employees` (`id`, `username` unique, `password_hash`, `role`, `created_at`, `deactivated_at` nullable) and `sessions` (`id` = SHA-256 of the token, `employee_id` indexed foreign key, `created_at`, `expires_at`); timestamps in milliseconds. The generated SQL is committed.
- [ ] Foreign keys are enforced: a session that references a missing employee cannot be stored. (Check whether `better-sqlite3` enables this by default; enable it if not.)
- [ ] Passwords are hashed with `scrypt` from `node:crypto` with a random salt; the parameters are stored with the hash; verification uses a constant-time comparison.
- [ ] The stored hash does not contain the password and differs for two identical passwords.

### CLI

- [ ] `npm run create-admin -- --username <name>` runs migrations, asks for the password twice without echo, and creates an active admin. It works when admins already exist.
- [ ] `createAdmin(db, username, password)` creates an active admin, fails on a taken username (any letter case) and rejects a weak password (username 3–32 characters of `a-z`, `0-9`, `.`, `_`, `-` after lowercasing; password 12–128 characters). Tested directly (seam 2).

### Login and sessions

- [ ] Successful `POST /auth/login` returns `200 {id, username, role}` and sets the `session` cookie with `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age=604800`; `Secure` follows `COOKIE_SECURE`.
- [ ] `COOKIE_SECURE` defaults to `true`; `.env.example` lists it with `false`.
- [ ] The database holds the SHA-256 of the token, not the token.
- [ ] Login works with the username in any letter case.
- [ ] Wrong password and unknown username return the same `401 {"error":"invalid_credentials"}`; an unknown username still runs a dummy hash.
- [ ] A username in a format that creation would reject returns `401 invalid_credentials`, not `400`.
- [ ] A missing, non-string or empty `username` or `password`, a password over 128 characters, or an unknown field returns `400 {"error":"validation_failed","details":[...]}`.
- [ ] `GET /auth/me` returns `200 {id, username, role}` for the current employee.
- [ ] A session works for up to 7 days and returns `401` after that; using it does not extend it.

### Authentication by default

- [ ] `GET /health` works without a cookie.
- [ ] A test route mounted on the app returned by `createApp` returns `401 {"error":"unauthenticated"}` without a cookie.
- [ ] An unknown route returns `401` without a cookie.
- [ ] A session whose employee is deactivated (set directly in the database) is rejected with `401`, even when the session row still exists.
- [ ] A request with a wrong `Content-Type` and no session returns `415`, not `401`.

### Checks

- [ ] `npm test`, `npm run typecheck`, `npm run lint` and `npm run format:check` pass.

## Manual API check

Setup: `COOKIE_SECURE=false` in `.env` (curl does not send `Secure` cookies over plain HTTP), then `npm run dev`. Cookie jars live outside the repository. Cookie attribute order may differ; Express also adds `Expires`.

1. Create the admin:

   ```sh
   npm run create-admin -- --username admin
   ```

   When prompted, type the test password `correct horse battery` both times: it is the password the curl requests below use. Expected: the password is not shown, the command prints a confirmation and exits with code `0`.

2. Log in (note the upper-case `A`):

   ```sh
   curl -i -c $TMPDIR/admin.txt -H 'Content-Type: application/json' \
     -d '{"username":"Admin","password":"correct horse battery"}' \
     http://localhost:3000/auth/login
   ```

   Expected: `200`; `Set-Cookie: session=...` with `Max-Age=604800`, `Path=/`, `HttpOnly`, `SameSite=Strict`, no `Secure`; body `{"id":<id>,"username":"admin","role":"admin"}`. Set `ADMIN_ID` to the `id` from this response: `ADMIN_ID=<id>`.

3. Who am I:

   ```sh
   curl -i -b $TMPDIR/admin.txt http://localhost:3000/auth/me
   ```

   Expected: `200` with the same body as step 2, the same `id` as `$ADMIN_ID`.

4. No cookie:

   ```sh
   curl -i http://localhost:3000/auth/me
   ```

   Expected: `401 {"error":"unauthenticated"}`.

5. Wrong password:

   ```sh
   curl -i -H 'Content-Type: application/json' \
     -d '{"username":"admin","password":"wrong password 123"}' \
     http://localhost:3000/auth/login
   ```

   Expected: `401 {"error":"invalid_credentials"}`.

6. Wrong content type:

   ```sh
   curl -i -H 'Content-Type: text/plain' -d 'x' http://localhost:3000/auth/login
   ```

   Expected: `415 {"error":"unsupported_media_type"}`.

7. Health:

   ```sh
   curl -i http://localhost:3000/health
   ```

   Expected: `200 {"status":"ok"}`.
