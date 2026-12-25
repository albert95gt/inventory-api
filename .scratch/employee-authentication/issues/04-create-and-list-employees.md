# 04: Create and list employees

Status: ready-for-agent

Blocked by: 01 (First admin, login and authentication by default)

Spec: [spec.md](../spec.md). Decisions: [ADR-0002](../../../docs/adr/0002-employee-authentication.md).

## What to build

An admin creates new employees, either keepers or other admins, with a username, an initial password and a role, and lists all employees. A keeper can sign in but is refused when calling employee management.

## Acceptance criteria

- [ ] `requireRole("admin")` middleware returns `403 {"error":"forbidden"}` for other roles.
- [ ] `POST /employees` with body `{username, password, role}`: an admin gets `201 {id, username, role, createdAt, deactivatedAt}`; a keeper gets `403`; no session gets `401`. An admin can create both `admin` and `keeper`.
- [ ] The username is stored and returned in lowercase.
- [ ] A taken username returns `409 {"error":"username_taken"}`, also in a different letter case.
- [ ] Validation boundaries: a username of 2 or 33 characters, or with a character outside `a-z`, `0-9`, `.`, `_`, `-`, returns `400`; 3 and 32 characters pass. A password of 11 or 129 characters returns `400`; 12 and 128 pass. A role other than `admin` or `keeper` returns `400`. Unknown fields return `400`. Usernames and passwords are not trimmed. Errors use `{"error":"validation_failed","details":[{"field":"...","message":"..."}]}`.
- [ ] `GET /employees`: an admin gets `200` with all employees as `[{id, username, role, createdAt, deactivatedAt}]`, deactivated ones included; a keeper gets `403`.
- [ ] `createdAt` and `deactivatedAt` are ISO 8601 strings or `null`.
- [ ] `npm test`, `npm run typecheck`, `npm run lint` and `npm run format:check` pass.

## Manual API check

Setup as in ticket 01 (`COOKIE_SECURE=false`, `npm run dev`, the admin logged in with the jar `$TMPDIR/admin.txt`).

1. Create a keeper:

   ```sh
   curl -i -b $TMPDIR/admin.txt -H 'Content-Type: application/json' \
     -d '{"username":"Olena","password":"keeper password 1","role":"keeper"}' \
     http://localhost:3000/employees
   ```

   Expected: `201`; body `{"id":<id>,"username":"olena","role":"keeper","createdAt":"2026-...Z","deactivatedAt":null}`. Set `KEEPER_ID` to the `id` from this response: `KEEPER_ID=<id>`.

2. The same username in upper case:

   ```sh
   curl -i -b $TMPDIR/admin.txt -H 'Content-Type: application/json' \
     -d '{"username":"OLENA","password":"keeper password 1","role":"keeper"}' \
     http://localhost:3000/employees
   ```

   Expected: `409 {"error":"username_taken"}`.

3. A short password:

   ```sh
   curl -i -b $TMPDIR/admin.txt -H 'Content-Type: application/json' \
     -d '{"username":"petro","password":"short","role":"keeper"}' \
     http://localhost:3000/employees
   ```

   Expected: `400 {"error":"validation_failed","details":[{"field":"password","message":"..."}]}`.

4. List employees:

   ```sh
   curl -i -b $TMPDIR/admin.txt http://localhost:3000/employees
   ```

   Expected: `200`; an array with the admin (`id` = `$ADMIN_ID`) and `olena` (`id` = `$KEEPER_ID`).

5. Log in as the keeper and try the list:

   ```sh
   curl -s -o /dev/null -c $TMPDIR/keeper.txt -H 'Content-Type: application/json' \
     -d '{"username":"olena","password":"keeper password 1"}' \
     http://localhost:3000/auth/login
   curl -i -b $TMPDIR/keeper.txt http://localhost:3000/employees
   ```

   Expected: `403 {"error":"forbidden"}`.
