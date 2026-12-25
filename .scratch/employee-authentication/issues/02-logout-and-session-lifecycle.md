# 02: Logout and session lifecycle

Status: ready-for-agent

Blocked by: 01 (First admin, login and authentication by default)

Spec: [spec.md](../spec.md). Decisions: [ADR-0002](../../../docs/adr/0002-employee-authentication.md).

## What to build

An employee signs out on one device. The server deletes that session and clears the cookie, while the employee's sessions on other devices keep working. Expired sessions do not pile up in the database: each successful login removes them.

## Acceptance criteria

- [ ] `POST /auth/logout` with a valid session returns `204`, deletes that session from the database and clears the `session` cookie.
- [ ] After logout, the old token gets `401 {"error":"unauthenticated"}`.
- [ ] `POST /auth/logout` without a session returns `401`.
- [ ] An employee can hold several sessions at once; logout deletes only the current one and the other session keeps working.
- [ ] A successful login deletes all expired sessions (tested with the injected clock).
- [ ] `npm test`, `npm run typecheck`, `npm run lint` and `npm run format:check` pass.

## Manual API check

Setup as in ticket 01 (`COOKIE_SECURE=false`, `npm run dev`, an admin with the password `correct horse battery`).

1. Log in twice into two cookie jars:

   ```sh
   for jar in a1 a2; do
     curl -s -o /dev/null -c $TMPDIR/$jar.txt -H 'Content-Type: application/json' \
       -d '{"username":"admin","password":"correct horse battery"}' \
       http://localhost:3000/auth/login
   done
   ```

2. Log out the first session:

   ```sh
   curl -i -X POST -b $TMPDIR/a1.txt -H 'Content-Type: application/json' \
     http://localhost:3000/auth/logout
   ```

   Expected: `204`; `Set-Cookie: session=; ...` with an `Expires` date in 1970.

3. The old token (curl did not update the jar, so it still sends it):

   ```sh
   curl -i -b $TMPDIR/a1.txt http://localhost:3000/auth/me
   ```

   Expected: `401 {"error":"unauthenticated"}`.

4. The second session:

   ```sh
   curl -i -b $TMPDIR/a2.txt http://localhost:3000/auth/me
   ```

   Expected: `200` with the admin's `{id, username, role}`.

5. Logout without a session:

   ```sh
   curl -i -X POST -H 'Content-Type: application/json' http://localhost:3000/auth/logout
   ```

   Expected: `401 {"error":"unauthenticated"}`.

Deleting expired sessions at login is checked only by tests, because they control the clock.
