# 05: Deactivate and reactivate employees

Status: ready-for-agent

Blocked by: 03 (Login rate limiting), 04 (Create and list employees)

Spec: [spec.md](../spec.md). Decisions: [ADR-0002](../../../docs/adr/0002-employee-authentication.md), section "Deactivation and reactivation".

## What to build

An admin deactivates an employee who has left. The employee is signed out everywhere at once and cannot sign in again; their history and username stay in the system. An admin cannot deactivate themselves, which also guarantees that an active admin always remains. An admin can reactivate a deactivated employee, who then signs in again; old sessions do not come back.

This ticket depends on ticket 03 because a deactivated employee's login must count as a failed attempt, and on ticket 04 for the employee routes, `requireRole` and validation.

## Acceptance criteria

- [ ] `POST /employees/:id/deactivate` (admin only) returns `204`, sets `deactivated_at` and deletes all of the employee's sessions in one transaction. The employee's old token then gets `401` and they cannot log in.
- [ ] Deactivating an already deactivated employee returns `204`.
- [ ] Deactivating oneself returns `409 {"error":"cannot_deactivate_self"}`.
- [ ] Inside the transaction, the acting employee is re-checked to be still active and still an admin; otherwise the request is refused. Tested on the domain deactivation function by changing the acting admin's role or status in the database before the call (seam 4).
- [ ] `POST /employees/:id/reactivate` (admin only) returns `204` and clears `deactivated_at`; the employee can log in again; old sessions do not come back. Reactivating an active employee returns `204`.
- [ ] For both endpoints: an unknown id returns `404 {"error":"not_found"}`; an id that is not a positive safe integer (`Number.isSafeInteger`) returns `400 validation_failed`; a keeper gets `403`; no session gets `401`.
- [ ] A deactivated employee's login returns the same `401 {"error":"invalid_credentials"}` as a wrong password and counts as a failed attempt for rate limiting.
- [ ] `GET /employees` shows `deactivatedAt` set after deactivation and `null` after reactivation.
- [ ] `npm test`, `npm run typecheck`, `npm run lint` and `npm run format:check` pass.

## Manual API check

Setup as in tickets 01 and 04: the admin logged in with `$TMPDIR/admin.txt`, the keeper `olena` logged in with `$TMPDIR/keeper.txt`, and `ADMIN_ID` and `KEEPER_ID` set from the API responses. If the shell was restarted, get the ids again:

```sh
curl -s -b $TMPDIR/admin.txt http://localhost:3000/employees
```

1. Deactivate the keeper:

   ```sh
   curl -i -X POST -b $TMPDIR/admin.txt -H 'Content-Type: application/json' \
     http://localhost:3000/employees/$KEEPER_ID/deactivate
   ```

   Expected: `204`. Running it again also returns `204`.

2. The keeper's old session:

   ```sh
   curl -i -b $TMPDIR/keeper.txt http://localhost:3000/auth/me
   ```

   Expected: `401 {"error":"unauthenticated"}`.

3. The keeper tries to log in with the correct password:

   ```sh
   curl -i -H 'Content-Type: application/json' \
     -d '{"username":"olena","password":"keeper password 1"}' \
     http://localhost:3000/auth/login
   ```

   Expected: `401 {"error":"invalid_credentials"}`.

4. The admin tries to deactivate themselves:

   ```sh
   curl -i -X POST -b $TMPDIR/admin.txt -H 'Content-Type: application/json' \
     http://localhost:3000/employees/$ADMIN_ID/deactivate
   ```

   Expected: `409 {"error":"cannot_deactivate_self"}`.

5. An unknown and a malformed id:

   ```sh
   curl -i -X POST -b $TMPDIR/admin.txt -H 'Content-Type: application/json' \
     http://localhost:3000/employees/999999/deactivate
   curl -i -X POST -b $TMPDIR/admin.txt -H 'Content-Type: application/json' \
     http://localhost:3000/employees/abc/deactivate
   ```

   Expected: `404 {"error":"not_found"}` (pick an id not present in `GET /employees`), then `400 {"error":"validation_failed",...}`.

6. The list:

   ```sh
   curl -s -b $TMPDIR/admin.txt http://localhost:3000/employees
   ```

   Expected: the employee with `id` = `$KEEPER_ID` has a non-null `deactivatedAt`.

7. Reactivate the keeper:

   ```sh
   curl -i -X POST -b $TMPDIR/admin.txt -H 'Content-Type: application/json' \
     http://localhost:3000/employees/$KEEPER_ID/reactivate
   ```

   Expected: `204`.

8. After reactivation: the login from step 3 returns `200`, while the old jar from step 2 still returns `401`.
