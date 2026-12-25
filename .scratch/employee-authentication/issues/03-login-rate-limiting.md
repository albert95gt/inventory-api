# 03: Login rate limiting

Status: ready-for-agent

Blocked by: 01 (First admin, login and authentication by default)

Spec: [spec.md](../spec.md). Decisions: [ADR-0002](../../../docs/adr/0002-employee-authentication.md), section "Login rate limiting".

## What to build

Repeated failed logins are blocked for a while, so passwords cannot be guessed quickly. A blocked client learns when it may try again. An attacker on another network cannot lock an employee out. The limiter lives in the server process, has a hard memory cap and ignores proxy headers unless the deployment turns them on. Its known limitations are recorded in ADR-0002.

## Acceptance criteria

- [ ] Only failed logins are counted, in a fixed 15-minute window, under two keys: IP + username (limit 5) and IP alone (limit 50). Limits, window and entry cap are constants in code.
- [ ] 5 failures for one IP + username make the next login return `429 {"error":"too_many_attempts"}` with a `Retry-After` header (seconds); a correct password also gets `429`. The password is not checked while blocked.
- [ ] 50 failures from one IP across different usernames make the next login return `429`.
- [ ] Login works again after the window ends (tested with the injected clock).
- [ ] A successful login resets the IP + username counter.
- [ ] The limiter holds at most 10,000 entries. When full, it removes expired entries first, then evicts the oldest entry by insertion order. Tested on the limiter module directly with an injected clock (seam 3).
- [ ] `TRUST_PROXY` defaults to `false` and is listed in `.env.example`. By default `X-Forwarded-For` is ignored and the client IP is the socket address.
- [ ] `npm test`, `npm run typecheck`, `npm run lint` and `npm run format:check` pass.

## Manual API check

Setup as in ticket 01 (`COOKIE_SECURE=false`, `npm run dev`, an admin with the password `correct horse battery`). Restart the server first so the counters are empty.

1. Five wrong passwords:

   ```sh
   for i in 1 2 3 4 5; do
     curl -s -o /dev/null -w '%{http_code}\n' -H 'Content-Type: application/json' \
       -d '{"username":"admin","password":"wrong password 123"}' \
       http://localhost:3000/auth/login
   done
   ```

   Expected: `401` five times.

2. The correct password:

   ```sh
   curl -i -H 'Content-Type: application/json' \
     -d '{"username":"admin","password":"correct horse battery"}' \
     http://localhost:3000/auth/login
   ```

   Expected: `429`; `Retry-After` close to `900`; body `{"error":"too_many_attempts"}`.

3. A spoofed proxy header:

   ```sh
   curl -i -H 'Content-Type: application/json' -H 'X-Forwarded-For: 203.0.113.7' \
     -d '{"username":"admin","password":"correct horse battery"}' \
     http://localhost:3000/auth/login
   ```

   Expected: still `429`, because the header is ignored.

4. Restart the server and repeat step 2. Expected: `200`. Counters are lost on restart; this is a known limitation in ADR-0002.
